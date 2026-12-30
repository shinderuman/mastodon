# frozen_string_literal: true

class AddOurtImageIdToTagDiscoveryReviewPosts < ActiveRecord::Migration[8.1]
  def up
    add_column :tag_discovery_review_posts, :ourt_image_id, :string

    # Review account histories were previously sampled with attachment-only APIs.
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
    remove_column :tag_discovery_review_posts, :ourt_image_id
  end
end
