# frozen_string_literal: true

class CreatePrivateBlueskyDiscovery < ActiveRecord::Migration[8.1]
  def change
    add_column :private_bluesky_sources, :import_since, :datetime

    create_table :private_bluesky_candidates do |t|
      t.references :account, null: false, foreign_key: { on_delete: :cascade }
      t.string :did, null: false
      t.string :handle, null: false, default: ''
      t.string :display_name, null: false, default: ''
      t.string :avatar_url
      t.text :description, null: false, default: ''
      t.string :state, null: false, default: 'pending'
      t.datetime :deferred_at
      t.datetime :last_post_at
      t.datetime :profile_checked_at
      t.timestamps
      t.index [:account_id, :did], unique: true
      t.index [:account_id, :state, :deferred_at], name: 'index_private_bluesky_candidates_on_account_state_deferred'
    end

    create_table :private_bluesky_candidate_posts do |t|
      t.references :private_bluesky_candidate, null: false, foreign_key: { on_delete: :cascade }, index: { name: 'index_private_bluesky_candidate_posts_on_candidate_id' }
      t.string :uri, null: false
      t.datetime :published_at, null: false
      t.jsonb :images, null: false, default: []
      t.timestamps
      t.index [:private_bluesky_candidate_id, :uri], unique: true, name: 'index_private_bluesky_candidate_posts_on_candidate_and_uri'
      t.index [:private_bluesky_candidate_id, :published_at], name: 'index_private_bluesky_candidate_posts_on_candidate_and_date'
    end

    create_table :private_bluesky_discovery_states do |t|
      t.references :account, null: false, foreign_key: { on_delete: :cascade }, index: { unique: true }
      t.datetime :backfill_started_at
      t.string :backfill_cursor
      t.boolean :backfill_complete, null: false, default: false
      t.datetime :recent_started_at
      t.string :recent_cursor
      t.datetime :last_recent_at
      t.datetime :last_profile_at
      t.datetime :last_pruned_at
      t.timestamps
    end

    reversible do |direction|
      direction.up do
        # Only populates the newly created table; existing sources are read-only.
        safety_assured do
          execute <<~SQL.squish
            INSERT INTO private_bluesky_candidates
              (account_id, did, handle, display_name, avatar_url, state, created_at, updated_at)
            SELECT account_id, did, handle, display_name, avatar_url,
              CASE WHEN active THEN 'followed' ELSE 'excluded' END, created_at, updated_at
            FROM private_bluesky_sources
          SQL
        end
      end
    end
  end
end
