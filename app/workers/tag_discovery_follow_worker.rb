# frozen_string_literal: true

class TagDiscoveryFollowWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable

  sidekiq_options queue: 'pull', retry: 0

  def perform(config_id)
    config = TagDiscoveryConfig.find_by(id: config_id)
    return unless config&.reviewable?

    with_redis_lock("tag_discovery_follow:#{config.follow_account_id}", raise_on_failure: false) do
      TagDiscoveryFollowService.new.call(config)
    end
  end
end
