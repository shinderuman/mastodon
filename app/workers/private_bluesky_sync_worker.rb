# frozen_string_literal: true

class PrivateBlueskySyncWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 3

  def perform(did, backfill = false)
    owner = PrivateBlueskyFeed.owner
    return unless owner && PrivateBlueskyFeed.dids.include?(did)

    continue_backfill = false
    with_redis_lock("private_bluesky_sync:#{owner.id}:#{did}", raise_on_failure: false) do
      source = PrivateBlueskySource.find_or_create_by!(account: owner, did: did)
      PrivateBlueskySyncService.new.call(source, backfill: backfill)
      continue_backfill = !source.backfill_complete? && source.backfill_cursor.present?
    end
    self.class.perform_async(did, true) if continue_backfill
  end
end
