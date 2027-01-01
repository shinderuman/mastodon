# frozen_string_literal: true

class PrivateBlueskyCandidatePost < ApplicationRecord
  belongs_to :private_bluesky_candidate

  validates :uri, presence: true, uniqueness: { scope: :private_bluesky_candidate_id }
  validates :published_at, presence: true

  def self.matching_tags(conditions)
    PrivateBlueskyFeed.matching_posts(all, conditions, "COALESCE(private_bluesky_candidate_posts.tags, ARRAY['aiイラスト']::varchar[])")
  end
end
