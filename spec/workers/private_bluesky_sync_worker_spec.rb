# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PrivateBlueskySyncWorker do
  let(:owner) { Fabricate(:user).account }
  let!(:first) { PrivateBlueskySource.create!(account: owner, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax', handle: 'first.bsky.social', backfill_complete: true) }
  let!(:second) { PrivateBlueskySource.create!(account: owner, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ay', handle: 'second.bsky.social', backfill_complete: true) }
  let(:service) { instance_double(PrivateBlueskySyncService, call: nil) }

  around do |example|
    ClimateControl.modify PRIVATE_BLUESKY_OWNER: owner.username do
      example.run
    end
  end

  it 'enforces the shared slot and rotates sources fairly' do
    allow(FollowReviewSamples).to receive(:take_bluesky).and_return(nil)
    allow(PrivateBlueskyApi).to receive(:claim_feed_slot).and_return(true, false, true)
    allow(PrivateBlueskySyncService).to receive(:new).and_return(service)

    3.times { described_class.new.perform }
    expect(service).to have_received(:call).with(first, backfill: false).once
    expect(service).to have_received(:call).with(second, backfill: false).once
    expect(first.reload.last_polled_at).to be_present
    expect(second.reload.last_polled_at).to be_present
  end

  it 'pauses only the unavailable profile for a day and keeps the other sources polling' do
    allow(FollowReviewSamples).to receive(:take_bluesky).and_return(nil)
    allow(PrivateBlueskyApi).to receive(:claim_feed_slot).and_return(true)
    allow(PrivateBlueskySyncService).to receive(:new).and_return(service)
    allow(service).to receive(:call).with(first, backfill: false).and_raise(PrivateBlueskySyncService::ProfileUnavailable, 'Profile not found')
    allow(FeedApiErrorNotificationWorker).to receive(:report)

    3.times { described_class.new.perform }

    expect(service).to have_received(:call).with(first, backfill: false).once
    expect(service).to have_received(:call).with(second, backfill: false).twice
    expect(first.reload.feed_retry_at).to be_within(2.seconds).of(1.day.from_now)
    expect(first).to be_active
    expect(FeedApiErrorNotificationWorker).to have_received(:report).once
  end

  it 'uses a shared slot for a queued review and resumes the regular feed on the next slot' do
    sample = [123, 'request-id', nil, 1, true, 0]
    review_worker = instance_double(FollowReviewSampleWorker, perform_bluesky: nil)
    allow(PrivateBlueskyApi).to receive(:claim_feed_slot).and_return(true)
    allow(FollowReviewSamples).to receive(:take_bluesky).and_return(sample, nil)
    allow(FollowReviewSampleWorker).to receive(:new).and_return(review_worker)
    allow(PrivateBlueskySyncService).to receive(:new).and_return(service)

    2.times { described_class.new.perform }
    expect(review_worker).to have_received(:perform_bluesky).with(*sample).once
    expect(service).to have_received(:call).with(first, backfill: false).once
  end

  it 'prefetches a review only in an available shared slot when discovery is enabled' do
    sample = [123, 'request-id', nil, 1, false, 0]
    prefetch = instance_double(PrivateBlueskyReviewPrefetchService, enqueue: nil)
    review_worker = instance_double(FollowReviewSampleWorker, perform_bluesky: nil)
    allow(PrivateBlueskyApi).to receive(:claim_feed_slot).and_return(true)
    allow(PrivateBlueskyFeed).to receive(:discovery_enabled?).with(owner).and_return(true)
    allow(FollowReviewSamples).to receive(:bluesky_review_slot_available?).and_return(true)
    allow(FollowReviewSamples).to receive(:take_bluesky).and_return(nil, sample)
    allow(PrivateBlueskyReviewPrefetchService).to receive(:new).and_return(prefetch)
    allow(FollowReviewSampleWorker).to receive(:new).and_return(review_worker)
    allow(PrivateBlueskySyncService).to receive(:new).and_return(service)

    described_class.new.perform

    expect(prefetch).to have_received(:enqueue).with(owner).once
    expect(review_worker).to have_received(:perform_bluesky).with(*sample).once
    expect(service).not_to have_received(:call)
  end

  it 'ignores legacy per-source jobs remaining in the queue' do
    allow(PrivateBlueskySyncService).to receive(:new)
    described_class.new.perform(first.did, true)
    expect(PrivateBlueskySyncService).not_to have_received(:new)
  end
end
