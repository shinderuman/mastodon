# frozen_string_literal: true

class AddPrivateBlueskyPollState < ActiveRecord::Migration[8.1]
  def change
    add_column :private_bluesky_sources, :recent_cursor, :string
    add_column :private_bluesky_sources, :last_polled_at, :datetime
    add_column :private_bluesky_sources, :last_backfilled_at, :datetime
  end
end
