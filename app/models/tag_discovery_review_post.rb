# frozen_string_literal: true

class TagDiscoveryReviewPost < ApplicationRecord
  belongs_to :tag_discovery_account

  validates :uri, :url, :published_at, presence: true
  validates :uri, uniqueness: { scope: :tag_discovery_account_id }

  def self.matching_tags(conditions)
    return none if conditions.blank? || conditions[:any].empty?

    scope = where('tags && ARRAY[?]::varchar[]', conditions[:any])
    scope = scope.where('tags @> ARRAY[?]::varchar[]', conditions[:all]) if conditions[:all].present?
    scope = scope.where.not('tags && ARRAY[?]::varchar[]', conditions[:none]) if conditions[:none].present?
    scope
  end

  def self.for_discovery_configs(conditions_by_id)
    conditions_by_id.reduce(none) do |scope, (config_id, conditions)|
      scope.or(matching_tags(conditions).where(tag_discovery_account_id: TagDiscoveryAccount.where(tag_discovery_config_id: config_id).select(:id)))
    end
  end
end
