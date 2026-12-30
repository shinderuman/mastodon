# frozen_string_literal: true

class AddAiIllustrationTagToPrivateBlueskyPosts < ActiveRecord::Migration[8.1]
  def up
    add_column :private_bluesky_posts, :ai_illustration_tagged, :boolean, default: false, null: false

    # Existing imports saved the post text but not the AT Protocol tag facets.
    # Recognize the exact visible hashtag while preserving saved posts and media.
    safety_assured do
      execute <<~SQL.squish
        UPDATE private_bluesky_posts SET ai_illustration_tagged = TRUE
        WHERE normalize(text, NFKC) ~* '(^|[^[:alnum:]_])#AIイラスト([^[:alnum:]_]|$)'
      SQL
    end
  end

  def down
    remove_column :private_bluesky_posts, :ai_illustration_tagged
  end
end
