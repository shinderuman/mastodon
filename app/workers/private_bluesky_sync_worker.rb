# frozen_string_literal: true

class PrivateBlueskySyncWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 3

  def perform(did, backfill = false)
    owner = PrivateBlueskyFeed.owner
    return unless PrivateBlueskyFeed.sync_enabled?(owner)

    continue_backfill = false
    with_redis_lock("private_bluesky_sync:#{owner.id}:#{did}", raise_on_failure: false) do
      source = PrivateBlueskyFeed.sources(owner).find_by(did: did)
      next unless source
      PrivateBlueskySyncService.new.call(source, backfill: backfill)
      continue_backfill = !source.backfill_complete? && source.backfill_cursor.present?
    end
    self.class.perform_async(did, true) if continue_backfill
  end
end
