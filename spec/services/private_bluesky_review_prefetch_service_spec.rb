# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PrivateBlueskyReviewPrefetchService do
  subject(:service) { described_class.new }

  let(:owner) { Fabricate(:user).account }
  let(:prefix) { 'private_bluesky:review_prefetch' }
  let(:cursor_key) { "#{prefix}:cursor:#{owner.id}" }
  let(:scan_key) { "#{prefix}:scan:#{owner.id}" }
  let(:sampled_key) { described_class.sampled_key(owner.id) }

  before do
    RedisConnection.with { |redis| redis.del(cursor_key, scan_key, sampled_key) }
    allow(FollowReviewSamples).to receive(:progress).and_return(nil)
    allow(FollowReviewSamples).to receive(:request).and_return('pending')
  end

  after { RedisConnection.with { |redis| redis.del(cursor_key, scan_key, sampled_key) } }

  it 'schedules one insufficient gallery at a time in every review state' do
    candidates = %w(pending deferred followed excluded).map { |view| create_candidate(view) }

    candidates.each do |candidate|
      service.enqueue(owner)
      expect(FollowReviewSamples).to have_received(:request).with('bluesky', candidate.id, initial_images: 0, refresh: true).once
      RedisConnection.with { |redis| redis.del(scan_key) }
    end
    expect(FollowReviewSamples).to have_received(:request).exactly(4).times
  end

  it 'skips sufficient galleries and previously sampled insufficient candidates until new images are found' do
    ready = create_candidate('pending')
    add_images(ready, 5)
    waiting = create_candidate('deferred')
    described_class.record_sampled(waiting)

    service.enqueue(owner)
    expect(FollowReviewSamples).not_to have_received(:request)

    add_images(waiting, 1)
    RedisConnection.with { |redis| redis.del(scan_key, cursor_key) }
    service.enqueue(owner)

    expect(FollowReviewSamples).to have_received(:request).with('bluesky', waiting.id, initial_images: 1, refresh: true).once
  end

  it 'avoids replacing queued jobs or continuously repeating failures' do
    pending = create_candidate('pending')
    failed = create_candidate('excluded')
    allow(FollowReviewSamples).to receive(:progress).with('bluesky', pending.id).and_return(status: 'pending')
    allow(FollowReviewSamples).to receive(:progress).with('bluesky', failed.id).and_return(status: 'failed')

    service.enqueue(owner)

    expect(FollowReviewSamples).not_to have_received(:request)
  end

  def create_candidate(view)
    PrivateBlueskyCandidate.create!(account: owner, did: "did:plc:#{SecureRandom.hex(12)}", state: view == 'deferred' ? 'pending' : view,
                                     deferred_at: view == 'deferred' ? Time.current : nil)
  end

  def add_images(candidate, count)
    images = Array.new(count) { |index| { url: "https://cdn.bsky.app/full/#{index}", preview: "https://cdn.bsky.app/thumb/#{index}" } }
    candidate.private_bluesky_candidate_posts.create!(uri: "at://#{candidate.did}/app.bsky.feed.post/example", published_at: Time.current, images: images)
  end
end
