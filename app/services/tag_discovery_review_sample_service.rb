# frozen_string_literal: true

class TagDiscoveryReviewSampleService < BaseService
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
    source = record.tag_discovery_config.tag_discovery_sources.find_by(host: record.source_host)
    capture_local(record, conditions: conditions) if record.review_sample_started_at.nil?
    return finish(record, conditions) unless source && conditions&.dig(:any)&.present?

    endpoint = TagDiscoveryEndpoint.new(source.host, kind: source.kind)
    started_at = record.review_sample_started_at || Time.current
    if record.review_sample_started_at.nil?
      identifier = record.review_profile['source_id'] if record.review_profile['source_host'] == source.host
      profile = endpoint.account_details(record.acct, identifier: identifier)
      raise Mastodon::ValidationError, 'Invalid review profile' unless profile.is_a?(Hash) && profile['id'].present?

      record.update!(review_profile: record.review_profile.merge(profile_attributes(endpoint, profile)), review_sample_started_at: started_at)
    end

    cursor = record.review_sample_cursor
    posts = endpoint.account_posts(record.review_profile.fetch('source_id'), cursor: cursor)
    raise Mastodon::ValidationError, 'Invalid review posts' unless posts.is_a?(Array)
    return unless record.reload.review_pending?

    posts.each { |entry| capture_post(record, endpoint, entry, conditions) }
    dates = posts.filter_map { |post| post_date(endpoint, post) }
    next_cursor = posts.last&.fetch('id', nil)
    if next_cursor.blank? || next_cursor == cursor || (dates.present? && dates.max < started_at - 7.days)
      finish(record, conditions)
    else
      record.update!(review_sample_cursor: next_cursor, review_sample_next_at: 1.minute.from_now)
    end
  end

  # Tag searches already contain candidate posts; keep that evidence without
  # requesting another remote timeline during discovery.
  def capture(record, endpoint, entry, conditions: record.tag_discovery_config.tag_conditions)
    return unless record.review_pending?

    author = endpoint.kind == 'mastodon' ? entry['account'] : entry['user']
    if author.is_a?(Hash)
      attrs = profile_attributes(endpoint, author)
      attrs = attrs.except('source_id', 'source_host') unless record.source_host == endpoint.host
      record.update!(review_profile: record.review_profile.merge(attrs.reject { |_, value| value.blank? }))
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

    source = record.tag_discovery_config.tag_discovery_sources.find_by(host: record.source_host)
    domain = record.acct.split('@', 2).last
    endpoint = if source
                 TagDiscoveryEndpoint.new(source.host, kind: source.kind)
               elsif record.review_profile['source_host'] == domain && %w(mastodon misskey).include?(record.review_profile['source_kind'])
                 TagDiscoveryEndpoint.new(domain, kind: record.review_profile['source_kind'])
               elsif domain.present?
                 yield 'detecting_api', "https://#{domain}", false if block_given?
                 TagDiscoveryEndpoint.new(domain).tap { |item| item.detect!(conditions[:any].first) }
               end
    return unless endpoint

    identifier = record.review_profile['source_id'] if record.review_profile['source_host'] == endpoint.host
    unless identifier.present?
      yield 'fetching_profile', "https://#{endpoint.host}", false if block_given?
      profile = endpoint.account_details(record.acct)
      return unless profile.is_a?(Hash) && profile['id'].present?

      record.update!(review_profile: record.review_profile.merge(profile_attributes(endpoint, profile)))
      identifier = profile['id']
    end
    yield 'fetching_posts', "https://#{endpoint.host}", false if block_given?
    posts = endpoint.account_posts(identifier, cursor: cursor)
    raise Mastodon::ValidationError, 'Invalid review posts' unless posts.is_a?(Array)

    posts.each { |entry| capture_post(record, endpoint, entry, conditions) }
    next_cursor = posts.last&.fetch('id', nil)
    count = samples.sum(Arel.sql('GREATEST(jsonb_array_length(images), CASE WHEN ourt_image_id IS NOT NULL THEN 1 ELSE 0 END)'))
    next_cursor if next_cursor != cursor && (manual || count < 5)
  end

  private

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
