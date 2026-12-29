# frozen_string_literal: true

# The media proxy can be requested repeatedly by several browser columns.
# Share the queued and failed state so every request does not repeat a remote
# download. Existing attachment records and favourites are always retained.
module MediaDownloadControl
  module_function

  def request(id, remote_url: nil)
    return if failure(id, remote_url: remote_url)
    return unless RedisConnection.with { |redis| redis.set(queue_key(id), '1', nx: true, ex: 15.minutes.to_i) }

    RedownloadMediaWorker.perform_async(id, false)
  rescue StandardError
    clear_queue(id)
    raise
  end

  def failure(id, remote_url: nil)
    retry_after = host_retry_after(remote_url)
    return [503, retry_after] if retry_after.positive?

    RedisConnection.with do |redis|
      key = failure_key(id)
      value = redis.get(key)
      [value.to_i, [redis.ttl(key), 1].max] if value
    end
  end

  def host_unavailable?(remote_url)
    key = host_failure_key(remote_url)
    key.present? && RedisConnection.with { |redis| redis.exists?(key) }
  end

  def host_retry_after(remote_url)
    key = host_failure_key(remote_url)
    return 0 if key.blank?

    retry_at = RedisConnection.with { |redis| redis.get(key).to_i }
    [retry_at - Time.current.to_i, 0].max
  end

  def failed(id, error = nil, remote_url: nil)
    response = error.response if error.is_a?(Mastodon::UnexpectedResponseError)
    code = response&.code
    missing = [404, 410].include?(code)
    delay = missing ? 1.hour.to_i : 5.minutes.to_i
    delay = [delay, response.headers['Retry-After'].to_i].max if code == 429
    host = remote_hostname(remote_url)
    host_key = host_failure_key(remote_url)
    unavailable_host = host.present? && unresolved_host?(error, host)
    delay = 1.hour.to_i if unavailable_host
    Rails.logger.warn("Remote media #{id}: #{error&.class || 'file not cached'}#{code ? " HTTP #{code}" : ''}#{unavailable_host ? " (unresolved host #{host})" : ''}")
    RedisConnection.with do |redis|
      redis.set(failure_key(id), missing ? '404' : '503', ex: delay)
      # Keep the placeholder state longer than the retry interval, so reloading
      # a timeline does not trigger another burst of broken image requests.
      # A manual retry (or a new delivery) can probe the host after one hour.
      redis.set(host_key, Time.current.to_i + delay, ex: 7.days.to_i) if unavailable_host
    end
    [missing ? 404 : 503, delay]
  end

  def succeeded(id, remote_url: nil)
    RedisConnection.with { |redis| redis.del(*[failure_key(id), host_failure_key(remote_url)].compact) }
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

  def remote_hostname(url)
    return if url.blank?

    Addressable::URI.parse(url).normalized_host
  rescue Addressable::URI::InvalidURIError
    nil
  end

  def host_failure_key(url)
    host = remote_hostname(url)
    "media_download_host_failure:#{host}" if host.present?
  end

  # Request::Socket raises this exact SocketError when no address could be
  # resolved. The HTTP client wraps it, so check the original exception. A
  # failure after redirecting to a different host must not block this host.
  def unresolved_host?(error, host)
    while error
      return true if error.is_a?(SocketError) && error.message == "No address for #{host}"
      error = error.cause
    end
    false
  end
end
