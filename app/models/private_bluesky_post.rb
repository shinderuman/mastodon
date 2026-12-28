# frozen_string_literal: true

class PrivateBlueskyPost < ApplicationRecord
  belongs_to :private_bluesky_source
  has_many :private_bluesky_media, -> { order(:position) }, dependent: :destroy, inverse_of: :private_bluesky_post

  scope :favourited, -> { where.not(favourited_at: nil) }

  def virtual_id
    "private-bluesky-#{id}"
  end
end
