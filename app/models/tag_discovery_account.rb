# frozen_string_literal: true

class TagDiscoveryAccount < ApplicationRecord
  belongs_to :tag_discovery_config
  belongs_to :owner, class_name: 'Account'
  belongs_to :follow_account, class_name: 'Account'
  belongs_to :target_account, class_name: 'Account', optional: true

  validates :acct, presence: true
  validates :state, inclusion: { in: %w(pending followed skipped failed) }

  scope :pending, -> { where(state: 'pending', excluded: false).where('retry_at IS NULL OR retry_at <= ?', Time.current) }
end
