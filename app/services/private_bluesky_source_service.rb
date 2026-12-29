# frozen_string_literal: true

class PrivateBlueskySourceService < BaseService
  API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile'
  HANDLE_PATTERN = /\A[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\z/i

  def call(account, handle)
    handle = normalize_handle(handle)

    uri = Addressable::URI.parse(API)
    uri.query_values = { actor: handle }
    profile = PrivateBlueskyApi.get(uri) do |response|
      raise Mastodon::ValidationError, 'Bluesky account not found' if [400, 404].include?(response.code)
      raise Mastodon::ValidationError, 'Bluesky API is temporarily rate limited' if response.code == 429
      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      JSON.parse(response.body.to_s)
    end
    did = profile['did'].to_s
    raise Mastodon::ValidationError, 'Invalid Bluesky DID' unless did.match?(PrivateBlueskyFeed::DID_PATTERN)

    source = PrivateBlueskySource.find_or_create_by!(account: account, did: did)
    source.update!(active: true, handle: profile['handle'], display_name: profile['displayName'].to_s, avatar_url: PrivateBlueskyFeed.image_url(profile['avatar']))
    source
  end

  private

  def normalize_handle(value)
    handle = value.to_s.strip.delete_prefix('@')
    if handle.start_with?('https://')
      uri = Addressable::URI.parse(handle)
      raise Mastodon::ValidationError, 'Invalid Bluesky profile URL' unless uri.host == 'bsky.app' && uri.userinfo.nil? && uri.query.nil? && uri.fragment.nil? && (uri.port.nil? || uri.port == 443)

      handle = uri.path[%r{\A/profile/([^/]+)/?\z}, 1].to_s
    end
    return handle if handle.match?(PrivateBlueskyFeed::DID_PATTERN)

    handle = handle.downcase
    raise Mastodon::ValidationError, 'Invalid Bluesky handle' unless handle.length <= 253 && handle.match?(HANDLE_PATTERN)

    handle
  rescue Addressable::URI::InvalidURIError
    raise Mastodon::ValidationError, 'Invalid Bluesky profile URL'
  end
end
