# frozen_string_literal: true

class AddTagDiscoveryReview < ActiveRecord::Migration[8.1]
  def change
    add_column :tag_discovery_accounts, :reviewed_at, :datetime
    add_column :tag_discovery_accounts, :deferred_at, :datetime
    add_column :tag_discovery_accounts, :review_profile, :jsonb, null: false, default: {}
    add_column :tag_discovery_accounts, :review_sampled_at, :datetime
    add_column :tag_discovery_accounts, :review_sample_started_at, :datetime
    add_column :tag_discovery_accounts, :review_sample_cursor, :string
    add_column :tag_discovery_accounts, :review_sample_next_at, :datetime

    create_table :tag_discovery_review_posts do |t|
      t.references :tag_discovery_account, null: false, foreign_key: { on_delete: :cascade }, index: { name: 'index_tag_review_posts_on_account_id' }
      t.string :uri, null: false
      t.string :url, null: false
      t.datetime :published_at, null: false
      t.jsonb :images, null: false, default: []
      t.timestamps
      t.index [:tag_discovery_account_id, :uri], unique: true, name: 'index_tag_review_posts_on_account_and_uri'
      t.index [:tag_discovery_account_id, :published_at], name: 'index_tag_review_posts_on_account_and_date'
    end
  end
end
