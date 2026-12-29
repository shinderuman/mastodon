# frozen_string_literal: true

class CreateTagDiscovery < ActiveRecord::Migration[8.1]
  def change
    create_table :tag_discovery_configs do |t|
      t.references :owner, null: false, foreign_key: { to_table: :accounts, on_delete: :cascade }
      t.references :follow_account, null: false, foreign_key: { to_table: :accounts, on_delete: :cascade }
      t.string :column_uuid, null: false
      t.boolean :enabled, default: false, null: false
      t.integer :interval_minutes, default: 10, null: false
      t.boolean :only_media, default: true, null: false
      t.boolean :japanese_only, default: true, null: false
      t.string :tag_mode, default: 'column', null: false
      t.jsonb :custom_tags, default: [], null: false
      t.datetime :next_run_at
      t.timestamps
      t.index [:owner_id, :column_uuid], unique: true
    end

    create_table :tag_discovery_sources do |t|
      t.references :tag_discovery_config, null: false, foreign_key: { on_delete: :cascade }
      t.string :host, null: false
      t.string :kind, null: false
      t.jsonb :cursors, default: {}, null: false
      t.string :last_error
      t.timestamps
      t.index [:tag_discovery_config_id, :host], unique: true, name: 'index_tag_discovery_sources_on_config_and_host'
    end

    create_table :tag_discovery_accounts do |t|
      t.references :tag_discovery_config, null: false, foreign_key: { on_delete: :cascade }
      t.references :owner, null: false, foreign_key: { to_table: :accounts, on_delete: :cascade }
      t.references :follow_account, null: false, foreign_key: { to_table: :accounts, on_delete: :cascade }
      t.references :target_account, foreign_key: { to_table: :accounts, on_delete: :nullify }
      t.string :acct, null: false
      t.string :source_host
      t.string :state, default: 'pending', null: false
      t.boolean :excluded, default: false, null: false
      t.datetime :followed_at
      t.datetime :retry_at
      t.timestamps
      t.index [:owner_id, :follow_account_id, :acct], unique: true, name: 'index_tag_discovery_accounts_on_owner_follow_and_acct'
      t.index [:tag_discovery_config_id, :state, :excluded], name: 'index_tag_discovery_accounts_on_config_state_excluded'
    end
  end
end
