# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryReviewSampleService do
  let(:owner) { Fabricate(:admin_user).account }
  let(:bot) { Fabricate(:user).account }
  let(:config) { TagDiscoveryConfig.create!(owner: owner, follow_account: bot, column_uuid: 'column-id') }
  let(:record) { config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@example.com', source_host: 'example.com') }

  before do
    Web::Setting.create!(user: owner.user, data: { columns: [{ uuid: config.column_uuid, id: 'HASHTAG', params: { id: 'AIイラスト', tags: { all: ['art'], none: ['excluded'] } } }] })
  end

  %w(mastodon misskey).each do |kind|
    it "applies the review tag conditions to #{kind} samples" do
      endpoint = TagDiscoveryEndpoint.new('example.com', kind: kind)
      [[], %w(aiイラスト), %w(aiイラスト art excluded), %w(AIイラスト ART)].each_with_index do |tags, index|
        url = "https://example.com/posts/#{index}"
        common = { 'id' => index.to_s, 'url' => url, 'visibility' => 'public' }
        entry = if kind == 'mastodon'
                  common.merge('created_at' => 1.hour.ago.iso8601, 'tags' => tags.map { |tag| { 'name' => tag } }, 'media_attachments' => [{ 'type' => 'image', 'url' => "#{url}.png" }])
                else
                  common.merge('createdAt' => 1.hour.ago.iso8601, 'tags' => tags, 'files' => [{ 'type' => 'image/png', 'url' => "#{url}.png" }])
                end
        described_class.new.capture(record, endpoint, entry)
      end

      expect(record.tag_discovery_review_posts.pluck(:url, :tags)).to eq([['https://example.com/posts/3', %w(aiイラスト art)]])
    end

    it "retains tagged #{kind} posts with an OurtAI work link and no attachment" do
      endpoint = TagDiscoveryEndpoint.new('example.com', kind: kind)
      entry = if kind == 'mastodon'
                { 'created_at' => 1.hour.ago.iso8601, 'tags' => [{ 'name' => 'AIイラスト' }, { 'name' => 'art' }], 'content' => '<a href="https://ourt-ai.work/image/artwork-123?ref=test">work</a>' }
              else
                { 'createdAt' => 1.hour.ago.iso8601, 'tags' => %w(aiイラスト art), 'text' => '[work](https://ourt-ai.work/image/artwork-123)' }
              end
      entry.merge!('id' => '3', 'url' => 'https://example.com/posts/3', 'visibility' => 'public')

      described_class.new.capture(record, endpoint, entry)

      review_post = record.tag_discovery_review_posts.sole
      expect(review_post.ourt_image_id).to eq('artwork-123')
      expect(review_post.images).to be_empty
      expect(review_post.tags).to eq(%w(aiイラスト art))
    end
  end

  context 'when the candidate was discovered through a remote cache' do
    let(:source) { config.tag_discovery_sources.create!(host: 'example.com', kind: 'misskey') }
    let(:remote) { config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@home.example', source_host: source.host, review_profile: { source_host: source.host, source_kind: source.kind, source_id: 'cached-id' }) }
    let(:origin) { instance_double(TagDiscoveryEndpoint, host: 'home.example', kind: 'misskey') }
    let(:patrol) { instance_double(TagDiscoveryEndpoint, host: source.host, kind: 'misskey') }
    let(:profile) { { 'id' => 'home-id', 'username' => 'artist', 'name' => 'Artist' } }
    let(:note) do
      { 'id' => 'home-post', 'createdAt' => 1.hour.ago.iso8601, 'visibility' => 'public', 'tags' => %w(aiイラスト art),
        'files' => [{ 'type' => 'image/png', 'url' => 'https://home.example/image.png' }] }
    end

    it 'uses the home API for automatic sampling and keeps its IDs when patrol data arrives' do
      unconfigured = TagDiscoveryEndpoint.new('home.example')
      allow(TagDiscoveryEndpoint).to receive(:new).with('home.example', kind: nil).and_return(unconfigured)
      allow(unconfigured).to receive(:detect_account_api!) { unconfigured.instance_variable_set(:@kind, 'misskey') }
      allow(unconfigured).to receive(:account_details).with(remote.acct, identifier: nil).and_return(profile)
      allow(unconfigured).to receive(:account_posts).with('home-id', cursor: nil).and_return([note])

      described_class.new.call(remote)
      expect(remote.reload.review_profile).to include('source_host' => 'home.example', 'source_kind' => 'misskey', 'source_id' => 'home-id')
      expect(remote.review_sample_cursor).to eq('home-post')
      expect(remote.tag_discovery_review_posts.sole.images.size).to eq(1)

      entry = note.merge('user' => { 'id' => 'another-cache-id', 'username' => 'artist' })
      described_class.new.capture(remote, patrol, entry)
      expect(remote.reload.review_profile).to include('source_host' => 'home.example', 'source_kind' => 'misskey', 'source_id' => 'home-id')
      expect(remote.review_sample_cursor).to eq('home-post')
    end

    it 'uses the home API for a manual request instead of the cached patrol ID' do
      remote.tag_discovery_config.tag_discovery_sources.create!(host: 'home.example', kind: 'misskey')
      allow(TagDiscoveryEndpoint).to receive(:new).with('home.example', kind: 'misskey').and_return(origin)
      allow(origin).to receive(:account_details).with(remote.acct, identifier: nil).and_return(profile)
      allow(origin).to receive(:account_posts).with('home-id', cursor: nil).and_return([note])

      expect(described_class.new.supplement(remote, manual: true)).to eq('home-post')
      expect(remote.reload.review_profile).to include('source_host' => 'home.example', 'source_id' => 'home-id')
    end

    it 'discards a cursor from the previous server when falling back to the patrol API' do
      remote.update!(review_profile: { source_host: 'home.example', source_kind: 'misskey', source_id: 'home-id' },
                     review_sample_started_at: 1.minute.ago, review_sample_cursor: 'old-cursor')
      allow(TagDiscoveryEndpoint).to receive(:new).with('home.example', kind: 'misskey').and_return(origin)
      allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: source.kind).and_return(patrol)
      not_found = Mastodon::UnexpectedResponseError.new(instance_double(HTTP::Response, code: 404, uri: Addressable::URI.parse('https://example.com/api/users/show')))
      allow(origin).to receive(:account_posts).with('home-id', cursor: 'old-cursor').and_raise(not_found)
      allow(patrol).to receive(:account_details).with(remote.acct, identifier: nil).and_return(profile.merge('id' => 'patrol-id'))
      allow(patrol).to receive(:account_posts).with('patrol-id', cursor: nil).and_return([note.merge('id' => 'patrol-post')])

      described_class.new.call(remote)

      expect(remote.reload.review_profile).to include('source_host' => source.host, 'source_id' => 'patrol-id')
      expect(remote.review_sample_cursor).to eq('patrol-post')
    end

    it 'reports unavailability if the home server has no compatible API and the patrol account no longer exists' do
      unavailable_origin = instance_double(TagDiscoveryEndpoint, host: 'home.example', kind: nil, detect_account_api!: nil)
      allow(TagDiscoveryEndpoint).to receive(:new).with('home.example', kind: nil).and_return(unavailable_origin)
      allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: source.kind).and_return(patrol)
      not_found = Mastodon::UnexpectedResponseError.new(instance_double(HTTP::Response, code: 404, uri: Addressable::URI.parse('https://example.com/api/users/show')))
      allow(patrol).to receive(:account_details).with(remote.acct, identifier: 'cached-id').and_raise(not_found)
      allow(patrol).to receive(:account_details).with(remote.acct).and_raise(not_found)

      expect { described_class.new.call(remote) }.to raise_error(described_class::Unavailable, /home.example/)
      expect(remote.reload.review_profile['source_id']).to eq('cached-id')
    end
  end
end
