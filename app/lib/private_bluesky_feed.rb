# frozen_string_literal: true

module PrivateBlueskyFeed
  MAX_PAGE_SIZE = 80
  CDN_HOST = 'cdn.bsky.app'
  DID_PATTERN = /\Adid:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9._:%-]+)\z/
  AI_ILLUSTRATION_TAG = 'AIイラスト'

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

  def posts(account)
    PrivateBlueskyPost.where(private_bluesky_source_id: sources(account).select(:id), hidden_at: nil, ai_illustration_tagged: true)
  end

  def ai_illustration_tagged?(record)
    tags = Array(record['tags']) + Array(record['facets']).flat_map do |facet|
      Array(facet['features']).filter_map { |feature| feature['tag'] }
    end
    tags.any? { |tag| tag.is_a?(String) && tag.unicode_normalize(:nfkc).delete_prefix('#').casecmp?(AI_ILLUSTRATION_TAG) }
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
end
