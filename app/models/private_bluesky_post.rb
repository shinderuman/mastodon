# frozen_string_literal: true

class PrivateBlueskyPost < ApplicationRecord
  belongs_to :private_bluesky_source
  has_many :private_bluesky_media, -> { order(:position) }, dependent: :destroy, inverse_of: :private_bluesky_post

  scope :favourited, -> { where.not(favourited_at: nil) }

  def self.matching_tags(conditions)
    PrivateBlueskyFeed.matching_posts(all, conditions, "COALESCE(private_bluesky_posts.tags, CASE WHEN private_bluesky_posts.ai_illustration_tagged THEN ARRAY['aiイラスト']::varchar[] ELSE ARRAY[]::varchar[] END)")
  end

  def known_tags
    tags || (ai_illustration_tagged? ? [PrivateBlueskyFeed::LEGACY_TAG] : [])
  end

  def virtual_id
    "private-bluesky-#{id}"
  end
end
