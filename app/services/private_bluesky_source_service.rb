# frozen_string_literal: true

class PrivateBlueskySourceService < BaseService
  API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile'
  HANDLE_PATTERN = /\A[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\z/i

  def call(account, handle)
    handle = handle.to_s.strip.delete_prefix('@').downcase
    raise Mastodon::ValidationError, 'Invalid Bluesky handle' unless handle.length <= 253 && handle.match?(HANDLE_PATTERN)

    uri = Addressable::URI.parse(API)
    uri.query_values = { actor: handle }
    profile = Request.new(:get, uri.to_s).perform do |response|
      raise Mastodon::ValidationError, 'Bluesky account not found' if [400, 404].include?(response.code)
      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      JSON.parse(response.body.to_s)
    end
    did = profile['did'].to_s
    raise Mastodon::ValidationError, 'Invalid Bluesky DID' unless did.match?(PrivateBlueskyFeed::DID_PATTERN)

    source = PrivateBlueskySource.find_or_create_by!(account: account, did: did)
    source.update!(active: true, handle: profile['handle'], display_name: profile['displayName'].to_s, avatar_url: PrivateBlueskyFeed.image_url(profile['avatar']))
    PrivateBlueskySyncWorker.perform_async(did)
    source
  end
end
