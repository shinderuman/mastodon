# frozen_string_literal: true

class PrivateBlueskySyncWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  DISCOVERY_RETRY_KEY = 'private_bluesky:discovery_retry'

  def perform(*legacy_arguments)
    return if legacy_arguments.present?

    owner = PrivateBlueskyFeed.owner
    return unless PrivateBlueskyFeed.enabled_for?(owner)

    sync_enabled = PrivateBlueskyFeed.sync_enabled?(owner)
    return unless sync_enabled || FollowReviewSamples.bluesky_waiting?

    with_redis_lock('private_bluesky:shared_sync', raise_on_failure: false) do
      next unless PrivateBlueskyApi.claim_feed_slot

      discovery_enabled = sync_enabled && PrivateBlueskyFeed.discovery_enabled?(owner)
      sample = FollowReviewSamples.take_bluesky
      if !sample && discovery_enabled && FollowReviewSamples.bluesky_review_slot_available?
        PrivateBlueskyReviewPrefetchService.new.enqueue(owner)
        sample = FollowReviewSamples.take_bluesky
      end
      if sample
        FollowReviewSampleWorker.new.perform_bluesky(*sample)
        next
      end
      next unless sync_enabled

      if discovery_enabled
        begin
          next if discover(owner)
        rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, JSON::ParserError, KeyError, *Mastodon::HTTP_CONNECTION_ERRORS => e
          with_redis { |redis| redis.set(DISCOVERY_RETRY_KEY, '1', ex: 60) }
          Rails.logger.warn("Private Bluesky discovery: #{e.class}")
          FeedApiErrorNotificationWorker.report('Bluesky 候補収集・プロフィール取得エラー', e, endpoint: 'https://public.api.bsky.app')
          next
        end
      end

      sources = PrivateBlueskyFeed.sources(owner)
      sources = sources.where(feed_retry_at: nil).or(sources.where(feed_retry_at: ..Time.current))
      backfill = with_redis { |redis| (redis.incr('private_bluesky:poll_sequence') % 4).zero? }
      source = sources.where(backfill_complete: false).order(Arel.sql('last_backfilled_at ASC NULLS FIRST'), :id).first if backfill
      backfill = source.present?
      source ||= sources.order(Arel.sql('last_polled_at ASC NULLS FIRST'), :id).first
      next unless source

      begin
        PrivateBlueskySyncService.new.call(source, backfill: backfill)
        source.update!(feed_retry_at: nil) if source.feed_retry_at.present?
      rescue PrivateBlueskySyncService::ProfileUnavailable => e
        source.update!(feed_retry_at: 1.day.from_now)
        FeedApiErrorNotificationWorker.report('Bluesky アカウント取得不可（24時間後に再確認）', e, endpoint: PrivateBlueskySyncService::API, target: source.handle)
      rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, JSON::ParserError, KeyError, *Mastodon::HTTP_CONNECTION_ERRORS => e
        Rails.logger.warn("Private Bluesky sync #{source.id}: #{e.class}")
        FeedApiErrorNotificationWorker.report("Bluesky 投稿取得エラー (#{source.handle})", e, endpoint: PrivateBlueskySyncService::API)
      ensure
        source.update!(backfill ? { last_backfilled_at: Time.current } : { last_polled_at: Time.current })
      end
    end
  end

  private

  def discover(owner)
    return false if with_redis { |redis| redis.exists?(DISCOVERY_RETRY_KEY) }

    state = PrivateBlueskyDiscoveryState.find_or_create_by!(account: owner)
    state.configure_tag!(PrivateBlueskyFeed.discovery_tag(owner))
    sequence = with_redis { |redis| redis.incr('private_bluesky:discovery_sequence') }
    service = PrivateBlueskyDiscoveryService.new

    if state.recent_due? && (state.recent_started_at.nil? || sequence.odd?)
      service.call(state, recent: true)
    elsif state.backfill_started_at.nil? || (!state.backfill_complete? && (sequence % 3).zero?)
      service.call(state)
    elsif state.last_profile_at.nil? || state.last_profile_at <= 2.minutes.ago
      fetched = service.fetch_profiles(owner)
      state.update!(last_profile_at: Time.current)
      return fetched
    else
      return false
    end
    true
  end
end
