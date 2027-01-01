# frozen_string_literal: true

module PrivateBlueskyApi
  extend Redisable

  COOLDOWN_KEY = 'private_bluesky:api_cooldown'
  COOLDOWN_UNTIL_KEY = 'private_bluesky:api_cooldown_until'
  FAILURE_KEY = 'private_bluesky:api_rate_limit_failures'
  SLOT_KEY = 'private_bluesky:feed_slot'

  module_function

  def cooling_down?
    with_redis { |redis| redis.exists?(COOLDOWN_KEY) }
  end

  def cooldown_seconds
    with_redis { |redis| [redis.ttl(COOLDOWN_KEY), 0].max }
  end

  def claim_feed_slot
    !cooling_down? && with_redis { |redis| redis.set(SLOT_KEY, '1', nx: true, ex: 10) }
  end

  def feed_slot_seconds
    with_redis { |redis| redis.ttl(SLOT_KEY) }
  end

  def profile_unavailable?(response)
    return false unless response.code == 400

    error = JSON.parse(response.body.to_s)
    error.is_a?(Hash) && error['error'] == 'InvalidRequest' && error['message'].to_s.casecmp?('Profile not found')
  rescue JSON::ParserError
    false
  end

  def get(uri)
    FeedApiErrorNotificationWorker.with_request(:get, uri) do
      raise Mastodon::ValidationError, 'Bluesky API is temporarily rate limited' if cooling_down?

      Request.new(:get, uri.to_s, read_timeout: 20).perform do |response|
        if response.code == 429
          apply_cooldown(response)
        elsif response.code == 200
          with_redis { |redis| redis.del(FAILURE_KEY) }
        end
        yield response
      end
    end
  end

  def apply_cooldown(response)
    with_redis do |redis|
      failures = redis.incr(FAILURE_KEY)
      redis.expire(FAILURE_KEY, 1.day.to_i)
      now = Time.current.to_i
      retry_after = response.headers['Retry-After'].to_s
      delay = if retry_after.match?(/\A\d+\z/)
                retry_after.to_i
              elsif retry_after.present?
                begin
                  Time.httpdate(retry_after).to_i - now
                rescue ArgumentError
                  0
                end
              else
                0
              end
      reset = response.headers['RateLimit-Reset'] || response.headers['X-RateLimit-Reset']
      if reset.to_s.match?(/\A\d+\z/)
        reset_time = reset.to_i
        reset_delay = if reset_time > now
                        reset_time - now
                      elsif reset_time < 1.day.to_i
                        reset_time
                      else
                        0
                      end
        delay = [delay, reset_delay].max
      end
      delay = [60 * (2**[failures - 1, 6].min) + rand(15), delay].max
      delay = [delay, redis.ttl(COOLDOWN_KEY)].max
      redis.set(COOLDOWN_KEY, '1', ex: delay)
      redis.set(COOLDOWN_UNTIL_KEY, now + delay, ex: delay + 1.day.to_i)
    end
  end
end
