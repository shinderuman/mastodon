# frozen_string_literal: true

class Scheduler::PrivateBlueskyScheduler
  include Sidekiq::Worker

  sidekiq_options retry: 0, lock: :until_executed, lock_ttl: 5.minutes.to_i

  def perform
    owner = PrivateBlueskyFeed.owner
    return unless PrivateBlueskyFeed.sync_enabled?(owner)

    PrivateBlueskyFeed.sources(owner).pluck(:did).each { |did| PrivateBlueskySyncWorker.perform_async(did) }
  end
end
