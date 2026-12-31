# frozen_string_literal: true

class FollowReviewSampleWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  # Old scheduled Bluesky jobs are transferred to the shared feed queue after
  # upgrading. New Bluesky requests enter that queue directly.
  def perform(kind, id, attempts = 0, cursor = nil, page = 1, manual = false, request_id = nil)
    return unless FollowReviewSamples.active?(kind, id, request_id)

    if kind == 'bluesky'
      FollowReviewSamples.enqueue_bluesky(id, request_id, cursor, page, manual, attempts: attempts)
      return
    end

    completed = false
    record = nil
    next_cursor = nil
    current_endpoint = nil
    with_redis_lock('tag_discovery:review_sample', raise_on_failure: false) do
      record = TagDiscoveryAccount.find(id)
      raise Mastodon::ValidationError, 'Review sampling is disabled' unless record.tag_discovery_config.reviewable?

      next_cursor = TagDiscoveryReviewSampleService.new.supplement(record, cursor: cursor, manual: manual) do |phase, endpoint, changed|
        current_endpoint = endpoint
        FollowReviewSamples.update(kind, id, request_id, phase: phase, endpoint: endpoint, page: page, attempts: attempts, next_at: nil, error: nil, revision: changed)
      end
      completed = true
    end
    if completed
      advance(kind, id, request_id, next_cursor, page, manual)
    else
      retry_later(kind, id, request_id, attempts, 20, cursor, page, manual, 'waiting_lock')
    end
  rescue TagDiscoveryRateLimit::CoolingDown => e
    retry_later(kind, id, request_id, attempts, [(e.retry_at - Time.current).ceil, 1].max, cursor, page, manual, 'waiting_cooldown')
  rescue StandardError => e
    host = current_endpoint&.delete_prefix('https://') || record&.source_host.presence || record&.acct&.split('@', 2)&.last
    endpoint = "https://#{host}" if host.present?
    report_error(kind, id, request_id, e, endpoint: endpoint, target: record&.acct || id)
    delay = TagDiscoveryRateLimit.cooldown_seconds(host) if e.is_a?(Mastodon::UnexpectedResponseError) && e.response&.code == 429 && host.present?
    if delay.to_i.positive?
      retry_later(kind, id, request_id, attempts, delay, cursor, page, manual, 'waiting_cooldown')
    else
      fail_request(kind, id, request_id, e, endpoint: endpoint)
    end
  end

  # Called exclusively by PrivateBlueskySyncWorker while holding the shared
  # lock and the normal feed API slot.
  def perform_bluesky(id, request_id, cursor, page, manual, attempts = 0)
    kind = 'bluesky'
    return unless FollowReviewSamples.active?(kind, id, request_id)

    candidate = PrivateBlueskyCandidate.find(id)
    raise Mastodon::ValidationError, 'Review sampling is disabled' unless PrivateBlueskyFeed.enabled_for?(candidate.account)

    FollowReviewSamples.update(kind, id, request_id, phase: 'fetching_posts', endpoint: PrivateBlueskySyncService::API, page: page, attempts: attempts, next_at: nil, error: nil)
    next_cursor = PrivateBlueskyDiscoveryService.new.supplement(candidate, cursor: cursor, manual: manual)
    completed = advance(kind, id, request_id, next_cursor, page, manual)
    PrivateBlueskyReviewPrefetchService.record_sampled(candidate) if completed
  rescue StandardError => e
    report_error(kind, id, request_id, e, endpoint: PrivateBlueskySyncService::API, target: candidate&.handle.presence || candidate&.did || id)
    delay = PrivateBlueskyApi.cooldown_seconds
    if delay.positive? && ((e.is_a?(Mastodon::UnexpectedResponseError) && e.response&.code == 429) || e.is_a?(Mastodon::ValidationError))
      retry_later(kind, id, request_id, attempts, delay, cursor, page, manual, 'waiting_cooldown')
    else
      fail_request(kind, id, request_id, e, endpoint: PrivateBlueskySyncService::API)
    end
  end

  private

  def advance(kind, id, request_id, next_cursor, page, manual)
    if next_cursor.present? && page < FollowReviewSamples::PAGE_LIMIT
      FollowReviewSamples.update(kind, id, request_id, revision: true)
      schedule_next(kind, id, request_id, 0, 20, next_cursor, page + 1, manual, 'waiting_page')
      false
    else
      FollowReviewSamples.finish(kind, id, request_id: request_id)
    end
  end

  def retry_later(kind, id, request_id, attempts, delay, cursor, page, manual, phase)
    if attempts >= FollowReviewSamples::RETRY_LIMIT
      FollowReviewSamples.finish(kind, id, 'failed', request_id: request_id, reason: phase == 'waiting_cooldown' ? 'rate_limit' : 'retry_limit')
    else
      schedule_next(kind, id, request_id, attempts + 1, delay, cursor, page, manual, phase)
    end
  end

  def schedule_next(kind, id, request_id, attempts, delay, cursor, page, manual, phase)
    return unless FollowReviewSamples.active?(kind, id, request_id)

    if kind == 'bluesky'
      FollowReviewSamples.enqueue_bluesky(id, request_id, cursor, page, manual, delay: delay, attempts: attempts, phase: phase)
    else
      FollowReviewSamples.wait(kind, id, request_id, phase: phase, seconds: delay, page: page, attempts: attempts)
      self.class.perform_in(delay, kind, id, attempts, cursor, page, manual, request_id)
    end
  end

  def report_error(kind, id, request_id, error, endpoint:, target:)
    name = kind == 'bluesky' ? 'Bluesky' : 'Follow Bot'
    FeedApiErrorNotificationWorker.report("#{name} 審査画像追加取得エラー", error, endpoint: endpoint, target: target)
    FollowReviewSamples.update(kind, id, request_id, error: FeedApiErrorNotificationWorker.notification_detail(error, endpoint: endpoint))
  end

  def fail_request(kind, id, request_id, error, endpoint:)
    FollowReviewSamples.finish(kind, id, 'failed', request_id: request_id, error: FeedApiErrorNotificationWorker.notification_detail(error, endpoint: endpoint))
  end
end
