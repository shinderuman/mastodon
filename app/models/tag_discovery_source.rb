# frozen_string_literal: true

class TagDiscoverySource < ApplicationRecord
  belongs_to :tag_discovery_config

  validates :host, presence: true, uniqueness: { scope: :tag_discovery_config_id }
  validates :kind, inclusion: { in: %w(mastodon misskey) }
end
