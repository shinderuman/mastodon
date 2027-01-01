# frozen_string_literal: true

class AddFeedRetryAtToPrivateBlueskySources < ActiveRecord::Migration[8.1]
  def change
    add_column :private_bluesky_sources, :feed_retry_at, :datetime
  end
end
