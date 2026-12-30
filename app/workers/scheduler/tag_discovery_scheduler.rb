# frozen_string_literal: true

class Scheduler::TagDiscoveryScheduler
  include Sidekiq::Worker

  sidekiq_options retry: 0, lock: :until_executed, lock_ttl: 5.minutes.to_i

  def perform
    TagDiscoveryConfig.where(enabled: true).where('next_run_at IS NULL OR next_run_at <= ?', Time.current).pluck(:id).each do |id|
      TagDiscoveryWorker.perform_async(id)
    end
    TagDiscoveryAccount.approved_pending.distinct.pluck(:tag_discovery_config_id).each do |id|
      TagDiscoveryFollowWorker.perform_async(id)
    end
    TagDiscoveryReviewSampleWorker.perform_async if TagDiscoveryAccount.review_pending.where('review_sample_next_at IS NULL OR review_sample_next_at <= ?', Time.current).exists?
  end
end
