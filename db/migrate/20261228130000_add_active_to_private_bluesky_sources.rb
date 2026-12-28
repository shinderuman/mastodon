# frozen_string_literal: true

class AddActiveToPrivateBlueskySources < ActiveRecord::Migration[8.1]
  def change
    add_column :private_bluesky_sources, :active, :boolean, default: true, null: false
  end
end
