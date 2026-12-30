# frozen_string_literal: true

require 'rails_helper'

RSpec.describe FeedApiErrorNotificationWorker do
  around do |example|
    ClimateControl.modify SLACK_BOT_TOKEN: 'test-token', FEED_ERROR_SLACK_CHANNEL_ID: 'test-channel' do
      RedisConnection.with { |redis| redis.del(described_class::SLOT_KEY) }
      example.run
    ensure
      RedisConnection.with { |redis| redis.del(described_class::SLOT_KEY) }
    end
  end

  it 'sends an individual notification without waiting for an aggregation interval' do
    request = stub_request(:post, described_class::SLACK_API)
              .with(headers: { 'Authorization' => 'Bearer test-token' }, body: hash_including('channel' => 'test-channel', 'text' => "[mastodon] :warning: Follow Bot 巡回エラー (fedibird.com)\n```\nHTTP 503 Service Unavailable\n```", 'mrkdwn' => true))
              .to_return(status: 200, body: { ok: true }.to_json)

    described_class.new.perform('Follow Bot 巡回エラー (fedibird.com)', 'HTTP 503 Service Unavailable')

    expect(request).to have_been_requested.once
  end

  it 'includes the requested API, account and DNS error without URL query parameters' do
    operation = 'Follow Bot 審査画像追加取得エラー'
    url = 'https://example.net/api/v2/instance?token=secret#fragment'
    error = HTTP::ConnectionError.new("failed to connect: No address for example.net on #{url}")
    expect(described_class).to receive(:perform_async).with(operation, "HTTP::ConnectionError\n接続先: GET https://example.net/api/v2/instance\n対象: artist@example.net\n原因: failed to connect: No address for example.net")

    begin
      described_class.with_request(:get, url) { raise error }
    rescue HTTP::ConnectionError => caught
      described_class.report(operation, caught, target: 'artist@example.net')
    end
  end

  it 'uses the actual response URL for HTTP errors and omits credentials' do
    response = instance_double(HTTP::Response, code: 429, uri: Addressable::URI.parse('https://user:password@example.net/api/notes/search-by-tag?token=secret'))
    error = Mastodon::UnexpectedResponseError.new(response)
    expect(described_class.notification_detail(error)).to eq("HTTP 429 Too Many Requests\n接続先: https://example.net/api/notes/search-by-tag")
  end

  it 'recovers the request context from a wrapped validation error' do
    begin
      described_class.with_request(:post, 'https://example.net/api/users/notes') { raise JSON::ParserError, 'bad response' }
    rescue JSON::ParserError
      error = begin
        raise Mastodon::ValidationError, 'Invalid server response'
      rescue Mastodon::ValidationError => wrapped
        wrapped
      end
      expect(described_class.notification_detail(error)).to eq("Mastodon::ValidationError\n接続先: POST https://example.net/api/users/notes\n原因: Invalid server response")
    end
  end

  it 'reports the status from an HTTP error wrapped by API detection' do
    response = instance_double(HTTP::Response, code: 502, uri: Addressable::URI.parse('https://example.net/api/v2/instance'))
    begin
      raise Mastodon::UnexpectedResponseError, response
    rescue Mastodon::UnexpectedResponseError
      error = begin
        raise Mastodon::ValidationError, 'Server API detection failed'
      rescue Mastodon::ValidationError => wrapped
        wrapped
      end
      expect(described_class.notification_detail(error)).to eq("Mastodon::ValidationError\n接続先: https://example.net/api/v2/instance\n原因: Server API detection failed / HTTP 502 Bad Gateway")
    end
  end

  it 'reschedules the same notification according to Slack Retry-After' do
    stub_request(:post, described_class::SLACK_API).to_return(status: 429, headers: { 'Retry-After' => '15' })
    expect(described_class).to receive(:perform_in).with(15.seconds, 'Bluesky', 'HTTP 503')

    described_class.new.perform('Bluesky', 'HTTP 503')
  end
end
