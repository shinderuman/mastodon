# frozen_string_literal: true

class Scheduler::PrivateBlueskyScheduler
  include Sidekiq::Worker

  sidekiq_options retry: 0, lock: :until_executed, lock_ttl: 5.minutes.to_i

  def perform
    return unless PrivateBlueskyFeed.owner

    PrivateBlueskyFeed.dids.each { |did| PrivateBlueskySyncWorker.perform_async(did) }
  end
end
