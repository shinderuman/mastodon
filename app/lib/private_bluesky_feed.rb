# frozen_string_literal: true

module PrivateBlueskyFeed
  MAX_PAGE_SIZE = 80
  CDN_HOST = 'cdn.bsky.app'
  DID_PATTERN = /\Adid:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9._:%-]+)\z/
  AI_ILLUSTRATION_TAG = 'AIイラスト'
  CONTENT_COLUMN_TAG = 'StabilityAI'
  LEGACY_TAG = AI_ILLUSTRATION_TAG.downcase.freeze

  module_function

  def owner
    username = ENV['PRIVATE_BLUESKY_OWNER'].presence
    Account.local.find_by(username: username) if username
  end

  def enabled_for?(account)
    account&.local? && ENV['PRIVATE_BLUESKY_OWNER'].present? && account.username == ENV['PRIVATE_BLUESKY_OWNER']
  end

  def sources(account)
    PrivateBlueskySource.where(account: account, active: true)
  end

  def source_list(account)
    sources(account).order(:id).map { |source| { id: source.id.to_s, did: source.did, handle: source.handle.presence || source.did } }
  end

  def sync_enabled?(account)
    enabled_for?(account) && Web::Setting.find_by(user: account.user)&.data&.fetch('privateBlueskyEnabled', true) != false
  end

  def discovery_enabled?(account)
    sync_enabled?(account) && Web::Setting.find_by(user: account.user)&.data&.fetch('privateBlueskyDiscoveryEnabled', false) == true
  end

  def discovery_tag(account)
    value = Web::Setting.find_by(user: account.user)&.data&.fetch('privateBlueskyDiscoveryTag', nil)
    return AI_ILLUSTRATION_TAG unless value.is_a?(String)

    value = value.unicode_normalize(:nfkc).strip.delete_prefix('#')
    TagDiscoveryConfig.normalize_tags([value]).present? ? value : AI_ILLUSTRATION_TAG
  end

  # The Bluesky feed is shown in the existing StabilityAI hashtag columns.
  # Collect posts that match any of those columns' complete tag conditions.
  def content_conditions(account)
    data = Web::Setting.find_by(user: account.user)&.data
    columns = Array(data&.fetch('columns', nil)).select do |column|
      column.is_a?(Hash) && column['id'] == 'HASHTAG' && !column.dig('params', 'local') &&
        column.dig('params', 'id').to_s.casecmp?(CONTENT_COLUMN_TAG)
    end
    columns.map { |column| TagDiscoveryConfig.column_tag_conditions(column) }.uniq.presence || [{ any: [LEGACY_TAG], all: [], none: [] }]
  end

  def matches_content?(tags, conditions)
    conditions.any? { |condition| TagDiscoveryConfig.matching_tags?(tags, condition) }
  end

  def matching_posts(scope, conditions, tag_expression)
    conditions.reduce(scope.none) do |result, condition|
      next result if condition[:any].empty?

      matching = scope.where("#{tag_expression} && ARRAY[?]::varchar[]", condition[:any])
      matching = matching.where("#{tag_expression} @> ARRAY[?]::varchar[]", condition[:all]) if condition[:all].present?
      matching = matching.where.not("#{tag_expression} && ARRAY[?]::varchar[]", condition[:none]) if condition[:none].present?
      result.or(matching)
    end
  end

  def posts(account)
    PrivateBlueskyPost.matching_tags(content_conditions(account)).where(private_bluesky_source_id: sources(account).select(:id), hidden_at: nil)
  end

  def record_tags(record)
    tags = Array(record['tags']) + Array(record['facets']).flat_map do |facet|
      Array(facet['features']).filter_map { |feature| feature['tag'] }
    end
    TagDiscoveryConfig.normalize_tags(tags.grep(String))
  end

  def saved_posts(account)
    PrivateBlueskyPost.where(private_bluesky_source_id: PrivateBlueskySource.where(account: account).select(:id)).favourited
  end

  def image_url(value)
    return unless value.is_a?(String)

    uri = Addressable::URI.parse(value)
    value if uri.scheme == 'https' && uri.host == CDN_HOST && uri.userinfo.nil? && (uri.port.nil? || uri.port == 443)
  rescue Addressable::URI::InvalidURIError
    nil
  end

  def image_views(embed)
    return [] unless embed.is_a?(Hash)

    embed = embed['media'] if embed['$type'] == 'app.bsky.embed.recordWithMedia#view'
    return [] unless embed.is_a?(Hash)

    images = case embed['$type']
             when 'app.bsky.embed.images#view'
               Array(embed['images']).take(4)
             when 'app.bsky.embed.gallery#view'
               Array(embed['items']).select { |item| item['$type'] == 'app.bsky.embed.gallery#viewImage' }.take(20)
             else
               []
             end
    images.filter_map do |image|
      full = image_url(image['fullsize'])
      thumb = image_url(image['thumb'] || image['thumbnail'])
      { url: full, preview: thumb, description: image['alt'].to_s } if full && thumb
    end
  end
end
