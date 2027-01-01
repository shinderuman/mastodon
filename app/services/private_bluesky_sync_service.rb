# frozen_string_literal: true

class PrivateBlueskySyncService < BaseService
  class ProfileUnavailable < Mastodon::ValidationError; end

  API = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed'
  OMIT_LABELS = %w(!hide !no-unauthenticated).freeze
  SENSITIVE_LABELS = %w(porn sexual nudity graphic-media).freeze

  def call(source, backfill: false)
    @source = source
    @conditions = PrivateBlueskyFeed.content_conditions(source.account)
    @cache_media_ids = []
    return if backfill && source.backfill_complete?

    cursor = backfill ? source.backfill_cursor : source.recent_cursor
    previously_known = source.private_bluesky_posts.exists?
    initial = !previously_known && !source.backfill_complete? && source.backfill_cursor.blank? && source.recent_cursor.blank?
    page = fetch(cursor)
    entries = page.fetch('feed')
    known = previously_known && source.private_bluesky_posts.where(uri: entries.filter_map { |entry| entry.dig('post', 'uri') }).exists?
    next_cursor = page['cursor'].presence
    next_cursor = nil if next_cursor == cursor
    if source.import_since.present?
      dates = entries.filter_map do |entry|
        Time.iso8601(entry.dig('post', 'record', 'createdAt').to_s)
      rescue ArgumentError
        nil
      end
      next_cursor = nil if dates.present? && dates.max < source.import_since
    end
    source.transaction do
      entries.each { |entry| import(entry) }
      if backfill || initial
        source.update!(backfill_cursor: next_cursor, backfill_complete: next_cursor.nil?)
      else
        source.update!(recent_cursor: known ? nil : next_cursor)
      end
    end
    @cache_media_ids.each { |id| PrivateBlueskyCacheWorker.perform_async(id) }
  end

  private

  def fetch(cursor)
    uri = Addressable::URI.parse(API)
    uri.query_values = { actor: @source.did, limit: 100, filter: 'posts_no_replies', cursor: cursor }.compact
    PrivateBlueskyApi.get(uri) do |response|
      raise ProfileUnavailable, 'HTTP 400 Bad Request: Profile not found' if PrivateBlueskyApi.profile_unavailable?(response)
      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      JSON.parse(response.body.to_s)
    end
  end

  def import(entry)
    post = entry['post']
    return unless post && post.dig('author', 'did') == @source.did && !entry.dig('reason', '$type').to_s.end_with?('#reasonRepost')

    record = post['record']
    return unless record.is_a?(Hash) && record['$type'] == 'app.bsky.feed.post'
    match = post['uri'].to_s.match(%r{\Aat://#{Regexp.escape(@source.did)}/app\.bsky\.feed\.post/([A-Za-z0-9._~:-]+)\z})
    return unless match

    tags = PrivateBlueskyFeed.record_tags(record)
    ai_illustration_tagged = tags.include?(PrivateBlueskyFeed::LEGACY_TAG)
    unless PrivateBlueskyFeed.matches_content?(tags, @conditions)
      existing = @source.private_bluesky_posts.find_by(uri: post['uri'])
      existing&.update!(tags: tags, ai_illustration_tagged: ai_illustration_tagged)
      return
    end

    labels = (Array(post['labels']) + Array(post.dig('author', 'labels'))).reject { |label| label['neg'] }.pluck('val')
    return if (labels & OMIT_LABELS).present?

    author = post['author']
    @source.update!(handle: author['handle'].to_s, display_name: author['displayName'].to_s, avatar_url: PrivateBlueskyFeed.image_url(author['avatar']))
    published_at = Time.iso8601(record['createdAt'])
    return if @source.import_since.present? && published_at < @source.import_since

    entry_record = @source.private_bluesky_posts.find_or_initialize_by(uri: post['uri'])
    images = images_for(post['embed'])
    media_changed = entry_record.new_record? || entry_record.cid != post['cid'] || images.filter_map { |image| PrivateBlueskyFeed.image_url(image['fullsize']) } != entry_record.private_bluesky_media.pluck(:remote_url)
    entry_record.assign_attributes(
      cid: post['cid'],
      source_url: "https://bsky.app/profile/#{@source.did}/post/#{match[1]}",
      text: record['text'].to_s,
      published_at: published_at,
      tags: tags,
      ai_illustration_tagged: ai_illustration_tagged,
      sensitive: (labels & SENSITIVE_LABELS).present?
    )
    entry_record.save!
    sync_media(entry_record, images) if media_changed
  rescue ArgumentError, TypeError => e
    Rails.logger.warn("Private Bluesky invalid post for #{@source.did}: #{e.class}")
    FeedApiErrorNotificationWorker.report("Bluesky 投稿データ取得エラー (#{@source.handle})", e, endpoint: API)
  end

  def images_for(embed)
    return [] unless embed.is_a?(Hash)

    embed = embed['media'] if embed['$type'] == 'app.bsky.embed.recordWithMedia#view'
    return [] unless embed.is_a?(Hash)

    case embed['$type']
    when 'app.bsky.embed.images#view'
      Array(embed['images']).take(4)
    when 'app.bsky.embed.gallery#view'
      Array(embed['items']).select { |item| item['$type'] == 'app.bsky.embed.gallery#viewImage' }.take(20)
    else
      []
    end
  end

  def sync_media(post, images)
    urls = []
    images.each_with_index do |image, index|
      full = PrivateBlueskyFeed.image_url(image['fullsize'])
      thumb = PrivateBlueskyFeed.image_url(image['thumb'] || image['thumbnail'])
      next unless full && thumb

      urls << full
      medium = post.private_bluesky_media.find_or_initialize_by(remote_url: full)
      medium.update!(
        preview_url: thumb,
        description: image['alt'].to_s,
        position: index,
        width: image.dig('aspectRatio', 'width'),
        height: image.dig('aspectRatio', 'height')
      )
      @cache_media_ids << medium.id if post.favourited_at.present? && !medium.cached?
    end
    post.private_bluesky_media.where.not(remote_url: urls).destroy_all
  end
end
