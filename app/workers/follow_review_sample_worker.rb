# frozen_string_literal: true

class FollowReviewSampleWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  def perform(kind, id, attempts = 0, cursor = nil, page = 1, manual = false)
    return unless FollowReviewSamples.status(kind, id) == 'pending'

    candidate = nil
    record = nil
    next_cursor = nil
    completed = false
    if kind == 'bluesky'
      with_redis_lock('private_bluesky:shared_sync', raise_on_failure: false) do
        next unless PrivateBlueskyApi.claim_feed_slot

        candidate = PrivateBlueskyCandidate.find_by(id: id)
        next_cursor = PrivateBlueskyDiscoveryService.new.supplement(candidate, cursor: cursor, manual: manual) if candidate && PrivateBlueskyFeed.enabled_for?(candidate.account)
        completed = true
      end
    elsif kind == 'fediverse'
      with_redis_lock('tag_discovery:review_sample', raise_on_failure: false) do
        record = TagDiscoveryAccount.find_by(id: id)
        next_cursor = TagDiscoveryReviewSampleService.new.supplement(record, cursor: cursor, manual: manual) if record&.tag_discovery_config&.reviewable?
        completed = true
      end
    end
    if completed && next_cursor.present? && page < 3
      FollowReviewSamples.wait(kind, id, 20)
      self.class.perform_in(20, kind, id, 0, next_cursor, page + 1, manual)
    elsif completed
      FollowReviewSamples.finish(kind, id)
    else
      retry_later(kind, id, attempts, 20, cursor, page, manual)
    end
  rescue TagDiscoveryRateLimit::CoolingDown => e
    retry_later(kind, id, attempts, [(e.retry_at - Time.current).ceil, 20].max, cursor, page, manual)
  rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, Mastodon::HostValidationError, ActiveRecord::QueryCanceled, JSON::ParserError, KeyError, *Mastodon::HTTP_CONNECTION_ERRORS => e
    if kind == 'bluesky'
      FeedApiErrorNotificationWorker.report('Bluesky 審査画像追加取得エラー', e, endpoint: PrivateBlueskySyncService::API, target: candidate&.handle.presence || candidate&.did || id)
    else
      host = record&.source_host.presence || record&.acct&.split('@', 2)&.last
      FeedApiErrorNotificationWorker.report('Follow Bot 審査画像追加取得エラー', e, endpoint: "https://#{host}", target: record&.acct || id)
    end
    FollowReviewSamples.finish(kind, id, 'failed')
  end

  private

  def retry_later(kind, id, attempts, delay, cursor, page, manual)
    if attempts >= 8
      FollowReviewSamples.finish(kind, id, 'failed')
    else
      FollowReviewSamples.wait(kind, id, delay)
      self.class.perform_in(delay, kind, id, attempts + 1, cursor, page, manual)
    end
  end
end
