# frozen_string_literal: true

class AddPrivateBlueskyTagSettings < ActiveRecord::Migration[8.1]
  def change
    # NULL means the older import did not retain the complete tag list.
    add_column :private_bluesky_posts, :tags, :string, array: true
    add_column :private_bluesky_candidate_posts, :tags, :string, array: true
    add_column :private_bluesky_discovery_states, :discovery_tag, :string, default: 'AIイラスト', null: false
    add_column :private_bluesky_candidates, :discovery_tag, :string, default: 'AIイラスト'
  end
end
