# frozen_string_literal: true

module FollowReviewSamples
  module_function

  def status(kind, id)
    RedisConnection.with { |redis| redis.get(key(kind, id)) }
  end

  def request(kind, id, manual: false)
    queued = RedisConnection.with do |redis|
      if manual
        # Permit explicit retries of completed or failed requests without
        # replacing a pending request or its rate-limit cooldown.
        redis.eval(<<~LUA, keys: [key(kind, id)], argv: [15.minutes.to_i]) == 1
          if redis.call('GET', KEYS[1]) == 'pending' then return 0 end
          redis.call('SET', KEYS[1], 'pending', 'EX', ARGV[1])
          return 1
        LUA
      else
        redis.set(key(kind, id), 'pending', nx: true, ex: 15.minutes.to_i)
      end
    end
    if queued
      if manual
        FollowReviewSampleWorker.perform_async(kind, id, 0, nil, 1, true)
      else
        FollowReviewSampleWorker.perform_async(kind, id)
      end
    end
    status(kind, id)
  end

  def finish(kind, id, status = 'complete')
    RedisConnection.with { |redis| redis.set(key(kind, id), status, ex: 1.day.to_i) }
  end

  def wait(kind, id, seconds)
    RedisConnection.with { |redis| redis.set(key(kind, id), 'pending', ex: seconds + 15.minutes.to_i) }
  end

  def key(kind, id)
    "follow_review_sample:#{kind}:#{id}"
  end
end
