# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryScanService do
  let(:owner) { Fabricate(:admin_user).account }
  let(:following_account) { Fabricate(:user).account }
  let(:config) { TagDiscoveryConfig.create!(owner: owner, follow_account: following_account, column_uuid: 'column-id', enabled: true) }
  let!(:source) { config.tag_discovery_sources.create!(host: 'fedibird.com', kind: 'mastodon') }
  let(:endpoint) { instance_double(TagDiscoveryEndpoint, kind: 'mastodon', host: source.host) }

  before do
    Web::Setting.create!(user: owner.user, data: { columns: [{ uuid: config.column_uuid, id: 'HASHTAG', params: { id: 'AIイラスト', tags: { all: [{ value: 'aiart' }], none: [{ value: 'excluded' }] } } }] })
    allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: source.kind).and_return(endpoint)
    allow(endpoint).to receive(:profile_text).and_return('English only')
  end

  it 'accepts authors from monitored communities and Japanese-language remote accounts, with the configured tag and image conditions' do
    posts = [
      post('1', 'local', ''),
      post('2', 'japanese@remote.test', 'かわいいイラスト'),
      post('3', 'english@remote.test', 'Art #AIイラスト'),
      post('4', 'different', '', tags: ['aiイラスト']),
      post('5', 'excluded', '', tags: %w(aiイラスト aiart excluded)),
      post('6', 'video', '', media: 'video'),
      post('7', 'private', '', visibility: 'unlisted'),
      post('8', 'ourt_artist', '<a href="https://ourt-ai.work/image/artwork-123">artwork</a>', media: nil),
      post('9', 'other_link', '<a href="https://ourt-ai.work.example.com/image/artwork-123">artwork</a>', media: nil),
    ]
    allow(endpoint).to receive(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40).and_return(posts)

    described_class.new.call(config)

    expect(config.accounts_for_following.pluck(:acct)).to contain_exactly('local@fedibird.com', 'japanese@remote.test', 'ourt_artist@fedibird.com')
    expect(source.reload.cursors['tags']).to eq('aiイラスト' => '9')
  end

  it 'groups Misskey tags in one OR search and maintains a shared cursor' do
    source.update!(kind: 'misskey', host: 'neko.blue')
    misskey = instance_double(TagDiscoveryEndpoint, kind: 'misskey', host: source.host)
    allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: 'misskey').and_return(misskey)
    Web::Setting.find_by!(user: owner.user).update!(data: { columns: [{ uuid: config.column_uuid, id: 'HASHTAG', params: { id: 'AIイラスト', tags: { any: [{ value: 'AI絵' }], all: [{ value: 'aiart' }] } } }] })
    note = { 'id' => 'abcd', 'visibility' => 'public', 'user' => { 'username' => 'artist', 'host' => nil }, 'tags' => %w(aiイラスト aiart), 'files' => [{ 'type' => 'image/png' }] }
    allow(misskey).to receive(:posts).with([%w(aiイラスト aiart), %w(ai絵 aiart)], cursor: nil, only_media: false, limit: 100).and_return([note])

    described_class.new.call(config)

    expect(source.reload.cursors['tags']).to eq('combined' => 'abcd')
    expect(config.accounts_for_following.pluck(:acct)).to eq(['artist@neko.blue'])
  end

  it 'uses individual searches on a Misskey server with a silent empty OR result' do
    source.update!(kind: 'misskey', host: 'neko.blue')
    misskey = instance_double(TagDiscoveryEndpoint, kind: 'misskey', host: source.host)
    allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: 'misskey').and_return(misskey)
    note = { 'id' => 'abcd', 'visibility' => 'public', 'user' => { 'username' => 'artist', 'host' => nil }, 'tags' => %w(aiイラスト aiart), 'files' => [{ 'type' => 'image/png' }] }
    allow(misskey).to receive(:posts).with([%w(aiイラスト aiart)], cursor: nil, only_media: false, limit: 100).and_return([])
    allow(misskey).to receive(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40).and_return([note])

    described_class.new.call(config)

    expect(source.reload.cursors['mode']).to eq('individual')
    expect(source.cursors['tags']).to eq('aiイラスト' => 'abcd')
    expect(config.accounts_for_following.pluck(:acct)).to eq(['artist@neko.blue'])
  end

  it 'falls back to individual tags when the combined search returns only old posts' do
    source.update!(kind: 'misskey', host: 'sns.ourt-ai.work')
    misskey = instance_double(TagDiscoveryEndpoint, kind: 'misskey', host: source.host)
    allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: 'misskey').and_return(misskey)
    note = { 'id' => 'abc', 'visibility' => 'public', 'user' => { 'username' => 'artist' }, 'tags' => %w(aiイラスト aiart), 'files' => [], 'text' => 'https://ourt-ai.work/image/artwork-123', 'createdAt' => 1.hour.ago.iso8601 }
    allow(misskey).to receive(:posts).with([%w(aiイラスト aiart)], cursor: nil, only_media: false, limit: 100).and_return([note.merge('createdAt' => 8.days.ago.iso8601)])
    allow(misskey).to receive(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40).and_return([note])

    described_class.new.call(config)

    expect(source.reload.cursors['mode']).to eq('individual')
    expect(config.accounts_for_following.sole.tag_discovery_review_posts.sole.ourt_image_id).to eq('artwork-123')
  end

  it 'retries a temporary connection failure once with the same cursor and ingests the recovered results' do
    service = described_class.new
    allow(service).to receive(:sleep).with(2)
    allow(FeedApiErrorNotificationWorker).to receive(:report)
    attempts = 0
    allow(endpoint).to receive(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40) do
      attempts += 1
      raise HTTP::ConnectionError, 'Connection refused' if attempts == 1

      [post('1', 'local', '')]
    end

    service.call(config)

    expect(endpoint).to have_received(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40).twice
    expect(source.reload.cursors['tags']).to eq('aiイラスト' => '1')
    expect(source.last_error).to be_nil
    expect(FeedApiErrorNotificationWorker).not_to have_received(:report)
  end

  it 'resumes a failed tag on the next patrol without losing completed tag cursors' do
    service = described_class.new
    allow(service).to receive(:sleep).with(2)
    allow(FeedApiErrorNotificationWorker).to receive(:report)
    Web::Setting.find_by!(user: owner.user).update!(data: { columns: [{ uuid: config.column_uuid, id: 'HASHTAG', params: { id: 'AIイラスト', tags: { any: [{ value: 'AI絵' }], all: [{ value: 'aiart' }] } } }] })
    allow(endpoint).to receive(:posts).with('aiイラスト', cursor: nil, only_media: false, limit: 40).and_return([post('1', 'local', '')])
    allow(endpoint).to receive(:posts).with('ai絵', cursor: nil, only_media: false, limit: 40).and_raise(HTTP::TimeoutError, 'Read timed out')

    service.call(config)

    expect(endpoint).to have_received(:posts).with('ai絵', cursor: nil, only_media: false, limit: 40).twice
    expect(source.reload.cursors).to include('tags' => { 'aiイラスト' => '1' }, 'next_tag_index' => 1)
    expect(source.last_error).to eq('HTTP::TimeoutError')
    expect(FeedApiErrorNotificationWorker).to have_received(:report).with("Follow Bot 巡回エラー (#{source.host})", an_instance_of(HTTP::TimeoutError),
                                                                         endpoint: "https://#{source.host}", target: '#ai絵').once

    expect(endpoint).to receive(:posts).with('ai絵', cursor: nil, only_media: false, limit: 40).ordered.and_return([post('2', 'local', '', tags: %w(ai絵 aiart))])
    expect(endpoint).to receive(:posts).with('aiイラスト', cursor: '1', only_media: false, limit: 40).ordered.and_return([])

    described_class.new.call(config)

    expect(source.reload.cursors['tags']).to eq('aiイラスト' => '1', 'ai絵' => '2')
    expect(source.last_error).to be_nil
  end

  it 'does not retry a timed-out Misskey.io search before the next allowed interval' do
    source.update!(kind: 'misskey', host: 'misskey.io')
    misskey = instance_double(TagDiscoveryEndpoint, kind: 'misskey', host: source.host)
    allow(TagDiscoveryEndpoint).to receive(:new).with(source.host, kind: 'misskey').and_return(misskey)
    allow(misskey).to receive(:posts).with([%w(aiイラスト aiart)], cursor: nil, only_media: false, limit: 100).and_raise(HTTP::TimeoutError, 'Read timed out')
    allow(FeedApiErrorNotificationWorker).to receive(:report)

    described_class.new.call(config)

    expect(misskey).to have_received(:posts).once
    expect(source.reload.last_error).to eq('HTTP::TimeoutError')
    expect(FeedApiErrorNotificationWorker).to have_received(:report).once
  end

  def post(id, acct, content, tags: %w(aiイラスト aiart), media: 'image', visibility: 'public')
    { 'id' => id, 'account' => { 'acct' => acct }, 'content' => content, 'tags' => tags.map { |tag| { 'name' => tag } }, 'media_attachments' => media ? [{ 'type' => media }] : [], 'visibility' => visibility }
  end
end
