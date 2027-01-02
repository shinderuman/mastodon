# frozen_string_literal: true

class CreateDeckNiconicoCredentials < ActiveRecord::Migration[8.1]
  def change
    create_table :deck_niconico_credentials do |t|
      t.references :user, null: false, foreign_key: { on_delete: :cascade }, index: { unique: true }
      t.text :session_secret
      t.string :pairing_token_digest, index: { unique: true }
      t.datetime :pairing_expires_at
      t.timestamps
    end
  end
end
