# frozen_string_literal: true

class PrivateBlueskyCandidate < ApplicationRecord
  MIN_REVIEW_IMAGES = 5
  STATES = %w(pending followed excluded).freeze
  REVIEW_VIEWS = %w(pending deferred followed excluded).freeze

  belongs_to :account
  has_many :private_bluesky_candidate_posts, dependent: :destroy

  scope :ready_for_review, lambda { |conditions|
    ready_ids = PrivateBlueskyCandidatePost.matching_tags(conditions).group(:private_bluesky_candidate_id)
                                           .having('SUM(jsonb_array_length(images)) >= ?', MIN_REVIEW_IMAGES)
                                           .select(:private_bluesky_candidate_id)
    where(id: ready_ids)
  }

  validates :did, presence: true, uniqueness: { scope: :account_id }
  validates :state, inclusion: { in: STATES }
  validates :review_tier, inclusion: { in: 1..3 }, allow_nil: true

  def self.for_source!(source)
    create_with(handle: source.handle, display_name: source.display_name, avatar_url: source.avatar_url,
                state: source.active? ? 'followed' : 'excluded', review_tier: source.active? ? nil : 1, discovery_tag: nil)
      .find_or_create_by!(account: source.account, did: source.did)
  end

  def approve!
    with_lock do
      source = PrivateBlueskySource.find_or_initialize_by(account: account, did: did)
      if source.new_record?
        source.import_since = 7.days.ago
        source.backfill_complete = true
      end
      source.update!(handle: handle, display_name: display_name, avatar_url: avatar_url, active: true, feed_retry_at: nil)
      update!(state: 'followed', deferred_at: nil, review_tier: nil)
    end
  end

  def exclude!(tier = 1)
    with_lock do
      PrivateBlueskySource.where(account: account, did: did).update_all(active: false, updated_at: Time.current) if state == 'followed'
      update!(state: 'excluded', deferred_at: nil, review_tier: tier)
    end
  end

  def defer!(tier = 3)
    with_lock do
      PrivateBlueskySource.where(account: account, did: did).update_all(active: false, updated_at: Time.current) if state == 'followed'
      update!(state: 'pending', deferred_at: Time.current, review_tier: tier)
    end
  end

  def restore!
    with_lock do
      raise Mastodon::ValidationError, 'Candidate is not excluded' unless state == 'excluded'

      update!(state: 'pending', deferred_at: Time.current, review_tier: 3)
    end
  end
end
