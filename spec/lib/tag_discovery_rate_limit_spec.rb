# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryRateLimit do
  let(:host) { 'misskey.io' }
  let(:path) { '/api/notes/search-by-tag' }

  around do |example|
    keys = %w(cooldown search_interval search_slot rate_failures).map { |key| "tag_discovery:#{key}:#{host}" }
    RedisConnection.with { |redis| redis.del(*keys) }
    example.run
  ensure
    RedisConnection.with { |redis| redis.del(*keys) }
  end

  it 'shares the search interval between callers without restricting other hosts or endpoints' do
    described_class.check!(host, path)
    expect { described_class.check!(host, path) }.to raise_error(TagDiscoveryRateLimit::CoolingDown)
    expect { described_class.check!('neko.blue', path) }.not_to raise_error
    expect { described_class.check!(host, '/api/users/notes') }.not_to raise_error
  end

  it 'honours Retry-After and blocks other requests to the same host after a 429' do
    response = instance_double(HTTP::Response, headers: { 'Retry-After' => '3600' })
    described_class.limited!(host, response)
    expect { described_class.check!(host, '/api/users/notes') }.to raise_error(TagDiscoveryRateLimit::CoolingDown) do |error|
      expect(error.retry_at).to be_within(5.seconds).of(1.hour.from_now)
    end
  end
end
