# frozen_string_literal: true

class AddHiddenAtToPrivateBlueskyPosts < ActiveRecord::Migration[8.1]
  def change
    add_column :private_bluesky_posts, :hidden_at, :datetime
  end
end
