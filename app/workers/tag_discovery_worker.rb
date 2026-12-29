# frozen_string_literal: true

class TagDiscoveryWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  def perform(config_id)
    with_redis_lock("tag_discovery:#{config_id}", raise_on_failure: false) do
      config = TagDiscoveryConfig.find_by(id: config_id)
      next unless config&.enabled? && (config.next_run_at.nil? || config.next_run_at <= Time.current)

      config.update!(next_run_at: config.interval_minutes.minutes.from_now)
      next unless config.runnable?
      TagDiscoveryScanService.new.call(config)
      config.reload
      # Serialize follow operations even when several tag columns use the same account.
      with_redis_lock("tag_discovery_follow:#{config.follow_account_id}", raise_on_failure: false) do
        TagDiscoveryFollowService.new.call(config)
      end
    end
  end
end
