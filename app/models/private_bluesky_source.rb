# frozen_string_literal: true

class PrivateBlueskySource < ApplicationRecord
  belongs_to :account
  has_many :private_bluesky_posts, dependent: :destroy

  validates :did, presence: true, uniqueness: { scope: :account_id }
end
