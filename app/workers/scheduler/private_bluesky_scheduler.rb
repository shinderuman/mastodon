# frozen_string_literal: true

class Scheduler::PrivateBlueskyScheduler
  include Sidekiq::Worker

  sidekiq_options retry: 0, lock: :until_executed, lock_ttl: 5.minutes.to_i

  def perform
    owner = PrivateBlueskyFeed.owner
    return unless PrivateBlueskyFeed.enabled_for?(owner)
    return unless PrivateBlueskyFeed.sync_enabled?(owner) || FollowReviewSamples.bluesky_waiting?

    PrivateBlueskySyncWorker.perform_async
  end
end
