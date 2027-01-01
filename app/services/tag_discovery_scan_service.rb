# frozen_string_literal: true

class TagDiscoveryScanService < BaseService
  def call(config)
    prepare(config)
    return unless @conditions && @conditions[:any].present?

    config.tag_discovery_sources.find_each { |source| scan_source(source) }
  end

  def capture_posts(config, source, posts)
    prepare(config)
    return unless @conditions&.dig(:any)&.present? && @allowed_hosts.include?(source.host)

    endpoint = TagDiscoveryEndpoint.new(source.host, kind: source.kind)
    posts.each { |entry| discover(endpoint, entry) }
  end

  private

  def prepare(config)
    @config = config
    @conditions = config.tag_conditions
    @allowed_hosts = config.tag_discovery_sources.pluck(:host)
    @language_cache = {}
    # Older cursors were collected with attachment-only API filtering.
    @signature = Digest::SHA256.hexdigest([@conditions, config.only_media?, config.japanese_only?, 'ourt_links'].to_json)
  end

  def scan_source(source)
    endpoint = TagDiscoveryEndpoint.new(source.host, kind: source.kind)
    search_target = @conditions[:any].map { |tag| "##{tag}" }.join(', ')
    previous = source.cursors['signature'] == @signature ? source.cursors : {}
    cursors = previous.fetch('tags', {}).dup

    if endpoint.kind == 'misskey' && previous['mode'] != 'individual' && scan_combined(source, endpoint, cursors)
      source.update!(last_error: nil)
      return
    end

    # Some Misskey forks silently return an empty array for otherwise valid OR queries.
    # Remember the fallback for this source and tag configuration.
    cursors = cursors.slice(*@conditions[:any])
    store_cursors(source, cursors, 'individual')
    tags = @conditions[:any]
    next_index = previous.fetch('next_tag_index', 0).to_i % tags.size
    ordered_tags = tags.rotate(next_index)
    # Misskey.io already uses a shared interval between individual searches.
    ordered_tags = ordered_tags.take(1) if source.host == 'misskey.io'
    ordered_tags.each do |tag|
      search_target = "##{tag}"
      posts = search_posts(endpoint, tag, cursor: cursors[tag], limit: TagDiscoveryEndpoint::POST_LIMIT)
      next_index = (next_index + 1) % tags.size
      ingest(source, endpoint, posts, cursors, tag, 'individual', next_tag_index: next_index)
    end
    source.update!(last_error: nil)
  rescue TagDiscoveryRateLimit::CoolingDown
    # Another request consumed the host's allowed slot or the host requested a pause.
  rescue Mastodon::ValidationError, Mastodon::UnexpectedResponseError, *Mastodon::HTTP_CONNECTION_ERRORS => e
    error = e.is_a?(Mastodon::UnexpectedResponseError) && e.response ? "HTTP #{e.response.code}" : e.class.name
    Rails.logger.warn("Tag discovery #{source.host}: #{error}")
    FeedApiErrorNotificationWorker.report("Follow Bot 巡回エラー (#{source.host})", e, endpoint: "https://#{source.host}", target: search_target)
    source.update!(last_error: error)
  end

  def scan_combined(source, endpoint, cursors)
    query = @conditions[:any].map { |tag| ([tag] + @conditions[:all]).uniq }
    posts = search_posts(endpoint, query, cursor: cursors['combined'], limit: 100)
    # Some servers return a stale historical subset for OR searches even
    # though the individual tag endpoints contain recent posts.
    return false if cursors['combined'].blank? && (posts.empty? || stale_combined_result?(posts))

    ingest(source, endpoint, posts, cursors.slice('combined'), 'combined', 'combined')
    true
  end

  # Tag search is read-only, including Misskey's POST endpoint. Retry a
  # temporary transport failure once without moving the pagination cursor.
  # Misskey.io's dedicated search slot must wait for the next permitted run.
  def search_posts(endpoint, tag, cursor:, limit:)
    retried = false
    begin
      endpoint.posts(tag, cursor: cursor, only_media: false, limit: limit)
    rescue HTTP::ConnectionError, HTTP::TimeoutError => e
      raise if retried || endpoint.host == 'misskey.io'

      retried = true
      Rails.logger.warn("Tag discovery #{endpoint.host}: #{e.class}, retrying tag search")
      sleep 2
      retry
    end
  end

  def stale_combined_result?(posts)
    posts.all? { |post| post['createdAt'].present? && Time.iso8601(post['createdAt']) < 7.days.ago }
  rescue ArgumentError
    false
  end

  def ingest(source, endpoint, posts, cursors, key, mode, next_tag_index: nil)
    posts.each { |entry| discover(endpoint, entry) }
    # Mastodon IDs are decimal strings and Misskey IDs are lexically ordered.
    latest = endpoint.kind == 'mastodon' ? posts.pluck('id').max_by(&:to_i) : posts.pluck('id').max
    cursors[key] = latest if latest.present?
    store_cursors(source, cursors, mode, next_tag_index: next_tag_index)
  end

  def store_cursors(source, cursors, mode, next_tag_index: nil)
    next_tag_index ||= source.cursors['next_tag_index'] if source.cursors['signature'] == @signature && mode == 'individual'
    source.update!(cursors: { 'signature' => @signature, 'tags' => cursors, 'mode' => mode, 'next_tag_index' => next_tag_index }.compact)
  end

  def discover(endpoint, entry)
    return unless entry['visibility'] == 'public' && eligible_post?(endpoint, entry)

    acct = account_handle(endpoint, entry)
    return if acct.blank?

    record = @config.accounts_for_following.find_by(acct: acct)
    # A recorded follow or exclusion applies across all of the owner's columns.
    if record
      if record.state == 'pending' && !record.excluded? && ((record.tag_discovery_config_id == @config.id && !@allowed_hosts.include?(record.source_host)) || (record.tag_discovery_config_id != @config.id && !record.tag_discovery_config.runnable?))
        record.update!(tag_discovery_config: @config, source_host: endpoint.host, review_sampled_at: nil,
                       review_sample_cursor: nil, review_sample_started_at: nil, review_sample_next_at: nil)
      end
      conditions = record.tag_discovery_config_id == @config.id ? @conditions : record.tag_discovery_config.tag_conditions
      TagDiscoveryReviewSampleService.new.capture(record, endpoint, entry, conditions: conditions)
      return
    end

    return if @config.japanese_only? && !japanese_account?(endpoint, entry, acct)

    candidate = @config.accounts_for_following.create_or_find_by!(acct: acct) do |item|
      item.tag_discovery_config = @config
      item.source_host = endpoint.host
    end
    TagDiscoveryReviewSampleService.new.capture(candidate, endpoint, entry, conditions: @conditions)
  end

  def eligible_post?(endpoint, entry)
    if endpoint.kind == 'mastodon'
      return false if entry['reblog'].present?
      has_image = Array(entry['media_attachments']).any? { |media| media['type'] == 'image' }
    else
      return false if entry['renoteId'].present? || entry['localOnly'] == true
      has_image = Array(entry['files']).any? { |media| media['type'].to_s.start_with?('image/') }
    end

    return false if @config.only_media? && !has_image && TagDiscoveryEndpoint.ourt_image_id(endpoint.kind, entry).blank?

    TagDiscoveryConfig.matching_tags?(TagDiscoveryConfig.post_tags(endpoint.kind, entry), @conditions)
  end

  def account_handle(endpoint, entry)
    handle = if endpoint.kind == 'mastodon'
               entry.dig('account', 'acct').to_s
             else
               user = entry['user'] || {}
               return if user['username'].blank?

               [user['username'], user['host'].presence || endpoint.host].join('@')
             end
    handle = "#{handle}@#{endpoint.host}" unless handle.include?('@')
    TagDiscoveryEndpoint.normalize_acct(handle)
  end

  def japanese_account?(endpoint, entry, acct)
    return true if @allowed_hosts.include?(acct.split('@', 2).last)
    return true if entry['language'] == 'ja' || japanese_text?(entry['content'] || entry['text'])
    return true if @language_cache[acct]

    unless @language_cache.key?(acct)
      key = "tag_discovery:language:#{endpoint.host}:#{acct}"
      cached = RedisConnection.with { |redis| redis.get(key) }
      @language_cache[acct] = cached.nil? ? japanese_text?(endpoint.profile_text(entry)) : cached == '1'
      RedisConnection.with { |redis| redis.set(key, @language_cache[acct] ? '1' : '0', ex: 1.day.to_i) } if cached.nil?
    end
    @language_cache[acct]
  rescue Mastodon::UnexpectedResponseError => e
    raise if e.response&.code == 429

    false
  rescue Mastodon::ValidationError, *Mastodon::HTTP_CONNECTION_ERRORS
    false
  end

  def japanese_text?(value)
    text = ActionView::Base.full_sanitizer.sanitize(value.to_s)
    text.gsub(%r{https?://\S+|#[^\s#]+|:[a-zA-Z0-9_@.-]+:}, '').match?(/[\p{Hiragana}\p{Katakana}]/)
  end
end
