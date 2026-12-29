# frozen_string_literal: true

# The media proxy can be requested repeatedly by several browser columns.
# Share the queued and failed state so every request does not repeat a remote
# download. Existing attachment records and favourites are always retained.
module MediaDownloadControl
  module_function

  def request(id)
    return if failure(id)
    return unless RedisConnection.with { |redis| redis.set(queue_key(id), '1', nx: true, ex: 15.minutes.to_i) }

    RedownloadMediaWorker.perform_async(id, false)
  rescue StandardError
    clear_queue(id)
    raise
  end

  def failure(id)
    RedisConnection.with do |redis|
      value = redis.get(failure_key(id))
      [value.to_i, [redis.ttl(failure_key(id)), 1].max] if value
    end
  end

  def failed(id, error = nil)
    response = error.response if error.is_a?(Mastodon::UnexpectedResponseError)
    code = response&.code
    missing = [404, 410].include?(code)
    delay = missing ? 1.hour.to_i : 5.minutes.to_i
    delay = [delay, response.headers['Retry-After'].to_i].max if code == 429
    Rails.logger.warn("Remote media #{id}: #{error&.class || 'file not cached'}#{code ? " HTTP #{code}" : ''}")
    RedisConnection.with { |redis| redis.set(failure_key(id), missing ? '404' : '503', ex: delay) }
    [missing ? 404 : 503, delay]
  end

  def succeeded(id)
    RedisConnection.with { |redis| redis.del(failure_key(id)) }
  end

  def clear_queue(id)
    RedisConnection.with { |redis| redis.del(queue_key(id)) }
  end

  def queue_key(id)
    "media_download_queued:#{id}"
  end

  def failure_key(id)
    "media_download_failure:#{id}"
  end
end
