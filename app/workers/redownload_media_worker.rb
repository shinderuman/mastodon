# frozen_string_literal: true

class RedownloadMediaWorker
  include Sidekiq::Worker
  include ExponentialBackoff
  include JsonLdHelper
  include Redisable
  include Lockable

  sidekiq_options queue: 'media', retry: 3

  def perform(id, force = true)
    with_redis_lock("media_download:#{id}", autorelease: 20.minutes) do
      media_attachment = MediaAttachment.find(id)
      next if media_attachment.remote_url.blank? || (!force && !media_attachment.needs_redownload?)
      next if media_attachment.account&.remote? && DomainBlock.reject_media?(media_attachment.account.domain)

      media_attachment.download_file!
      media_attachment.download_thumbnail!
      saved = media_attachment.save
      if !saved || media_attachment.needs_redownload?
        MediaDownloadControl.failed(id)
      else
        MediaDownloadControl.succeeded(id)
      end
    end
  rescue ActiveRecord::RecordNotFound
    # Do nothing
  rescue Mastodon::UnexpectedResponseError => e
    MediaDownloadControl.failed(id, e)
    raise(e) unless response_error_unsalvageable?(e.response)
  rescue *Mastodon::HTTP_CONNECTION_ERRORS => e
    MediaDownloadControl.failed(id, e)
    raise
  ensure
    MediaDownloadControl.clear_queue(id)
  end
end
