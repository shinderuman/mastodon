# frozen_string_literal: true

class TagDiscoveryReviewSampleWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0, lock: :until_executed

  def perform
    with_redis_lock('tag_discovery:review_sample', raise_on_failure: false) do
      record = TagDiscoveryAccount.review_pending.where('review_sample_next_at IS NULL OR review_sample_next_at <= ?', Time.current)
                                  .order(Arel.sql('review_sample_next_at ASC NULLS FIRST'), :id).first
      next unless record
      unless record.tag_discovery_config.reviewable?
        record.update!(review_sample_next_at: 1.day.from_now)
        next
      end

      TagDiscoveryReviewSampleService.new.call(record)
    rescue TagDiscoveryRateLimit::CoolingDown => e
      record&.update!(review_sample_next_at: e.retry_at)
    rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, Mastodon::HostValidationError, *Mastodon::HTTP_CONNECTION_ERRORS => e
      record&.update!(review_sample_next_at: 1.hour.from_now)
      Rails.logger.warn("Tag discovery review sample: #{e.class}")
      FeedApiErrorNotificationWorker.report("Follow Bot 審査画像取得エラー (#{record&.source_host})", e, endpoint: "https://#{record&.source_host}", target: record&.acct)
    end
  end
end
