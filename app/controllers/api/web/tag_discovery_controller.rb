# frozen_string_literal: true

class Api::Web::TagDiscoveryController < Api::Web::BaseController
  DEFAULT_LIMIT = 40

  before_action :require_user!
  before_action :require_discovery_owner!
  before_action :set_config
  before_action :private_response!

  def show
    render_config
  end

  def update
    hosts = Array(params[:hosts]).map { |host| TagDiscoveryEndpoint.normalize_host(host) }.uniq
    raise Mastodon::ValidationError, 'Register at least one patrol server' if truthy_param?(:enabled) && hosts.empty?

    @config.assign_attributes(
      follow_account: Account.find_local(params[:follow_account].to_s.strip.delete_prefix('@')),
      enabled: truthy_param?(:enabled),
      interval_minutes: params[:interval_minutes],
      only_media: truthy_param?(:only_media),
      japanese_only: truthy_param?(:japanese_only),
      tag_mode: params[:tag_mode],
      custom_tags: TagDiscoveryConfig.normalize_tags(params[:custom_tags]),
      next_run_at: Time.current
    )
    conditions = @config.tag_conditions
    raise Mastodon::ValidationError, 'The hashtag column must be pinned and saved' unless conditions
    raise ActiveRecord::RecordInvalid, @config unless @config.valid?

    existing = @config.tag_discovery_sources.index_by(&:host)
    additions = (hosts - existing.keys).index_with { |host| TagDiscoveryEndpoint.new(host).detect!(conditions[:any].first || 'StabilityAI') }
    @config.transaction do
      @config.save!
      @config.tag_discovery_sources.where.not(host: hosts).destroy_all
      additions.each { |host, kind| @config.tag_discovery_sources.create!(host: host, kind: kind) }
    end
    TagDiscoveryWorker.perform_async(@config.id) if @config.enabled?
    render_config
  end

  def probe
    endpoint = TagDiscoveryEndpoint.new(params[:host])
    endpoint.detect!(@config.tag_conditions&.dig(:any)&.first || 'StabilityAI')
    render json: { host: endpoint.host }
  end

  def history
    require_saved_config!
    render_records(@config.accounts_for_following.where.not(followed_at: nil))
  end

  def exclusions
    require_saved_config!
    render_records(@config.accounts_for_following.where(excluded: true))
  end

  def exclude
    require_saved_config!
    acct = TagDiscoveryEndpoint.normalize_acct(params[:acct])
    raise Mastodon::ValidationError, 'Invalid account address' if acct.blank?

    record = @config.accounts_for_following.create_or_find_by!(acct: acct) do |item|
      item.tag_discovery_config = @config
      item.state = 'skipped'
      item.excluded = true
    end
    record.with_lock { record.update!(excluded: true) }
    render json: record_json(record)
  end

  def unexclude
    require_saved_config!
    record = @config.accounts_for_following.where(excluded: true).find(params[:id])
    record.with_lock do
      if record.source_host.nil? && record.followed_at.nil?
        record.destroy!
      else
        record.update!(excluded: false)
      end
    end
    render_empty
  end

  private

  def require_discovery_owner!
    session_user = request.env['warden']&.user(:user)
    not_found unless session_user && session_user.id == current_user.id && TagDiscoveryConfig.authorized?(current_account)
  end

  def set_config
    uuid = params[:column_uuid].to_s
    not_found if uuid.blank? || uuid.length > 128
    @config = TagDiscoveryConfig.find_or_initialize_by(owner: current_account, column_uuid: uuid)
  end

  def require_saved_config!
    not_found unless @config.persisted?
  end

  def private_response!
    response.headers['Cache-Control'] = 'private, no-store'
  end

  def render_config
    sources = if @config.persisted?
                @config.tag_discovery_sources.order(:id).map { |source| { host: source.host, last_error: source.last_error } }
              else
                TagDiscoveryConfig::DEFAULT_HOSTS.map { |host| { host: host, last_error: nil } }
              end
    render json: {
      saved: @config.persisted?,
      enabled: @config.new_record? || @config.enabled?,
      follow_account: @config.follow_account&.username || 'follow_bot',
      interval_minutes: @config.interval_minutes,
      only_media: @config.only_media?,
      japanese_only: @config.japanese_only?,
      tag_mode: @config.tag_mode,
      custom_tags: @config.custom_tags,
      sources: sources,
    }
  end

  def render_records(scope)
    scope = scope.where('id < ?', params[:before_id].to_i) if params[:before_id].to_s.match?(/\A\d+\z/)
    records = scope.order(id: :desc).limit(DEFAULT_LIMIT + 1).to_a
    next_id = records[DEFAULT_LIMIT - 1].id.to_s if records.size > DEFAULT_LIMIT
    render json: { items: records.first(DEFAULT_LIMIT).map { |record| record_json(record) }, next_id: next_id }
  end

  def record_json(record)
    { id: record.id.to_s, acct: record.acct, source_host: record.source_host, followed_at: record.followed_at, excluded: record.excluded? }
  end
end
