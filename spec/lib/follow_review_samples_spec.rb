# frozen_string_literal: true

require 'rails_helper'

RSpec.describe FollowReviewSamples do
  let(:kind) { 'fediverse' }
  let(:candidate_id) { 999_999 }

  around do |example|
    key = described_class.key(kind, candidate_id)
    RedisConnection.with { |redis| redis.del(key) }
    example.run
  ensure
    RedisConnection.with { |redis| redis.del(key) }
  end

  it 'lets manual collection retry a completed request while automatic collection does not' do
    described_class.finish(kind, candidate_id)
    expect(FollowReviewSampleWorker).not_to receive(:perform_async)
    expect(described_class.request(kind, candidate_id)).to eq('complete')
  end

  %w(complete failed).each do |status|
    it "queues manual collection after #{status} without duplicating pending requests" do
      described_class.finish(kind, candidate_id, status)
      expect(FollowReviewSampleWorker).to receive(:perform_async).with(kind, candidate_id, 0, nil, 1, true).once
      expect(described_class.request(kind, candidate_id, manual: true)).to eq('pending')
      expect(described_class.request(kind, candidate_id, manual: true)).to eq('pending')
    end
  end
end
