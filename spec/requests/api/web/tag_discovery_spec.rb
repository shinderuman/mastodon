# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Tag discovery settings' do
  let(:owner) { Fabricate(:owner_user) }
  let(:following_user) { Fabricate(:user, account_attributes: { username: 'follow_bot' }) }
  let(:column_uuid) { 'a0c43a24-1644-4eee-9dc6-7ce7011422b7' }
  let(:path) { "/api/web/tag_discovery/#{column_uuid}" }
  let(:settings) do
    {
      enabled: true,
      follow_account: following_user.account.username,
      interval_minutes: 10,
      only_media: true,
      japanese_only: true,
      tag_mode: 'column',
      custom_tags: [],
      hosts: ['fedibird.com', 'neko.blue'],
    }
  end

  before do
    Web::Setting.create!(user: owner, data: { columns: [{ uuid: column_uuid, id: 'HASHTAG', params: { id: 'StabilityAI', tags: { any: [{ value: 'AIイラスト' }] } } }] })
  end

  it 'does not expose settings to another ordinary account' do
    sign_in Fabricate(:user)
    get path

    expect(response).to have_http_status(404)
    get '/api/web/tag_discovery'
    expect(response).to have_http_status(404)
    post '/api/web/tag_discovery/locate_followed', params: { account_id: owner.account_id }
    expect(response).to have_http_status(404)
  end

  context 'with the administrator permission' do
    before { sign_in owner }

    it 'displays defaults without starting discovery' do
      get path

      expect(response).to have_http_status(200)
      expect(response.parsed_body[:saved]).to be false
      expect(response.parsed_body[:sources].pluck(:host)).to eq(TagDiscoveryConfig::DEFAULT_HOSTS)
      expect(TagDiscoveryConfig.count).to eq(0)
    end

    it 'finds only accounts actually followed by the configured Follow Bot, including previously unregistered accounts' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      target = Fabricate(:account, domain: 'example.com')
      following_user.account.follow!(target)

      post '/api/web/tag_discovery/locate_followed', params: { account_id: target.id, column_uuid: column_uuid }
      expect(response).to have_http_status(200)
      candidate = config.accounts_for_following.find_by!(target_account: target)
      expect(candidate).to have_attributes(state: 'followed', reviewed_at: nil)
      expect(response.parsed_body).to include(column_uuid: column_uuid, candidate: { id: candidate.id.to_s, state: 'pending' })

      candidate.update!(reviewed_at: Time.current)
      post '/api/web/tag_discovery/locate_followed', params: { account_id: target.id }
      expect(response.parsed_body[:candidate]).to include(id: candidate.id.to_s, state: 'followed')

      following_user.account.unfollow!(target)
      post '/api/web/tag_discovery/locate_followed', params: { account_id: target.id, column_uuid: column_uuid }
      expect(response.parsed_body[:candidate]).to be_nil
    end

    it 'lists only saved configurations owned by the current account' do
      TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      other = Fabricate(:owner_user)
      TagDiscoveryConfig.create!(owner: other.account, follow_account: following_user.account, column_uuid: 'another-column')

      get '/api/web/tag_discovery'

      expect(response).to have_http_status(200)
      expect(response.parsed_body[:items].sole).to include(column_uuid: column_uuid, tag: 'StabilityAI', follow_account: following_user.account.username)
    end

    it 'allows exclusions and restoration from the follow history and exclusion management lists' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      entry = config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@example.com', followed_at: 1.day.ago, state: 'followed', review_profile: { 'display_name' => 'Artist' })

      get "#{path}/history"
      expect(response.parsed_body[:items].sole).to include(id: entry.id.to_s, display_name: 'Artist', profile_url: 'https://example.com/@artist', excluded: false)

      post "#{path}/exclusions", params: { acct: entry.acct }
      expect(response.parsed_body).to include(id: entry.id.to_s, excluded: true, review_tier: 1)
      get "#{path}/exclusions"
      expect(response.parsed_body[:items].sole).to include(id: entry.id.to_s, review_tier: 1)

      delete "#{path}/exclusions/#{entry.id}"
      expect(response).to have_http_status(200)
      expect(entry.reload).to have_attributes(excluded: false, review_tier: 3)
      get "#{path}/history"
      expect(response.parsed_body[:items].sole).to include(id: entry.id.to_s, excluded: false)
    end

    it 'detects the API type when saving server addresses' do
      stub_request(:get, 'https://fedibird.com/api/v2/instance').to_return(status: 200, body: { version: '4.6.0', domain: 'fedibird.com' }.to_json)
      stub_request(:get, 'https://fedibird.com/api/v1/timelines/tag/stabilityai').with(query: { limit: 1, only_media: false }).to_return(status: 200, body: '[]')
      stub_request(:get, 'https://neko.blue/api/v2/instance').to_return(status: 404)
      stub_request(:get, 'https://neko.blue/api/v1/instance').to_return(status: 404)
      stub_request(:post, 'https://neko.blue/api/meta').to_return(status: 200, body: { version: '2026.12.0', name: 'neko.blue' }.to_json)
      stub_request(:post, 'https://neko.blue/api/notes/search-by-tag').to_return(status: 200, body: '[]')

      expect { put path, params: settings, as: :json }.to change(TagDiscoveryConfig, :count).by(1)
      expect(response).to have_http_status(200)

      config = TagDiscoveryConfig.find_by!(owner: owner.account)
      expect(config.follow_account).to eq(following_user.account)
      expect(config.tag_discovery_sources.pluck(:host, :kind)).to contain_exactly(['fedibird.com', 'mastodon'], ['neko.blue', 'misskey'])
      expect(response.parsed_body[:sources].first).not_to have_key(:kind)
      expect(config.tag_conditions[:any]).to eq(%w(stabilityai aiイラスト))
    end

    it 'rejects invalid server URLs' do
      post "#{path}/probe", params: { host: 'https://neko.blue/api/meta' }
      expect(response).to have_http_status(422)
    end

    it 'includes sample images on request for every review tab and omits them for lists' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      %w(pending deferred followed excluded).each_with_index do |view, index|
        candidate = config.accounts_for_following.create!(tag_discovery_config: config, acct: "artist#{index}@example.com", deferred_at: view == 'deferred' ? Time.current : nil, reviewed_at: view == 'followed' ? Time.current : nil, excluded: view == 'excluded')
        url = "https://example.com/posts/#{index}"
        candidate.tag_discovery_review_posts.create!(uri: url, url: url, published_at: 1.hour.ago, images: [{ url: "#{url}.png", preview: "#{url}.png" }], tags: %w(stabilityai))

        get "#{path}/candidates", params: { state: view, candidate_id: candidate.id, include_posts: true, limit: 1 }

        expect(response).to have_http_status(200)
        expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, image_count: 1, posts: [a_hash_including(uri: url)])

        get "#{path}/candidates", params: { state: view, include_posts: false }

        expect(response).to have_http_status(200)
        expect(response.parsed_body[:items].sole[:posts]).to be_empty
      end
    end

    it 'resumes a saved account in the selected tier even when its rank has changed' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      first = config.accounts_for_following.create!(tag_discovery_config: config, acct: 'first@example.com', excluded: true, review_tier: 2)
      second = config.accounts_for_following.create!(tag_discovery_config: config, acct: 'second@example.com', excluded: true, review_tier: 2)
      second.tag_discovery_review_posts.create!(uri: 'https://example.com/posts/second', url: 'https://example.com/posts/second', published_at: 1.hour.ago, images: [{ url: 'https://example.com/second.png', preview: 'https://example.com/second.png' }], tags: %w(stabilityai))

      get "#{path}/candidates", params: { state: 'excluded', tier: 2, resume_id: first.id, offset: 0, limit: 1 }
      expect(response).to have_http_status(200)
      expect(response.parsed_body).to include(offset: 1, total: 2, items: [a_hash_including(id: first.id.to_s)])

      first.update!(review_tier: 3)
      get "#{path}/candidates", params: { state: 'excluded', tier: 2, resume_id: first.id, offset: 1, limit: 1 }
      expect(response.parsed_body).to include(offset: 0, total: 1, items: [a_hash_including(id: second.id.to_s)])
    end

    it 'filters deferred and excluded candidates by individual tier' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      candidate = config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@example.com')
      post "#{path}/candidates/#{candidate.id}/defer", params: { tier: 3 }
      get "#{path}/candidates", params: { state: 'deferred', tier: 3 }
      expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, review_tier: 3)
      expect(response.parsed_body[:total]).to eq(1)
      post "#{path}/candidates/#{candidate.id}/exclude", params: { tier: 1 }
      get "#{path}/candidates", params: { state: 'excluded', tier: 1 }
      expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, review_tier: 1)
      get "#{path}/candidates", params: { state: 'excluded', tier: 2 }
      expect(response.parsed_body[:items]).to be_empty
    end

    it 'counts and displays only review images satisfying the configured tag conditions' do
      config = TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: column_uuid)
      Web::Setting.find_by!(user: owner).update!(data: { columns: [{ uuid: column_uuid, id: 'HASHTAG', params: { id: 'StabilityAI', tags: { any: ['AIイラスト'], all: ['aiart'], none: ['excluded'] } } }] })
      candidate = config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@example.com')
      [[], %w(aiart), %w(stabilityai aiart excluded), %w(stabilityai), %w(aiイラスト aiart)].each_with_index do |tags, index|
        url = "https://example.com/posts/#{index}"
        candidate.tag_discovery_review_posts.create!(uri: url, url: url, published_at: 1.hour.ago, images: [{ url: "#{url}.png", preview: "#{url}.png" }], tags: tags)
      end
      candidate.tag_discovery_review_posts.create!(uri: 'https://example.com/posts/ourt', url: 'https://example.com/posts/ourt', published_at: 1.hour.ago, tags: %w(stabilityai aiart), ourt_image_id: 'artwork-123')
      candidate.tag_discovery_review_posts.create!(uri: 'https://example.com/posts/older', url: 'https://example.com/posts/older', published_at: 8.days.ago, tags: %w(stabilityai aiart), ourt_image_id: 'artwork-older')

      get "#{path}/candidates"

      expect(response).to have_http_status(200)
      item = response.parsed_body[:items].sole
      expect(item[:image_count]).to eq(2)
      expect(item[:posts].pluck(:uri)).to contain_exactly('https://example.com/posts/4', 'https://example.com/posts/ourt', 'https://example.com/posts/older')
      expect(item[:posts].find { |post| post[:ourt_image_id].present? }[:ourt_image_id]).to eq('artwork-123')
    end
  end
end
