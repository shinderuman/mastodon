# frozen_string_literal: true

class CreatePrivateBlueskyFeed < ActiveRecord::Migration[8.1]
  def change
    create_table :private_bluesky_sources do |t|
      t.references :account, null: false, foreign_key: { on_delete: :cascade }
      t.string :did, null: false
      t.string :handle, null: false, default: ''
      t.string :display_name, null: false, default: ''
      t.string :avatar_url
      t.string :backfill_cursor
      t.boolean :backfill_complete, null: false, default: false
      t.timestamps
      t.index [:account_id, :did], unique: true
    end

    create_table :private_bluesky_posts do |t|
      t.references :private_bluesky_source, null: false, foreign_key: { on_delete: :cascade }
      t.string :uri, null: false
      t.string :cid, null: false
      t.string :source_url, null: false
      t.text :text, null: false, default: ''
      t.datetime :published_at, null: false
      t.datetime :favourited_at
      t.boolean :sensitive, null: false, default: false
      t.timestamps
      t.index [:private_bluesky_source_id, :uri], unique: true, name: 'index_private_bluesky_posts_on_source_and_uri'
      t.index [:private_bluesky_source_id, :published_at, :id], name: 'index_private_bluesky_posts_on_source_and_published_at'
      t.index :favourited_at
    end

    create_table :private_bluesky_media do |t|
      t.references :private_bluesky_post, null: false, foreign_key: { on_delete: :cascade }
      t.string :remote_url, null: false
      t.string :preview_url, null: false
      t.text :description, null: false, default: ''
      t.integer :position, null: false
      t.integer :width
      t.integer :height
      t.string :file_file_name
      t.string :file_content_type
      t.integer :file_file_size
      t.datetime :file_updated_at
      t.integer :file_storage_schema_version
      t.timestamps
      t.index [:private_bluesky_post_id, :remote_url], unique: true, name: 'index_private_bluesky_media_on_post_and_remote_url'
    end
  end
end
