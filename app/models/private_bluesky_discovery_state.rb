# frozen_string_literal: true

class PrivateBlueskyDiscoveryState < ApplicationRecord
  belongs_to :account

  def configure_tag!(tag)
    return if discovery_tag.casecmp?(tag)

    update!(discovery_tag: tag, backfill_complete: false, backfill_started_at: nil, backfill_cursor: nil,
            recent_started_at: nil, recent_cursor: nil, last_recent_at: nil)
  end

  def recent_due?
    backfill_started_at.present? && (recent_started_at.present? || last_recent_at.nil? || last_recent_at <= 2.minutes.ago)
  end
end
