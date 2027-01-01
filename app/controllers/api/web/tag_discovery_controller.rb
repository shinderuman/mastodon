# frozen_string_literal: true

class Api::Web::TagDiscoveryController < Api::Web::BaseController
  DEFAULT_LIMIT = 40

  before_action :require_user!
  before_action :require_discovery_owner!
  before_action :set_config, except: [:configurations, :locate_followed]
  before_action :private_response!

  rescue_from TagDiscoveryRateLimit::CoolingDown do |error|
    response.headers['Retry-After'] = [(error.retry_at - Time.current).ceil, 1].max.to_s
    render json: { error: error.message }, status: 429
  end

  def show
    render_config
  end

  def configurations
    configs = TagDiscoveryConfig.where(owner: current_account).includes(:follow_account).order(:id)
    render json: { items: configs.map { |config| { column_uuid: config.column_uuid, tag: config.column&.dig('params', 'id') || config.custom_tags.first, follow_account: config.follow_account.username } } }
  end

  def locate_followed
    target = Account.find_by(id: params[:account_id])
    return render json: { candidate: nil } unless target

    relationships = Follow.where(target_account: target)
    configs = TagDiscoveryConfig.where(owner: current_account, follow_account_id: relationships.select(:account_id)).includes(:follow_account).order(:id)
    config = configs.find { |item| item.column_uuid == params[:column_uuid] && item.reviewable? } || configs.find(&:reviewable?)
    return render json: { candidate: nil } unless config

    relationship = relationships.find_by(account: config.follow_account)
    return render json: { candidate: nil } unless relationship

    scope = config.accounts_for_following
    record = scope.find_by(target_account: target) || scope.create_or_find_by!(acct: target.acct.downcase) do |candidate|
      candidate.tag_discovery_config = config
      candidate.target_account = target
      candidate.state = 'followed'
      candidate.followed_at = relationship.created_at
    end
    record.with_lock do
      record.update!(target_account: target, state: 'followed', followed_at: record.followed_at || relationship.created_at)
    end

    state = if record.excluded?
              'excluded'
            elsif record.reviewed_at.present?
              'followed'
            elsif record.deferred_at.present?
              'deferred'
            else
              'pending'
            end
    render json: { column_uuid: config.column_uuid, candidate: { id: record.id.to_s, state: state } }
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

  def candidates
    require_saved_config!
    view = params[:state].presence || 'pending'
    scope = @config.accounts_for_following
    scopes = { 'pending' => scope.review_pending.where(deferred_at: nil), 'deferred' => scope.review_pending.where.not(deferred_at: nil), 'followed' => scope.review_approved, 'excluded' => scope.where(excluded: true) }
    raise Mastodon::ValidationError, 'Invalid candidate state' unless scopes.key?(view)

    counts = scopes.transform_values(&:count)
    tier_counts = %w(deferred excluded).index_with { |key| FollowReviewTier.counts(scopes.fetch(key), key) }
    selected_scope = scopes.fetch(view)
    selected_scope = FollowReviewTier.filter(selected_scope, FollowReviewTier.parse(params[:tier]), view) if params[:tier].present? && %w(deferred excluded).include?(view)
    total = selected_scope.count

    @review_conditions_by_id = TagDiscoveryConfig.where(owner: @config.owner, follow_account: @config.follow_account).to_h { |config| [config.id, config.tag_conditions] }
    recent = TagDiscoveryReviewPost.for_discovery_configs(@review_conditions_by_id).where(published_at: 7.days.ago..).group(:tag_discovery_account_id)
                                   .select('tag_discovery_account_id, COUNT(*) AS image_count, MAX(published_at) AS last_post_at')
    page_scope = selected_scope.joins("LEFT JOIN (#{recent.to_sql}) AS recent_images ON recent_images.tag_discovery_account_id = tag_discovery_accounts.id")
                     .select('tag_discovery_accounts.*, COALESCE(recent_images.image_count, 0) AS image_count, recent_images.last_post_at')
    page_scope = page_scope.order(:deferred_at) if view == 'deferred'
    page_scope = page_scope.order(Arel.sql('COALESCE(recent_images.image_count, 0) DESC')) unless params[:order] == 'recent'
    page_scope = page_scope.order(Arel.sql('recent_images.last_post_at DESC NULLS LAST'), :id)
    include_posts = params.key?(:include_posts) ? truthy_param?(:include_posts) : %w(pending deferred).include?(view)
    offset = [params[:offset].to_i, 0].max
    if params[:resume_id].present?
      offset = page_scope.pluck(:id).map(&:to_s).index(params[:resume_id].to_s) || offset
    end
    offset = [offset, [total - 1, 0].max].min
    limit = limit_param(20, 50)
    page = params[:candidate_id].present? ? page_scope.where(id: params[:candidate_id]).limit(1) : page_scope.offset(offset).limit(limit)
    page = page.includes(:target_account, :follow_account).to_a
    render json: { counts: counts, tier_counts: tier_counts, total: total, offset: offset, items: page.map { |record| review_json(record, include_posts) },
                   next_offset: offset + page.size < total ? offset + page.size : nil,
                   collecting: %w(pending deferred).include?(view) && page.any? { |record| record.review_sampled_at.nil? } }
  end

  def sample_candidate
    require_saved_config!
    candidate = @config.accounts_for_following.find(params[:id])
    initial_images = [params[:initial_images].to_s.to_i, 0].max if params.key?(:initial_images)
    FollowReviewSamples.request('fediverse', candidate.id, manual: truthy_param?(:manual), initial_images: initial_images)
    render_sample_progress('fediverse', candidate.id)
  end

  def sample_progress
    require_saved_config!
    candidate = @config.accounts_for_following.find(params[:id])
    render_sample_progress('fediverse', candidate.id)
  end

  def review_candidate
    require_saved_config!
    record = @config.accounts_for_following.find(params[:id])
    service = TagDiscoveryReviewService.new
    case params[:decision]
    when 'approve' then service.approve(record)
    when 'exclude' then service.exclude(record, FollowReviewTier.parse(params[:tier], default: 1))
    when 'defer' then service.defer(record, FollowReviewTier.parse(params[:tier], default: 3))
    when 'restore' then service.restore(record)
    end
    render_empty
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
    TagDiscoveryReviewService.new.exclude(record)
    render json: record_json(record)
  end

  def unexclude
    require_saved_config!
    record = @config.accounts_for_following.where(excluded: true).find(params[:id])
    TagDiscoveryReviewService.new.restore(record)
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

  def render_sample_progress(kind, id)
    progress = FollowReviewSamples.progress(kind, id)
    render json: { status: progress&.fetch(:status, nil), progress: progress }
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
      review_pending_count: @config.persisted? ? @config.accounts_for_following.review_pending.where(deferred_at: nil).count : 0,
    }
  end

  def render_records(scope)
    scope = scope.where('id < ?', params[:before_id].to_i) if params[:before_id].to_s.match?(/\A\d+\z/)
    records = scope.includes(:target_account).order(id: :desc).limit(DEFAULT_LIMIT + 1).to_a
    next_id = records[DEFAULT_LIMIT - 1].id.to_s if records.size > DEFAULT_LIMIT
    render json: { items: records.first(DEFAULT_LIMIT).map { |record| record_json(record) }, next_id: next_id }
  end

  def record_json(record)
    profile = record.review_profile
    target = record.target_account
    username, domain = record.acct.split('@', 2)
    { id: record.id.to_s, acct: record.acct, source_host: record.source_host, followed_at: record.followed_at, excluded: record.excluded?,
      review_tier: record.review_tier, updated_at: record.updated_at, display_name: profile['display_name'].presence || target&.display_name.to_s,
      profile_url: profile['profile_url'].presence || TagDiscoveryReviewSampleService.public_url(target&.url) || "https://#{domain}/@#{username}",
      avatar_url: profile['avatar_url'].presence || TagDiscoveryReviewSampleService.public_url(target&.avatar_remote_url) }
  end

  def review_json(record, include_posts)
    target = record.target_account
    profile = record.review_profile
    relationship = if target && record.follow_account.following?(target)
                     'following'
                   elsif target && record.follow_account.requested?(target)
                     'requested'
                   else
                     'none'
                   end
    sample_progress = FollowReviewSamples.progress('fediverse', record.id) if include_posts
    posts = if include_posts
              record.tag_discovery_review_posts.matching_tags(@review_conditions_by_id[record.tag_discovery_config_id]).order(published_at: :desc, id: :desc).map do |post|
                { uri: post.uri, url: post.url, published_at: post.published_at, images: post.images, ourt_image_id: post.ourt_image_id }
              end
            else
              []
            end
    username, domain = record.acct.split('@', 2)
    { id: record.id.to_s, review_tier: record.review_tier, sample_status: sample_progress&.fetch(:status, nil), sample_progress: sample_progress, handle: record.acct,
      profile_url: profile['profile_url'].presence || TagDiscoveryReviewSampleService.public_url(target&.url) || "https://#{domain}/@#{username}",
      display_name: profile['display_name'].presence || target&.display_name.to_s,
      avatar_url: profile['avatar_url'].presence || TagDiscoveryReviewSampleService.public_url(target&.avatar_remote_url),
      description: profile['description'].presence || ActionView::Base.full_sanitizer.sanitize(target&.note.to_s),
      image_count: record.read_attribute(:image_count).to_i, last_post_at: record.read_attribute(:last_post_at),
      source_host: record.source_host, relationship: relationship, previously_followed: record.followed_at.present?,
      muted: target.present? && current_account.muting?(target), follow_state: record.state, posts: posts }
  end
end
