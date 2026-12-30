# frozen_string_literal: true

class PrivateBlueskyCacheWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 2

  def perform(id, force = false)
    medium = PrivateBlueskyMedium.find_by(id: id)
    return unless medium && PrivateBlueskyFeed.enabled_for?(medium.private_bluesky_post.private_bluesky_source.account)

    with_redis_lock("private_bluesky_media:#{id}", raise_on_failure: false) do
      medium.reload
      next if medium.cached? && !force
      next unless PrivateBlueskyFeed.image_url(medium.remote_url)

      medium.download_file!
      raise Mastodon::ValidationError, 'Bluesky image could not be cached' if medium.file.blank?

      medium.save!
    end
  rescue StandardError => e
    FeedApiErrorNotificationWorker.report("Bluesky 画像取得エラー (#{id})", e, endpoint: medium&.remote_url)
    raise
  end
end
