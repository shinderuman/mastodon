# frozen_string_literal: true

module TagDiscoveryRateLimit
  class CoolingDown < StandardError
    attr_reader :retry_at

    def initialize(seconds)
      @retry_at = [seconds, 1].max.seconds.from_now
      super('Discovery API waiting for its next permitted request')
    end
  end

  module_function

  def cooldown_seconds(host)
    RedisConnection.with { |redis| [redis.ttl("tag_discovery:cooldown:#{host}"), 0].max }
  end

  def check!(host, path)
    RedisConnection.with do |redis|
      remaining = redis.ttl("tag_discovery:cooldown:#{host}")
      raise CoolingDown, remaining if remaining.positive?

      next unless host == 'misskey.io' && path == '/api/notes/search-by-tag'

      interval = [15.minutes.to_i, redis.get("tag_discovery:search_interval:#{host}").to_i].max
      key = "tag_discovery:search_slot:#{host}"
      raise CoolingDown, redis.ttl(key) unless redis.set(key, '1', nx: true, ex: interval)
    end
  end

  def limited!(host, response)
    retry_after = response.headers['Retry-After'].to_s
    delay = if retry_after.match?(/\A\d+\z/)
              retry_after.to_i
            elsif retry_after.present?
              Time.httpdate(retry_after).to_i - Time.current.to_i
            else
              0
            end
    base = host == 'misskey.io' ? 30.minutes.to_i : 5.minutes.to_i
    RedisConnection.with do |redis|
      failures_key = "tag_discovery:rate_failures:#{host}"
      failures = redis.incr(failures_key)
      redis.expire(failures_key, 1.day.to_i)
      delay = [delay, base * 2**[failures - 1, 4].min, redis.ttl("tag_discovery:cooldown:#{host}")].max
      redis.set("tag_discovery:cooldown:#{host}", '1', ex: delay)
      redis.set("tag_discovery:search_interval:#{host}", [delay, 1.hour.to_i].min, ex: 1.day.to_i) if host == 'misskey.io'
    end
  rescue ArgumentError
    RedisConnection.with { |redis| redis.set("tag_discovery:cooldown:#{host}", '1', ex: 30.minutes.to_i) }
  end
end
