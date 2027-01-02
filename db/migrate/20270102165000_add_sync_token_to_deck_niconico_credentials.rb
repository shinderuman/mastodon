# frozen_string_literal: true

class AddSyncTokenToDeckNiconicoCredentials < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def change
    add_column :deck_niconico_credentials, :sync_token_digest, :string
    add_column :deck_niconico_credentials, :session_observed_at, :datetime
    add_index :deck_niconico_credentials, :sync_token_digest, unique: true, algorithm: :concurrently
  end
end
