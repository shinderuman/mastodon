# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PrivateBlueskyDiscoveryService do
  let(:account) { Fabricate(:user).account }
  let(:state) { PrivateBlueskyDiscoveryState.create!(account: account) }
  let(:did) { 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax' }
  let(:other_did) { 'did:plc:mfnlko5bbxt7f4rqd2f5b3ay' }
  let(:image) { { '$type' => 'app.bsky.embed.images#view', 'images' => [{ 'thumb' => 'https://cdn.bsky.app/thumb/example', 'fullsize' => 'https://cdn.bsky.app/full/example', 'alt' => 'Sample' }] } }

  def entry(did, key, tags, date: Time.current, embed: image)
    {
      'post' => {
        'uri' => "at://#{did}/app.bsky.feed.post/#{key}",
        'author' => { 'did' => did, 'handle' => 'example.bsky.social' },
        'record' => { '$type' => 'app.bsky.feed.post', 'text' => 'An English caption', 'tags' => tags, 'createdAt' => date.iso8601 },
        'embed' => embed,
      },
    }
  end

  def stub_feed(entries, cursor: nil, from: nil)
    stub_request(:get, described_class::API)
      .with(query: { feed: described_class::FEED, limit: 100, cursor: from }.compact)
      .to_return(status: 200, body: { feed: entries, cursor: cursor }.compact.to_json)
  end

  it 'discovers only the exact hashtag, regardless of language, and deduplicates image posts across pages' do
    first = entry(did, 'first', ['AIイラスト'])
    stub_feed([first, entry(other_did, 'other', ['AIイラスト初心者'])], cursor: 'next')
    described_class.new.call(state)
    expect(state.reload.backfill_cursor).to eq('next')
    expect(PrivateBlueskyCandidate.where(account: account).pluck(:did)).to eq([did])

    stub_feed([first, entry(did, 'second', ['aiイラスト']), entry(other_did, 'text', ['AIイラスト'], embed: nil)], from: 'next')
    described_class.new.call(state)
    expect(state.reload.backfill_complete?).to be(true)
    expect(PrivateBlueskyCandidate.find_by!(account: account, did: did).private_bluesky_candidate_posts.count).to eq(2)
    expect(PrivateBlueskyCandidate.find_by!(account: account, did: other_did).private_bluesky_candidate_posts).to be_empty
    expect(PrivateBlueskySource.where(account: account)).to be_empty
  end

  it 'preserves exclusion and rejects posts with restricted labels' do
    candidate = PrivateBlueskyCandidate.create!(account: account, did: did, state: 'excluded')
    hidden = entry(other_did, 'hidden', ['AIイラスト'])
    hidden['post']['labels'] = [{ 'val' => '!no-unauthenticated' }]
    stub_feed([entry(did, 'visible', ['AIイラスト']), hidden])
    described_class.new.call(state)
    expect(candidate.reload.state).to eq('excluded')
    expect(PrivateBlueskyCandidate.where(account: account).pluck(:did)).to eq([did])
  end

  it 'does not advance the recent scan checkpoint until all pages are processed' do
    past = 1.hour.ago
    state.update!(backfill_started_at: 1.day.ago, backfill_complete: true, last_recent_at: past)
    stub_feed([entry(did, 'recent', ['AIイラスト'])], cursor: 'next')
    described_class.new.call(state, recent: true)
    expect(state.reload.recent_cursor).to eq('next')
    expect(state.last_recent_at).to be_within(1.second).of(past)

    stub_feed([entry(did, 'older', ['AIイラスト'], date: 2.hours.ago)], cursor: 'older', from: 'next')
    started = state.recent_started_at
    described_class.new.call(state, recent: true)
    expect(state.reload.recent_cursor).to be_nil
    expect(state.last_recent_at).to eq(started)
  end

  it 'changes the discovery tag, discards the previous query cursor and searches the exact new tag' do
    state.update!(backfill_started_at: 1.day.ago, backfill_complete: true, recent_cursor: 'old-query', recent_started_at: 1.minute.ago, last_recent_at: 1.hour.ago)
    Web::Setting.create!(user: account.user, data: { 'privateBlueskyDiscoveryTag' => '#AI絵' })
    state.configure_tag!(PrivateBlueskyFeed.discovery_tag(account))
    expect(state).to have_attributes(discovery_tag: 'AI絵', backfill_complete: false, recent_cursor: nil, last_recent_at: nil)

    search = stub_request(:get, described_class::SEARCH_API)
      .with(query: { q: '#AI絵', tag: 'AI絵', sort: 'latest', limit: 100 })
      .to_return(status: 200, body: { posts: [entry(did, 'match', ['AI絵'])['post'], entry(other_did, 'other', ['AIイラスト'])['post']], cursor: 'search-next' }.to_json)
    described_class.new.call(state)
    expect(search).to have_been_requested.once
    expect(PrivateBlueskyCandidate.where(account: account).pluck(:did, :discovery_tag)).to eq([[did, 'AI絵']])
    expect(state.reload.backfill_cursor).to eq('search-next')
  end

  it 'uses the configured content tags when collecting a known candidate’s samples' do
    Web::Setting.create!(user: account.user, data: { 'columns' => [{ 'id' => 'HASHTAG', 'params' => { 'id' => 'StabilityAI', 'tags' => { 'any' => [{ 'value' => 'AI絵' }], 'none' => [{ 'value' => 'cats' }] } } }] })
    candidate = PrivateBlueskyCandidate.create!(account: account, did: did)
    entries = [entry(did, 'art', ['AI絵']), entry(did, 'excluded', %w(AI絵 cats)), entry(did, 'other', ['AIイラスト'])]
    stub_request(:get, PrivateBlueskySyncService::API).with(query: { actor: did, limit: 100, filter: 'posts_no_replies' }).to_return(status: 200, body: { feed: entries }.to_json)
    described_class.new.supplement(candidate)
    expect(candidate.private_bluesky_candidate_posts.pluck(:tags)).to eq([['ai絵']])
  end
end
