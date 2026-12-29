# frozen_string_literal: true

class REST::MediaAttachmentSerializer < ActiveModel::Serializer
  include RoutingHelper

  # Please update `app/javascript/mastodon/api_types/media_attachments.ts` when making changes to the attributes

  attributes :id, :type, :url, :preview_url,
             :remote_url, :preview_remote_url, :text_url, :meta,
             :description, :blurhash

  def id
    object.id.to_s
  end

  def type
    # Cached files remain usable even if the original host is offline. For
    # missing files on a known unresolved host, use the existing unavailable
    # preview instead of sending the browser to a proxy that cannot fetch it.
    return 'unknown' if object.needs_redownload? && MediaDownloadControl.host_unavailable?(object.remote_url)

    object.type
  end

  def url
    if object.not_processed?
      nil
    elsif object.needs_redownload? || object.on_hold?
      media_proxy_url(object.id, :original)
    else
      full_asset_url(object.file.url(:original))
    end
  end

  def remote_url
    object.remote_url.presence
  end

  def preview_url
    if object.needs_redownload? || object.on_hold?
      media_proxy_url(object.id, :small)
    elsif object.thumbnail.present?
      full_asset_url(object.thumbnail.url(:original))
    elsif object.file.styles.key?(:small)
      full_asset_url(object.file.url(:small))
    end
  end

  def preview_remote_url
    object.thumbnail_remote_url.presence
  end

  def text_url
    object.local? && object.shortcode.present? ? medium_url(object) : nil
  end

  def meta
    object.file.meta
  end
end
