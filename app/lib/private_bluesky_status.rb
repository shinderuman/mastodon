# frozen_string_literal: true

class PrivateBlueskyStatus
  include RoutingHelper

  def initialize(post)
    @post = post
    @source = post.private_bluesky_source
  end

  def as_json
    {
      id: @post.virtual_id,
      uri: @post.uri,
      url: @post.source_url,
      created_at: @post.published_at.iso8601(6),
      edited_at: nil,
      in_reply_to_id: nil,
      in_reply_to_account_id: nil,
      sensitive: @post.sensitive,
      spoiler_text: @post.sensitive? ? 'Sensitive content' : '',
      visibility: 'direct',
      language: nil,
      content: simple_format(@post.text),
      private_bluesky_text: @post.text,
      private_bluesky_did: @source.did,
      private_bluesky_received_at: @post.created_at.iso8601(6),
      private_bluesky_tags: @post.known_tags,
      private_bluesky_hidden: @post.hidden_at.present?,
      replies_count: 0,
      reblogs_count: 0,
      favourites_count: 0,
      quotes_count: 0,
      favourited: @post.favourited_at.present?,
      reblogged: false,
      bookmarked: false,
      muted: false,
      pinned: false,
      account: account_json,
      media_attachments: media_attachments,
      mentions: [],
      tags: [],
      emojis: [],
      filtered: [],
      tagged_collections: [],
      reblog: nil,
      card: nil,
      poll: nil,
      quote: nil,
    }
  end

  def media_attachments
    @post.private_bluesky_media.map { |media| attachment_json(media) }
  end

  private

  def simple_format(text)
    "<p>#{ERB::Util.html_escape(text).to_s.gsub(/\r?\n/, '<br>')}</p>"
  end

  def account_json
    {
      id: "private-bluesky-source-#{@source.id}",
      username: @source.handle,
      acct: @source.handle,
      display_name: @source.display_name,
      url: "https://bsky.app/profile/#{@source.did}",
      avatar: @source.avatar_url.to_s,
      avatar_static: @source.avatar_url.to_s,
      header: '',
      header_static: '',
      note: '',
      created_at: @source.created_at.iso8601,
      locked: false,
      bot: false,
      group: false,
      discoverable: false,
      indexable: false,
      followers_count: 0,
      following_count: 0,
      statuses_count: 0,
      fields: [],
      emojis: [],
      roles: [],
    }
  end

  def attachment_json(media)
    dimensions = if media.width.to_i.positive? && media.height.to_i.positive?
                   { width: media.width, height: media.height, aspect: media.width.to_f / media.height }
                 else
                   {}
                 end
    {
      id: "private-bluesky-media-#{media.id}",
      type: 'image',
      url: media.cached? ? full_asset_url(media.file.url(:original)) : media.remote_url,
      preview_url: media.cached? ? full_asset_url(media.file.url(:small)) : media.preview_url,
      remote_url: media.remote_url,
      description: media.description,
      blurhash: nil,
      meta: { original: dimensions, small: dimensions },
    }
  end
end
