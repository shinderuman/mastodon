# frozen_string_literal: true

class TagDiscoveryAccount < ApplicationRecord
  belongs_to :tag_discovery_config
  belongs_to :owner, class_name: 'Account'
  belongs_to :follow_account, class_name: 'Account'
  belongs_to :target_account, class_name: 'Account', optional: true
  has_many :tag_discovery_review_posts, dependent: :destroy

  validates :acct, presence: true
  validates :review_tier, inclusion: { in: 1..3 }, allow_nil: true
  validates :state, inclusion: { in: %w(pending followed skipped failed) }

  scope :pending, -> { where(state: 'pending', excluded: false).where('retry_at IS NULL OR retry_at <= ?', Time.current) }
  scope :approved_pending, -> { pending.where.not(reviewed_at: nil) }
  scope :review_pending, -> { where(excluded: false, reviewed_at: nil, state: %w(pending followed)) }
  scope :review_approved, -> { where(excluded: false).where.not(reviewed_at: nil) }

  def review_pending?
    !excluded? && reviewed_at.nil? && %w(pending followed).include?(state)
  end
end
