# frozen_string_literal: true

module FollowReviewTier
  module_function

  def parse(value, default: nil)
    return default if value.blank? && default

    tier = Integer(value, exception: false)
    raise Mastodon::ValidationError, 'Invalid review tier' unless [1, 2, 3].include?(tier)

    tier
  end

  def filter(scope, tier, state)
    scope.where(review_tier: tier == default_for(state) ? [nil, tier] : tier)
  end

  def counts(scope, state)
    groups = scope.group(:review_tier).count
    (1..3).index_with { |tier| groups.fetch(tier, 0) + (tier == default_for(state) ? groups.fetch(nil, 0) : 0) }
  end

  def default_for(state)
    state == 'deferred' ? 3 : 1
  end
end
