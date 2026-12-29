# frozen_string_literal: true

class TagDiscoveryEndpoint
  HOST_PATTERN = /\A[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\z/i
  POST_LIMIT = 40

  attr_reader :host, :kind

  def self.normalize_host(input)
    value = input.to_s.strip
    uri = Addressable::URI.parse(value.include?('://') ? value : "https://#{value}")
    host = uri.normalized_host
    raise Mastodon::ValidationError, 'Invalid server domain' unless uri.scheme == 'https' && host && host.length <= 253 && host.match?(HOST_PATTERN) && uri.userinfo.nil? && [nil, 443].include?(uri.port) && ['', '/'].include?(uri.path.to_s) && uri.query.nil? && uri.fragment.nil?

    host.downcase
  rescue Addressable::URI::InvalidURIError
    raise Mastodon::ValidationError, 'Invalid server domain'
  end

  def self.normalize_acct(value)
    username, domain = value.to_s.strip.delete_prefix('@').split('@', 2)
    return unless username&.match?(Account::USERNAME_ONLY_RE) && domain.present?

    "#{username.downcase}@#{normalize_host(domain)}"
  rescue Mastodon::ValidationError
    nil
  end

  def initialize(host, kind: nil)
    @host = self.class.normalize_host(host)
    @kind = kind
  end

  def detect!(tag)
    @kind = if mastodon_instance?('/api/v2/instance') || mastodon_instance?('/api/v1/instance')
              'mastodon'
            elsif misskey_instance?
              'misskey'
            end
    raise Mastodon::ValidationError, 'Unsupported server API' unless kind

    posts(tag, limit: 1)
    kind
  rescue Mastodon::UnexpectedResponseError
    raise Mastodon::ValidationError, 'Public tag API is unavailable on this server'
  end

  def posts(tag, cursor: nil, only_media: false, limit: POST_LIMIT)
    value = if kind == 'mastodon'
              request(:get, "/api/v1/timelines/tag/#{Addressable::URI.encode_component(tag, Addressable::URI::CharacterClasses::UNRESERVED)}", query: { limit: limit, only_media: only_media, min_id: cursor }.compact)
            else
              criteria = tag.is_a?(Array) ? { query: tag } : { tag: tag }
              request(:post, '/api/notes/search-by-tag', json: criteria.merge(limit: limit, withFiles: only_media, renote: false, sinceId: cursor).compact)
            end
    raise Mastodon::ValidationError, 'Invalid tag API response' unless value.is_a?(Array) && value.all? { |entry| entry.is_a?(Hash) && entry['id'].is_a?(String) }

    value
  end

  def profile_text(entry)
    return entry.dig('account', 'note').to_s if kind == 'mastodon'
    return entry.dig('user', 'description').to_s if entry.dig('user', 'description').present?

    profile = request(:post, '/api/users/show', json: { userId: entry.dig('user', 'id') })
    profile['description'].to_s if profile.is_a?(Hash)
  end

  private

  def mastodon_instance?(path)
    data = request(:get, path, optional: true)
    data.is_a?(Hash) && data['version'].is_a?(String) && (data['domain'].present? || data['uri'].present?)
  end

  def misskey_instance?
    data = request(:post, '/api/meta', json: { detail: false }, optional: true)
    data.is_a?(Hash) && data['version'].is_a?(String) && data['name'].present?
  end

  def request(verb, path, query: nil, json: nil, optional: false)
    uri = Addressable::URI.parse("https://#{host}#{path}")
    uri.query_values = query if query.present?
    options = json ? { json: json } : {}
    Request.new(verb, uri.to_s, **options).perform do |response|
      return nil if optional && [400, 404, 405].include?(response.code)
      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      JSON.parse(response.body.to_s)
    end
  rescue JSON::ParserError
    return nil if optional

    raise Mastodon::ValidationError, 'Invalid server response'
  end
end
