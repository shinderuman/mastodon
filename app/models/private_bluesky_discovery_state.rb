# frozen_string_literal: true

class PrivateBlueskyDiscoveryState < ApplicationRecord
  belongs_to :account

  def recent_due?
    backfill_started_at.present? && (recent_started_at.present? || last_recent_at.nil? || last_recent_at <= 2.minutes.ago)
  end
end
