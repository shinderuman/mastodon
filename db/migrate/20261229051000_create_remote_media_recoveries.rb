# frozen_string_literal: true

class CreateRemoteMediaRecoveries < ActiveRecord::Migration[8.1]
  def change
    create_table :remote_media_recoveries do |t|
      t.references :status, null: false, index: { unique: true }, foreign_key: { on_delete: :cascade }
      t.integer :priority, default: 1, null: false
      t.integer :state, default: 0, null: false
      t.integer :attempts, default: 0, null: false
      t.integer :restored_count, default: 0, null: false
      t.datetime :next_attempt_at, default: -> { 'CURRENT_TIMESTAMP' }, null: false
      t.string :last_error
      t.timestamps
      t.index [:state, :priority, :next_attempt_at, :id], name: 'index_remote_media_recoveries_on_pending'
    end
  end
end
