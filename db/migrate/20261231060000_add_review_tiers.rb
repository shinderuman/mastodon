# frozen_string_literal: true

class AddReviewTiers < ActiveRecord::Migration[8.1]
  def up
    add_column :private_bluesky_candidates, :review_tier, :integer
    add_column :tag_discovery_accounts, :review_tier, :integer
    safety_assured do
      execute "UPDATE private_bluesky_candidates SET review_tier = 1 WHERE state = 'excluded'"
      execute "UPDATE private_bluesky_candidates SET review_tier = 3 WHERE state = 'pending' AND deferred_at IS NOT NULL"
      execute 'UPDATE tag_discovery_accounts SET review_tier = 1 WHERE excluded'
      execute 'UPDATE tag_discovery_accounts SET review_tier = 3 WHERE NOT excluded AND deferred_at IS NOT NULL'
    end
  end

  def down
    remove_column :private_bluesky_candidates, :review_tier
    remove_column :tag_discovery_accounts, :review_tier
  end
end
