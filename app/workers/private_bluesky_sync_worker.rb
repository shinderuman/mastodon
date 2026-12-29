# frozen_string_literal: true

class PrivateBlueskySyncWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  def perform(*legacy_arguments)
    return if legacy_arguments.present?

    owner = PrivateBlueskyFeed.owner
    return unless PrivateBlueskyFeed.sync_enabled?(owner)

    with_redis_lock('private_bluesky:shared_sync', raise_on_failure: false) do
      next unless PrivateBlueskyApi.claim_feed_slot

      sources = PrivateBlueskyFeed.sources(owner)
      backfill = with_redis { |redis| (redis.incr('private_bluesky:poll_sequence') % 4).zero? }
      source = sources.where(backfill_complete: false).order(Arel.sql('last_backfilled_at ASC NULLS FIRST'), :id).first if backfill
      backfill = source.present?
      source ||= sources.order(Arel.sql('last_polled_at ASC NULLS FIRST'), :id).first
      next unless source

      begin
        PrivateBlueskySyncService.new.call(source, backfill: backfill)
      rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, *Mastodon::HTTP_CONNECTION_ERRORS => e
        Rails.logger.warn("Private Bluesky sync #{source.id}: #{e.class}")
      ensure
        source.update!(backfill ? { last_backfilled_at: Time.current } : { last_polled_at: Time.current })
      end
    end
  end
end
