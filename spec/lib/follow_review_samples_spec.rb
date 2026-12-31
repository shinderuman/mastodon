# frozen_string_literal: true

require 'rails_helper'

RSpec.describe FollowReviewSamples do
  let(:kind) { 'fediverse' }
  let(:candidate_id) { 999_999 }

  around do |example|
    keys = [described_class.key(kind, candidate_id), described_class.key('bluesky', candidate_id), described_class.key('bluesky', candidate_id + 1),
            described_class::BLUESKY_MANUAL_QUEUE, described_class::BLUESKY_AUTO_QUEUE, described_class::BLUESKY_REVIEW_SLOT]
    RedisConnection.with { |redis| redis.del(*keys) }
    example.run
  ensure
    RedisConnection.with { |redis| redis.del(*keys) }
  end

  it 'does not automatically repeat a completed legacy request' do
    RedisConnection.with { |redis| redis.set(described_class.key(kind, candidate_id), 'complete', ex: 1.day.to_i) }
    expect(FollowReviewSampleWorker).not_to receive(:perform_async)
    expect(described_class.request(kind, candidate_id)).to eq('complete')
  end

  %w(complete failed).each do |status|
    it "queues manual collection after #{status} without duplicating pending requests" do
      RedisConnection.with { |redis| redis.set(described_class.key(kind, candidate_id), status, ex: 1.day.to_i) }
      expect(FollowReviewSampleWorker).to receive(:perform_async).with(kind, candidate_id, 0, nil, 1, true, kind_of(String)).once
      expect(described_class.request(kind, candidate_id, manual: true)).to eq('pending')
      expect(described_class.request(kind, candidate_id, manual: true)).to eq('pending')
    end
  end

  it 'reports waiting time and newly saved pages without allowing a stale job to finish a newer request' do
    request_id = nil
    allow(FollowReviewSampleWorker).to receive(:perform_async) { |*args| request_id = args.last }
    described_class.request(kind, candidate_id, initial_images: 2)
    described_class.update(kind, candidate_id, request_id, phase: 'checking_local', revision: true)
    described_class.wait(kind, candidate_id, request_id, phase: 'waiting_cooldown', seconds: 30, page: 2, attempts: 1)

    expect(described_class.progress(kind, candidate_id)).to include(status: 'pending', phase: 'waiting_cooldown', revision: 1,
                                                                    page: 2, attempts: 1, initial_images: 2, next_at: be_within(1).of(30.seconds.from_now.to_i))
    old_request_id = request_id
    travel_to(16.minutes.from_now) do
      expect(described_class.progress(kind, candidate_id)).to include(status: 'failed', reason: 'expired')
      described_class.request(kind, candidate_id, manual: true)
      expect(described_class.finish(kind, candidate_id, request_id: old_request_id)).to be false
      described_class.finish(kind, candidate_id, request_id: request_id)
      expect(described_class.progress(kind, candidate_id)).to include(status: 'complete', revision: 1)
    end
  end

  it 'prioritizes manual Bluesky reviews and leaves the other API slots available for feeds' do
    expect(FollowReviewSampleWorker).not_to receive(:perform_async)
    described_class.request('bluesky', candidate_id)
    described_class.request('bluesky', candidate_id + 1, manual: true)

    expect(described_class.take_bluesky).to match([candidate_id + 1, kind_of(String), nil, 1, true, 0])
    expect(described_class.take_bluesky).to be_nil

    RedisConnection.with { |redis| redis.del(described_class::BLUESKY_REVIEW_SLOT) }
    expect(described_class.take_bluesky).to match([candidate_id, kind_of(String), nil, 1, false, 0])
  end
end
