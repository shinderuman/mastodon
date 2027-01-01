# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PrivateBlueskySyncService do
  let(:source) { PrivateBlueskySource.create!(account: Fabricate(:user).account, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax', handle: 'example.bsky.social') }
  let(:image) { ->(number) { { '$type' => 'app.bsky.embed.gallery#viewImage', 'thumbnail' => "https://cdn.bsky.app/thumb/#{number}", 'fullsize' => "https://cdn.bsky.app/full/#{number}", 'alt' => '', 'aspectRatio' => { 'width' => 100, 'height' => 100 } } } }
  let(:post) do
    { 'post' => { 'uri' => "at://#{source.did}/app.bsky.feed.post/abc", 'cid' => 'abc', 'author' => { 'did' => source.did, 'handle' => source.handle }, 'record' => { '$type' => 'app.bsky.feed.post', 'text' => '#AIイラスト', 'tags' => ['AIイラスト'], 'createdAt' => Time.current.iso8601 }, 'embed' => { '$type' => 'app.bsky.embed.gallery#view', 'items' => (1..8).map(&image) } } }
  end

  it 'reads only one page, imports tagged Gallery posts and stores the next backfill cursor' do
    page = stub_request(:get, described_class::API).with(query: { actor: source.did, limit: 100, filter: 'posts_no_replies' }).to_return(status: 200, body: { feed: [post], cursor: 'next' }.to_json)
    described_class.new.call(source)
    expect(page).to have_been_requested.once
    expect(source.reload.backfill_cursor).to eq('next')
    expect(source.private_bluesky_posts.first.private_bluesky_media.count).to eq(8)
    expect(source.private_bluesky_posts.first).to have_attributes(text: '#AIイラスト', ai_illustration_tagged: true)
  end

  it 'does not import posts without the exact hashtag' do
    post['post']['record']['tags'] = ['AIイラスト別タグ']
    stub_request(:get, described_class::API).with(query: { actor: source.did, limit: 100, filter: 'posts_no_replies' }).to_return(status: 200, body: { feed: [post], cursor: 'next' }.to_json)
    described_class.new.call(source)
    expect(source.private_bluesky_posts).to be_empty
    expect(source.reload.backfill_cursor).to eq('next')
  end

  it 'distinguishes an unavailable profile from other bad requests' do
    stub_request(:get, described_class::API).with(query: { actor: source.did, limit: 100, filter: 'posts_no_replies' }).to_return(status: 400, body: { error: 'InvalidRequest', message: 'Profile not found' }.to_json)
    expect { described_class.new.call(source) }.to raise_error(described_class::ProfileUnavailable, /Profile not found/)
  end

  it 'imports the configured column tags and respects required and excluded tags' do
    columns = [
      { 'id' => 'HASHTAG', 'params' => { 'id' => 'StabilityAI', 'tags' => { 'any' => [{ 'value' => 'AI絵' }], 'all' => [{ 'value' => 'イラスト' }], 'none' => [{ 'value' => 'cats' }] } } },
      { 'id' => 'HASHTAG', 'params' => { 'id' => '文鳥' } },
    ]
    Web::Setting.create!(user: source.account.user, data: { 'columns' => columns })
    entries = [%w(AI絵 イラスト), %w(StabilityAI イラスト), %w(AI絵 イラスト cats), %w(AI絵), %w(文鳥 イラスト)].each_with_index.map do |tags, index|
      entry = post.deep_dup
      entry['post']['uri'] = "at://#{source.did}/app.bsky.feed.post/#{index}"
      entry['post']['record']['tags'] = tags
      entry
    end
    stub_request(:get, described_class::API).with(query: { actor: source.did, limit: 100, filter: 'posts_no_replies' }).to_return(status: 200, body: { feed: entries }.to_json)
    described_class.new.call(source)

    expect(source.private_bluesky_posts.pluck(:tags)).to contain_exactly(%w(ai絵 イラスト), %w(stabilityai イラスト))
    expect(PrivateBlueskyFeed.posts(source.account).count).to eq(2)
    expect(source.private_bluesky_posts.pluck(:ai_illustration_tagged)).to eq([false, false])
  end
end
