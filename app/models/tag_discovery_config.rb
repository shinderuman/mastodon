# frozen_string_literal: true

class TagDiscoveryConfig < ApplicationRecord
  DEFAULT_HOSTS = %w(fedibird.com misskey.io neko.blue sns.ourt-ai.work).freeze
  INTERVALS = [5, 10, 15, 30, 60].freeze
  TAG_LIMIT = 128

  belongs_to :owner, class_name: 'Account'
  belongs_to :follow_account, class_name: 'Account'
  has_many :tag_discovery_sources, dependent: :destroy
  has_many :tag_discovery_accounts, dependent: :destroy

  validates :column_uuid, presence: true, uniqueness: { scope: :owner_id }
  validates :interval_minutes, inclusion: { in: INTERVALS }
  validates :tag_mode, inclusion: { in: %w(column custom) }
  validate :valid_follow_account
  validate :valid_custom_tags

  def self.authorized?(account)
    account&.local? && account.user&.functional? && account.user.role.can?(:administrator)
  end

  def self.follow_account_for(owner, column_uuid)
    return unless authorized?(owner)

    config = find_by(owner: owner, column_uuid: column_uuid)
    account = config&.follow_account
    account if config&.column.present? && account&.local? && account.user&.functional?
  end

  def self.normalize_tags(values)
    Array(values).filter_map do |value|
      name = value.is_a?(Hash) ? value['value'] : value
      next unless name.is_a?(String)

      name = name.strip.delete_prefix('#').unicode_normalize(:nfkc).downcase
      name if name.present? && name.length <= TAG_LIMIT && !name.match?(/[\s#]/)
    end.uniq
  end

  def self.post_tags(kind, entry)
    values = kind == 'mastodon' ? Array(entry['tags']).filter_map { |tag| tag['name'] if tag.is_a?(Hash) } : entry['tags']
    normalize_tags(values)
  end

  def self.matching_tags?(tags, conditions)
    conditions && (tags & conditions[:any]).present? && (conditions[:all] - tags).empty? && (tags & conditions[:none]).empty?
  end

  def self.column_tag_conditions(column)
    params = column.fetch('params', {}) || {}
    tags = params.fetch('tags', {}) || {}
    {
      any: normalize_tags([params['id']] + Array(tags['any'])),
      all: normalize_tags(tags['all']),
      none: normalize_tags(tags['none']),
    }
  end

  def column
    data = Web::Setting.find_by(user: owner.user)&.data
    Array(data&.fetch('columns', nil)).find { |entry| entry.is_a?(Hash) && entry['id'] == 'HASHTAG' && entry['uuid'] == column_uuid }
  end

  def tag_conditions
    current_column = column
    return unless current_column

    if tag_mode == 'custom'
      { any: self.class.normalize_tags(custom_tags), all: [], none: [] }
    else
      self.class.column_tag_conditions(current_column)
    end
  end

  def runnable?
    enabled? && reviewable? && column.present?
  end

  def reviewable?
    self.class.authorized?(owner) && follow_account.local? && follow_account.user&.functional?
  end

  def accounts_for_following
    TagDiscoveryAccount.where(owner: owner, follow_account: follow_account)
  end

  private

  def valid_follow_account
    errors.add(:follow_account, 'must be an active local account') unless follow_account&.local? && follow_account.user&.functional?
  end

  def valid_custom_tags
    errors.add(:custom_tags, 'must include at least one tag') if tag_mode == 'custom' && self.class.normalize_tags(custom_tags).empty?
  end
end
