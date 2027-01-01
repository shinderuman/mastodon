# frozen_string_literal: true

class TagDiscoveryReviewSampleService < BaseService
  include Redisable
  include Lockable

  class Unavailable < Mastodon::ValidationError; end

  UNAVAILABLE_CODES = [401, 403, 404, 410].freeze
  SUPPORTED_KINDS = %w(mastodon misskey).freeze
  BRIDGE_HOST = 'bsky.brid.gy'
  BRIDGE_CURSOR_PREFIX = 'bluesky:'

  def self.public_url(value)
    return unless value.is_a?(String)

    uri = Addressable::URI.parse(value)
    host = uri.normalized_host
    value if uri.scheme == 'https' && host&.match?(TagDiscoveryEndpoint::HOST_PATTERN) &&
             !host.match?(/\A[\d.]+\z/) && uri.userinfo.nil? && [nil, 443].include?(uri.port)
  rescue Addressable::URI::InvalidURIError
    nil
  end

  def call(record)
    conditions = record.tag_discovery_config.tag_conditions
    capture_local(record, conditions: conditions) if record.review_sample_started_at.nil?
    return finish(record, conditions) unless conditions&.dig(:any)&.present?

    started_at = record.review_sample_started_at || Time.current
    cursor = record.review_sample_cursor
    if bluesky_bridge?(record)
      result = sample_bridge_page(record, conditions, cursor: cursor, pending_only: true)
      return unless result

      dates, next_cursor = result
    else
      endpoint, posts, cursor = sample_page(record, cursor: cursor, refresh_profile: record.review_sample_started_at.nil?)
      return unless record.reload.review_pending?

      posts.each { |entry| capture_post(record, endpoint, entry, conditions) }
      dates = posts.filter_map { |post| post_date(endpoint, post) }
      next_cursor = posts.last&.fetch('id', nil)
    end
    if next_cursor.blank? || next_cursor == cursor || (dates.present? && dates.max < started_at - 7.days)
      finish(record, conditions)
    else
      record.update!(review_sample_started_at: started_at, review_sample_cursor: next_cursor, review_sample_next_at: 1.minute.from_now)
    end
  end

  # Tag searches already contain candidate posts; keep that evidence without
  # requesting another remote timeline during discovery.
  def capture(record, endpoint, entry, conditions: record.tag_discovery_config.tag_conditions)
    return unless record.review_pending?

    author = endpoint.kind == 'mastodon' ? entry['account'] : entry['user']
    if author.is_a?(Hash)
      record.with_lock do
        return unless record.review_pending?

        attrs = profile_attributes(endpoint, author)
        saved_host = record.review_profile['source_host'].presence || record.source_host
        attrs = attrs.except('source_id', 'source_host', 'source_kind') unless saved_host == endpoint.host
        previous = record.review_profile
        attributes = previous.merge(attrs.reject { |_, value| value.blank? })
        updates = { review_profile: attributes }
        if record.review_sample_cursor.present? && %w(source_id source_host source_kind).any? { |key| previous[key] != attributes[key] }
          updates.merge!(review_sample_started_at: nil, review_sample_cursor: nil)
        end
        record.update!(updates)
      end
    end
    capture_post(record, endpoint, entry, conditions)
  end

  def capture_local(record, conditions: record.tag_discovery_config.tag_conditions, older: false)
    target = record.target_account
    return unless target && conditions&.dig(:any)&.present?

    # Start with the account's own ordered statuses. Joining all tagged posts
    # before the account filter can scan millions of rows on a small instance.
    scope = Status.where(account: target, visibility: %i(public unlisted)).without_reblogs
                  .preload(:media_attachments, :tags)
    records = if older
                scope.order(id: :desc).limit(500)
              else
                scope.where(created_at: 7.days.ago..).find_each(batch_size: 100)
              end
    records.each do |status|
      tags = TagDiscoveryConfig.normalize_tags(status.tags.map(&:name))
      next unless TagDiscoveryConfig.matching_tags?(tags, conditions)

      images = status.media_attachments.select(&:image?).filter_map do |media|
        if media.needs_redownload? || media.on_hold?
          full = self.class.public_url(media.remote_url)
          thumb = self.class.public_url(media.thumbnail_remote_url) || full
        else
          serializer = REST::MediaAttachmentSerializer.new(media)
          full = self.class.public_url(serializer.url)
          thumb = self.class.public_url(serializer.preview_url) || full
        end
        { url: full, preview: thumb, description: media.description.to_s } if full && thumb
      end
      url = self.class.public_url(status.url) || self.class.public_url(status.uri)
      uri = self.class.public_url(status.uri) || url
      ourt_image_id = TagDiscoveryEndpoint.ourt_image_id('mastodon', { 'content' => status.text })
      store_post(record, uri, url, status.created_at, images, tags, ourt_image_id)
    end
  end

  def supplement(record, cursor: nil, manual: false)
    conditions = record.tag_discovery_config.tag_conditions
    return unless conditions&.dig(:any)&.present?

    if cursor.nil?
      yield 'checking_local', nil, false if block_given?
      capture_local(record, conditions: conditions, older: true)
      yield 'checking_local', nil, true if block_given?
    end
    samples = record.tag_discovery_review_posts.matching_tags(conditions)
    count = samples.sum(Arel.sql('GREATEST(jsonb_array_length(images), CASE WHEN ourt_image_id IS NOT NULL THEN 1 ELSE 0 END)'))
    return if count >= 5 && !manual

    if bluesky_bridge?(record)
      yield 'fetching_posts', PrivateBlueskySyncService::API, false if block_given?
      _, next_cursor = sample_bridge_page(record, conditions, cursor: cursor)
    else
      endpoint, posts, cursor = sample_page(record, cursor: cursor, refresh_profile: cursor.nil?) do |phase, url|
        yield phase, url, false if block_given?
      end
      posts.each { |entry| capture_post(record, endpoint, entry, conditions) }
      next_cursor = posts.last&.fetch('id', nil)
    end
    count = samples.sum(Arel.sql('GREATEST(jsonb_array_length(images), CASE WHEN ourt_image_id IS NOT NULL THEN 1 ELSE 0 END)'))
    next_cursor if next_cursor != cursor && (manual || count < 5)
  end

  private

  def bluesky_bridge?(record)
    handle, domain = record.acct.split('@', 2)
    domain == BRIDGE_HOST && handle&.match?(PrivateBlueskySourceService::HANDLE_PATTERN)
  end

  # Bridgy exposes ActivityPub, but does not implement Mastodon/Misskey's
  # account API. Read the public Bluesky feed using the same rate-limited slot
  # as regular Bluesky synchronization, preserving the bridged post identity.
  def sample_bridge_page(record, conditions, cursor:, pending_only: false)
    handle = record.acct.split('@', 2).first
    saved = record.review_profile
    did = saved['source_id'] if saved['source_kind'] == 'bluesky' && saved['source_id'].to_s.match?(PrivateBlueskyFeed::DID_PATTERN)
    actor = did || handle
    cursor = cursor&.start_with?(BRIDGE_CURSOR_PREFIX) ? cursor.delete_prefix(BRIDGE_CURSOR_PREFIX) : nil
    uri = Addressable::URI.parse(PrivateBlueskySyncService::API)
    uri.query_values = { actor: actor, limit: 100, filter: 'posts_no_replies', cursor: cursor }.compact
    page = nil
    with_redis_lock('private_bluesky:shared_sync', raise_on_failure: false) do
      claim_bridge_slot!

      page = PrivateBlueskyApi.get(uri) do |response|
        raise TagDiscoveryRateLimit::CoolingDown, [PrivateBlueskyApi.cooldown_seconds, 10].max if response.code == 429
        raise Unavailable, "Bluesky profile not found for #{record.acct}" if PrivateBlueskyApi.profile_unavailable?(response)
        raise Mastodon::UnexpectedResponseError, response unless response.code == 200

        JSON.parse(response.body.to_s)
      end
    end
    raise TagDiscoveryRateLimit::CoolingDown, 10 unless page
    return if pending_only && !record.reload.review_pending?

    dates = page.fetch('feed').filter_map { |entry| capture_bridge_post(record, entry, conditions, actor) }
    next_cursor = page['cursor'].presence
    [dates, next_cursor && "#{BRIDGE_CURSOR_PREFIX}#{next_cursor}"]
  end

  # The regular scheduler runs every ten seconds. While holding its shared
  # lock, wait for the previous slot to expire so a bridged review cannot be
  # starved by the regular feed job, without increasing the request rate.
  def claim_bridge_slot!
    return if PrivateBlueskyApi.claim_feed_slot

    remaining = PrivateBlueskyApi.feed_slot_seconds
    if remaining.between?(0, 10) && !PrivateBlueskyApi.cooling_down?
      sleep(remaining + 1)
      return if PrivateBlueskyApi.claim_feed_slot
    end

    raise TagDiscoveryRateLimit::CoolingDown, [PrivateBlueskyApi.cooldown_seconds, 10].max
  end

  def capture_bridge_post(record, entry, conditions, actor)
    return unless entry.is_a?(Hash) && entry['post'].is_a?(Hash)

    post = entry['post']
    author = post['author']
    return unless author.is_a?(Hash) && (author['did'] == actor || author['handle'].to_s.casecmp?(actor)) && !entry.dig('reason', '$type').to_s.end_with?('#reasonRepost')

    did = author['did'].to_s
    return unless did.match?(PrivateBlueskyFeed::DID_PATTERN)

    match = post['uri'].to_s.match(%r{\Aat://#{Regexp.escape(did)}/app\.bsky\.feed\.post/([A-Za-z0-9._~:-]+)\z})
    data = post['record']
    return unless match && data.is_a?(Hash) && data['$type'] == 'app.bsky.feed.post'

    labels = (Array(post['labels']) + Array(author['labels'])).reject { |label| label['neg'] }.pluck('val')
    return if (labels & PrivateBlueskySyncService::OMIT_LABELS).present?

    date = Time.iso8601(data['createdAt'])
    return if date > Time.current

    if record.review_profile['source_kind'] != 'bluesky' || record.review_profile['source_id'] != did
      record.with_lock do
        profile = record.review_profile.merge('source_host' => BRIDGE_HOST, 'source_kind' => 'bluesky', 'source_id' => did,
                                             'display_name' => author['displayName'].to_s, 'avatar_url' => PrivateBlueskyFeed.image_url(author['avatar']))
        record.update!(review_profile: profile)
      end
    end
    tags = PrivateBlueskyFeed.record_tags(data)
    if TagDiscoveryConfig.matching_tags?(tags, conditions)
      url = "https://bsky.app/profile/#{did}/post/#{match[1]}"
      ourt_image_id = TagDiscoveryEndpoint.ourt_image_id('misskey', { 'text' => data['text'] })
      store_post(record, "https://#{BRIDGE_HOST}/convert/ap/#{post['uri']}", url, date, PrivateBlueskyFeed.image_views(post['embed']), tags, ourt_image_id)
    end
    date
  rescue ArgumentError, TypeError
    nil
  end

  # The patrol source can return federated accounts whose remote cache has
  # already been removed. Use the author's own server for subsequent requests
  # and use the patrol API as a fallback. IDs and cursors are server-specific.
  def sample_page(record, cursor:, refresh_profile:)
    domain = record.acct.split('@', 2).last
    sources = record.tag_discovery_config.tag_discovery_sources.where(host: [domain, record.source_host]).index_by(&:host)
    saved = record.review_profile
    hosts = [domain, sources[record.source_host]&.host].compact.uniq
    hosts.unshift(saved['source_host']) if cursor.present? && hosts.include?(saved['source_host'])
    last_error = nil
    transient_error = nil

    hosts.uniq.each do |host|
      kind = sources[host]&.kind
      kind ||= saved['source_kind'] if saved['source_host'] == host && SUPPORTED_KINDS.include?(saved['source_kind'])
      endpoint = TagDiscoveryEndpoint.new(host, kind: kind)
      unless endpoint.kind
        yield 'detecting_api', "https://#{host}" if block_given?
        next unless endpoint.detect_account_api!
      end

      same_endpoint = saved['source_host'] == host && saved['source_kind'] == endpoint.kind
      identifier = same_endpoint ? saved['source_id'] : nil
      page_cursor = identifier.present? ? cursor : nil
      profile = nil
      if refresh_profile || identifier.blank?
        yield 'fetching_profile', "https://#{host}" if block_given?
        profile = lookup_profile(endpoint, record.acct, identifier)
        raise Mastodon::ValidationError, 'Invalid review profile' unless profile.is_a?(Hash) && profile['id'].present?

        page_cursor = nil if profile['id'] != identifier
        identifier = profile['id']
      end

      yield 'fetching_posts', "https://#{host}" if block_given?
      posts = endpoint.account_posts(identifier, cursor: page_cursor)
      raise Mastodon::ValidationError, 'Invalid review posts' unless posts.is_a?(Array)

      if profile
        record.with_lock do
          previous = record.review_profile
          attributes = previous.merge(profile_attributes(endpoint, profile))
          reset_scan = record.review_sample_cursor.present? && %w(source_host source_kind source_id).any? { |key| previous[key] != attributes[key] }
          updates = { review_profile: attributes }
          updates.merge!(review_sample_started_at: nil, review_sample_cursor: nil) if reset_scan
          record.update!(updates)
        end
      end
      return [endpoint, posts, page_cursor]
    rescue Mastodon::UnexpectedResponseError => e
      raise unless UNAVAILABLE_CODES.include?(e.response&.code)

      last_error = e
    rescue Mastodon::HostValidationError => e
      last_error = e
    rescue *Mastodon::HTTP_CONNECTION_ERRORS => e
      transient_error = e
    end

    raise transient_error if transient_error

    raise Unavailable, "Review account API unavailable for #{record.acct} (#{hosts.uniq.join(', ')})", cause: last_error
  end

  def lookup_profile(endpoint, acct, identifier)
    endpoint.account_details(acct, identifier: identifier)
  rescue Mastodon::UnexpectedResponseError => e
    raise unless identifier.present? && [404, 410].include?(e.response&.code)

    # A formerly known ID may have disappeared after the remote cache expired.
    endpoint.account_details(acct)
  end

  def finish(record, conditions)
    posts = record.tag_discovery_review_posts
    recent = posts.matching_tags(conditions).order(published_at: :desc, id: :desc).limit(20).pluck(:id)
    posts.where('cardinality(tags) = 0').delete_all
    posts.where.not(id: recent).where('published_at < ?', 7.days.ago).delete_all
    record.update!(review_sampled_at: Time.current, review_sample_started_at: nil, review_sample_cursor: nil, review_sample_next_at: 7.days.from_now)
  end

  def profile_attributes(endpoint, author)
    mastodon = endpoint.kind == 'mastodon'
    { 'source_id' => author['id'], 'source_host' => endpoint.host, 'source_kind' => endpoint.kind,
      'display_name' => (mastodon ? author['display_name'] : author['name']).to_s,
      'avatar_url' => self.class.public_url(mastodon ? (author['avatar_static'] || author['avatar']) : author['avatarUrl']),
      'profile_url' => self.class.public_url(author['url'] || author['uri']),
      'description' => ActionView::Base.full_sanitizer.sanitize((mastodon ? author['note'] : author['description']).to_s) }
  end

  def capture_post(record, endpoint, entry, conditions)
    return unless entry.is_a?(Hash) && %w(public unlisted home).include?(entry['visibility'])
    return if entry['reblog'].present? || entry['renoteId'].present? || entry['localOnly'] == true

    tags = TagDiscoveryConfig.post_tags(endpoint.kind, entry)
    return unless TagDiscoveryConfig.matching_tags?(tags, conditions)

    published_at = post_date(endpoint, entry)
    # Keep older examples when a candidate has no recent matching posts;
    # finish retains older examples, and the seven-day count is queried separately.
    return unless published_at && published_at <= Time.current

    mastodon = endpoint.kind == 'mastodon'
    images = Array(mastodon ? entry['media_attachments'] : entry['files']).filter_map do |media|
      next unless media.is_a?(Hash) && (media['type'] == 'image' || media['type'].to_s.start_with?('image/'))

      full = self.class.public_url(media['url'] || media['remote_url'])
      thumb = self.class.public_url(mastodon ? media['preview_url'] : media['thumbnailUrl']) || full
      { url: full, preview: thumb, description: (mastodon ? media['description'] : media['comment']).to_s } if full && thumb
    end
    url = self.class.public_url(entry['url'] || entry['uri'])
    url ||= "https://#{endpoint.host}/notes/#{Addressable::URI.encode_component(entry['id'].to_s, Addressable::URI::CharacterClasses::UNRESERVED)}" unless mastodon
    ourt_image_id = TagDiscoveryEndpoint.ourt_image_id(endpoint.kind, entry)
    store_post(record, self.class.public_url(entry['uri']) || url, url, published_at, images, tags, ourt_image_id)
  end

  def post_date(endpoint, entry)
    Time.iso8601((endpoint.kind == 'mastodon' ? entry['created_at'] : entry['createdAt']).to_s)
  rescue ArgumentError
    nil
  end

  def store_post(record, uri, url, date, images, tags, ourt_image_id)
    return if uri.blank? || url.blank? || (images.empty? && ourt_image_id.blank?)

    post = record.tag_discovery_review_posts.find_or_initialize_by(uri: uri)
    post.update!(url: url, published_at: date, images: images, tags: tags, ourt_image_id: ourt_image_id)
  end
end
