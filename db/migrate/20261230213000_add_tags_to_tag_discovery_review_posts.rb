# frozen_string_literal: true

class AddTagsToTagDiscoveryReviewPosts < ActiveRecord::Migration[8.1]
  def up
    add_column :tag_discovery_review_posts, :tags, :string, array: true, null: false, default: []

    # Existing samples have no verified tags. Restart pending reviews' sampling
    # without changing their decisions or follow relationships.
    safety_assured do
      execute <<~SQL.squish
        UPDATE tag_discovery_accounts
        SET review_sampled_at = NULL, review_sample_started_at = NULL,
            review_sample_cursor = NULL, review_sample_next_at = NULL
        WHERE reviewed_at IS NULL AND NOT excluded AND state IN ('pending', 'followed')
      SQL
    end
  end

  def down
    remove_column :tag_discovery_review_posts, :tags
  end
end
