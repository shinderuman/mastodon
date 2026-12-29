# frozen_string_literal: true

class MediaProxyController < ApplicationController
  include RoutingHelper
  include Authorization
  include Redisable
  include Lockable

  skip_before_action :require_functional!

  before_action :authenticate_user!, if: :limited_federation_mode?
  before_action :set_media_attachment

  rescue_from ActiveRecord::RecordInvalid, Mastodon::NotPermittedError, with: :not_found
  rescue_from Mastodon::UnexpectedResponseError, *Mastodon::HTTP_CONNECTION_ERRORS, with: :remote_media_failed

  def show
    if @media_attachment.needs_redownload?
      return not_found if reject_media?
      failure = MediaDownloadControl.failure(@media_attachment.id, remote_url: @media_attachment.remote_url)
      return unavailable_media(*failure) if failure
      return queue_media_download if @media_attachment.larger_media_format?

      with_redis_lock("media_download:#{params[:id]}") do
        @media_attachment.reload # A background worker may have downloaded the file.
        MediaConversion.without_conversion { redownload! } if @media_attachment.needs_redownload?
      end
      return unavailable_media(*MediaDownloadControl.failed(@media_attachment.id, remote_url: @media_attachment.remote_url)) if @media_attachment.needs_redownload?
    end

    if requires_file_streaming?
      send_file(media_attachment_file.path, type: media_attachment_file.instance_read(:content_type), disposition: 'inline')
    else
      redirect_to media_attachment_file_path, allow_other_host: true
    end
  rescue MediaConversion::Deferred, Mastodon::RaceConditionError
    queue_media_download
  end

  private

  def queue_media_download
    MediaDownloadControl.request(@media_attachment.id, remote_url: @media_attachment.remote_url)
    response.headers['X-Media-Download-Pending'] = 'true'
    unavailable_media(503, 5)
  end

  def remote_media_failed(error)
    unavailable_media(*MediaDownloadControl.failed(@media_attachment.id, error, remote_url: @media_attachment.remote_url))
  end

  def unavailable_media(status, retry_after)
    response.headers['Cache-Control'] = 'private, no-store'
    response.headers['Retry-After'] = retry_after.to_s
    status == 404 ? not_found : service_unavailable
  end

  def set_media_attachment
    @media_attachment = MediaAttachment.attached.find(params[:id])
    authorize @media_attachment, :download?
  end

  def redownload!
    @media_attachment.download_file!
    @media_attachment.download_thumbnail!
    @media_attachment.created_at = Time.now.utc
    @media_attachment.save!
    MediaDownloadControl.succeeded(@media_attachment.id, remote_url: @media_attachment.remote_url) unless @media_attachment.needs_redownload?
  end

  def attachment_style
    if @media_attachment.thumbnail.blank? && preview_requested?
      :small
    else
      :original
    end
  end

  def reject_media?
    @media_attachment.account.remote? && DomainBlock.reject_media?(@media_attachment.account.domain)
  end

  def media_attachment_file_path
    if @media_attachment.on_hold?
      expiring_asset_url(media_attachment_file, 10.minutes)
    else
      full_asset_url(media_attachment_file.url(attachment_style))
    end
  end

  def media_attachment_file
    if @media_attachment.thumbnail.present? && preview_requested?
      @media_attachment.thumbnail
    else
      @media_attachment.file
    end
  end

  def preview_requested?
    request.path.end_with?('/small')
  end

  def requires_file_streaming?
    Paperclip::Attachment.default_options[:storage] == :filesystem && @media_attachment.on_hold?
  end
end
