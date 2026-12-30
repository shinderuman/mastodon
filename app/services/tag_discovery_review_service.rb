# frozen_string_literal: true

class TagDiscoveryReviewService < BaseService
  def approve(record)
    queued = record.with_lock do
      target = record.target_account
      existing = target && (record.follow_account.following?(target) || record.follow_account.requested?(target))
      record.update!(excluded: false, reviewed_at: Time.current, deferred_at: nil, review_tier: nil, retry_at: nil, state: existing ? 'followed' : 'pending')
      !existing
    end
    TagDiscoveryFollowWorker.perform_async(record.tag_discovery_config_id) if queued
  end

  def exclude(record, tier = 1)
    record.with_lock do
      remove_follow(record)
      record.update!(excluded: true, reviewed_at: nil, deferred_at: nil, review_tier: tier)
    end
  end

  def defer(record, tier = 3)
    record.with_lock do
      remove_follow(record)
      record.update!(excluded: false, reviewed_at: nil, deferred_at: Time.current, retry_at: nil, review_tier: tier, state: record.followed_at.present? ? 'followed' : 'pending')
    end
  end

  def restore(record)
    record.with_lock do
      raise Mastodon::ValidationError, 'Candidate is not excluded' unless record.excluded?

      if record.source_host.nil? && record.followed_at.nil?
        record.destroy!
      else
        record.update!(excluded: false, reviewed_at: nil, deferred_at: Time.current, retry_at: nil, review_tier: 3,
                       state: record.followed_at.present? ? 'followed' : 'pending')
      end
    end
  end

  private

  def remove_follow(record)
    target = record.target_account
    # An automatic or explicitly approved relationship may be reconsidered.
    return unless target && (record.followed_at.present? || record.reviewed_at.present?)

    UnfollowService.new.call(record.follow_account, target)
  end
end
