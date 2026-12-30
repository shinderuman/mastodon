# frozen_string_literal: true

class FeedApiErrorNotificationWorker
  include Sidekiq::Worker
  include Redisable

  sidekiq_options queue: 'default', retry: 3

  SLOT_KEY = 'feed_api_errors:slack_slot'
  SLACK_API = 'https://slack.com/api/chat.postMessage'

  def self.configured?
    ENV['SLACK_BOT_TOKEN'].present? && ENV['FEED_ERROR_SLACK_CHANNEL_ID'].present?
  end

  # Keep the request context on the original exception. Callers can still handle
  # the same exception class, including rate limits and retryable failures.
  def self.with_request(method, uri)
    yield
  rescue StandardError => error
    error.instance_variable_set(:@feed_api_request, [method.to_s.upcase, uri.to_s])
    raise
  end

  def self.report(operation, error, endpoint: nil, target: nil)
    detail = notification_detail(error, endpoint: endpoint, target: target)
    Rails.logger.warn("Feed API error: #{operation}: #{detail.lines.map(&:strip).join(' | ')}")
    perform_async(operation, detail) if configured?
  rescue StandardError => e
    Rails.logger.warn("Feed API error notification could not be queued: #{e.class}")
  end

  def self.notification_detail(error, endpoint: nil, target: nil)
    detail = if error.is_a?(Mastodon::UnexpectedResponseError) && error.response
               http_detail(error)
             elsif error.is_a?(Exception)
               error.class.name
             else
               error.to_s
             end
    method, url = request_context(error)
    destination = safe_uri(url) || safe_uri(endpoint)
    lines = [detail]
    lines << "接続先: #{[method, destination].compact.join(' ')}" if destination.present?
    lines << "対象: #{target}" if target.present?
    reasons = []
    reasons << safe_text(error.message) if error.is_a?(Mastodon::ValidationError)
    reasons << nested_http_detail(error.cause) if error.is_a?(Exception) && !error.is_a?(Mastodon::UnexpectedResponseError)
    reasons << connection_reason(error)
    reason = reasons.compact_blank.join(' / ')
    lines << "原因: #{reason}" if reason.present?
    lines.join("\n")
  end

  def self.request_context(error)
    while error.is_a?(Exception)
      context = error.instance_variable_get(:@feed_api_request)
      response_uri = error.response.uri if error.is_a?(Mastodon::UnexpectedResponseError) && error.response.respond_to?(:uri)
      return [context&.first, response_uri.to_s] if response_uri.present?
      return context if context.present?

      # Request#perform includes the URL on transport errors (including errors
      # wrapped by Webfinger). Never include its query string in notifications.
      if connection_error?(error)
        uri = error.message[/ on (https?:\/\/[^\s]+)\z/, 1]
        return [nil, uri] if uri.present?
      end
      error = error.cause
    end
    [nil, nil]
  end

  def self.http_detail(error)
    code = error.response.code
    ["HTTP #{code}", Rack::Utils::HTTP_STATUS_CODES[code]].compact.join(' ')
  end

  def self.nested_http_detail(error)
    while error.is_a?(Exception)
      return http_detail(error) if error.is_a?(Mastodon::UnexpectedResponseError) && error.response

      error = error.cause
    end
    nil
  end

  def self.safe_text(message)
    message.to_s.gsub(%r{https?://[^\s]+}) { |url| safe_uri(url).to_s }.gsub(/[\r\n\t`]/, ' ').truncate(300)
  end

  def self.connection_error?(error)
    Mastodon::HTTP_CONNECTION_ERRORS.any? { |type| error.is_a?(type) }
  end

  def self.connection_reason(error)
    while error.is_a?(Exception)
      if connection_error?(error)
        message = error.message.sub(/ on https?:\/\/[^\s]+\z/, '')
        return safe_text(message)
      end
      error = error.cause
    end
    nil
  end

  def self.safe_uri(value)
    return if value.blank?

    uri = Addressable::URI.parse(value.to_s)
    return unless %w(http https).include?(uri.scheme) && uri.host.present?

    uri.userinfo = nil
    uri.query = nil
    uri.fragment = nil
    uri.to_s.gsub(/[\r\n`]/, '')
  rescue Addressable::URI::InvalidURIError
    nil
  end

  private_class_method :request_context, :http_detail, :nested_http_detail, :safe_text, :connection_error?, :connection_reason, :safe_uri

  def perform(operation, detail)
    return unless self.class.configured?

    # Slack permits one message per second per channel. Keep each error as an
    # individual notification, even when several workers fail concurrently.
    acquired = with_redis { |redis| redis.set(SLOT_KEY, '1', nx: true, ex: 1) }
    unless acquired
      delay = with_redis { |redis| [redis.ttl(SLOT_KEY), 1].max }
      self.class.perform_in(delay.seconds, operation, detail)
      return
    end

    payload = { channel: ENV.fetch('FEED_ERROR_SLACK_CHANNEL_ID'), text: "[mastodon] :warning: #{operation}\n```\n#{detail}\n```",
                mrkdwn: true, unfurl_links: false, unfurl_media: false }
    Request.new(:post, SLACK_API, json: payload, follow: false).add_headers('Authorization' => "Bearer #{ENV.fetch('SLACK_BOT_TOKEN')}").perform do |response|
      if response.code == 429
        delay = [response.headers['Retry-After'].to_i, 1].max
        with_redis { |redis| redis.set(SLOT_KEY, '1', ex: delay) }
        self.class.perform_in(delay.seconds, operation, detail)
        next
      end

      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      result = JSON.parse(response.body.to_s)
      unless result['ok'] == true
        code = result['error'].to_s[/\A[a-z_]+\z/] || 'unknown_error'
        raise Mastodon::ValidationError, "Slack notification was rejected: #{code}"
      end
    end
  end
end
