# frozen_string_literal: true

class Api::Web::PrivateBlueskyController < Api::Web::BaseController
  before_action :require_user!
  before_action :require_feed_owner!
  before_action :set_post, only: [:favourite, :unfavourite, :retry_media, :hide, :unhide]
  before_action :private_response!

  def add_source
    source = PrivateBlueskySourceService.new.call(current_account, params[:handle])
    sources = PrivateBlueskyFeed.source_list(current_account)
    if truthy_param?(:include_candidate)
      candidate = PrivateBlueskyCandidate.find_by!(account: current_account, did: source.did)
      render json: { sources: sources, candidate_id: candidate.id.to_s }
    else
      render json: sources
    end
  end

  def remove_source
    source = PrivateBlueskyFeed.sources(current_account).find(params[:id])
    candidate = PrivateBlueskyCandidate.for_source!(source)
    candidate.with_lock do
      source.update!(active: false)
      candidate.update!(state: 'excluded', deferred_at: nil, review_tier: 1, handle: source.handle, display_name: source.display_name, avatar_url: source.avatar_url)
    end
    render json: PrivateBlueskyFeed.source_list(current_account)
  end

  def candidates
    state = params[:state].presence || 'pending'
    raise Mastodon::ValidationError, 'Invalid candidate state' unless PrivateBlueskyCandidate::REVIEW_VIEWS.include?(state)

    scope = PrivateBlueskyCandidate.where(account: current_account)
    @content_conditions = PrivateBlueskyFeed.content_conditions(current_account)
    views = candidate_views(scope)
    counts = views.transform_values(&:count)
    tier_counts = %w(deferred excluded).index_with { |key| FollowReviewTier.counts(views.fetch(key), key) }
    selected_scope = views.fetch(state)
    selected_scope = FollowReviewTier.filter(selected_scope, FollowReviewTier.parse(params[:tier]), state) if params[:tier].present? && %w(deferred excluded).include?(state)
    total = selected_scope.count
    page_scope = ordered_candidates(selected_scope, state, params[:order])
    include_posts = params.key?(:include_posts) ? truthy_param?(:include_posts) : %w(pending deferred).include?(state)
    offset = [params[:offset].to_i, 0].max
    if params[:resume_id].present?
      offset = page_scope.pluck(:id).map(&:to_s).index(params[:resume_id].to_s) || offset
    end
    offset = [offset, [total - 1, 0].max].min
    limit = limit_param(20, 50)
    page = params[:candidate_id].present? ? page_scope.where(id: params[:candidate_id]).limit(1) : page_scope.offset(offset).limit(limit)
    items = page.map { |candidate| candidate_json(candidate, include_posts) }
    discovery = PrivateBlueskyDiscoveryState.find_by(account: current_account)
    discovery_enabled = PrivateBlueskyFeed.discovery_enabled?(current_account)
    render json: { counts: counts, tier_counts: tier_counts, total: total, offset: offset,
                   items: items, next_offset: offset + items.size < total ? offset + items.size : nil,
                   collecting: discovery_enabled && (!discovery&.backfill_complete? || !discovery.discovery_tag.casecmp?(PrivateBlueskyFeed.discovery_tag(current_account))), background_sampling: discovery_enabled }
  end

  def locate_candidate
    scope = PrivateBlueskyCandidate.where(account: current_account)
    candidate = scope.find_by!(did: params[:did])
    state = candidate.state == 'pending' && candidate.deferred_at.present? ? 'deferred' : candidate.state
    @content_conditions = PrivateBlueskyFeed.content_conditions(current_account)
    view = candidate_views(scope).fetch(state)
    offset = ordered_candidates(view, state, 'activity').pluck(:id).index(candidate.id)
    raise ActiveRecord::RecordNotFound if offset.nil?

    render json: { id: candidate.id.to_s, state: state, offset: offset }
  end

  def sample_candidate
    candidate = PrivateBlueskyCandidate.where(account: current_account).find(params[:id])
    initial_images = [params[:initial_images].to_s.to_i, 0].max if params.key?(:initial_images)
    FollowReviewSamples.request('bluesky', candidate.id, manual: truthy_param?(:manual), initial_images: initial_images)
    render_sample_progress('bluesky', candidate.id)
  end

  def sample_progress
    candidate = PrivateBlueskyCandidate.where(account: current_account).find(params[:id])
    render_sample_progress('bluesky', candidate.id)
  end

  def review_candidate
    candidate = PrivateBlueskyCandidate.where(account: current_account).find(params[:id])
    case params[:decision]
    when 'approve' then candidate.approve!
    when 'exclude' then candidate.exclude!(FollowReviewTier.parse(params[:tier], default: 1))
    when 'defer' then candidate.defer!(FollowReviewTier.parse(params[:tier], default: 3))
    when 'restore' then candidate.restore!
    end
    render json: { sources: PrivateBlueskyFeed.source_list(current_account) }
  end

  def posts
    limit = limit_param(DEFAULT_STATUSES_LIMIT, PrivateBlueskyFeed::MAX_PAGE_SIZE)
    scope = PrivateBlueskyFeed.posts(current_account)
    cursor = PrivateBlueskyCursor.decode(current_account, 'private_bluesky_posts', params[:cursor])
    since_id = nil
    latest_id = nil
    more_arrivals = false
    if cursor.present?
      scope = scope.where(id: ...cursor.fetch('id'))
    elsif params[:since_id].present?
      raise Mastodon::InvalidParameterError, 'Invalid since_id' unless params[:since_id].to_s.match?(/\A\d{1,19}\z/)

      since_id = params[:since_id].to_i
      arrivals = scope.where('id > ?', since_id).order(:id).limit(limit + 1).pluck(:id)
      latest_id = arrivals.first(limit).last || since_id
      more_arrivals = limit.positive? && arrivals.size > limit
      scope = scope.where(id: ..latest_id)
    end
    page = scope.includes(:private_bluesky_source, :private_bluesky_media).order(id: :desc).limit(limit + 1).to_a
    items = page.first(limit)
    next_cursor = PrivateBlueskyCursor.encode(current_account, 'private_bluesky_posts', { 'id' => items.last.id }) if limit.positive? && page.size > limit
    render json: { statuses: items.map { |post| PrivateBlueskyStatus.new(post).as_json }, next_cursor: next_cursor,
                   latest_id: (latest_id || items.first&.id || 0).to_s, more_arrivals: more_arrivals,
                   arrivals: since_id ? items.select { |post| post.id > since_id }.map(&:virtual_id) : [] }
  end

  def favourites
    favourites = PrivateBlueskyFavourites.new(current_account, limit_param(DEFAULT_STATUSES_LIMIT), shuffle: truthy_param?(:shuffle), cursor: params[:cursor])
    entries = favourites.entries
    native_ids = entries.select { |entry| entry['source'] == 'mastodon' }.pluck('item_id')
    external_ids = entries.select { |entry| entry['source'] == 'bluesky' }.pluck('item_id')
    native = preload_collection(Status.where(id: native_ids), Status).index_by(&:id)
    external = PrivateBlueskyFeed.saved_posts(current_account).where(id: external_ids).includes(:private_bluesky_source, :private_bluesky_media).index_by(&:id)
    relationships = StatusRelationshipsPresenter.new(native.values, current_account.id)
    statuses = entries.filter_map do |entry|
      if entry['source'] == 'bluesky'
        post = external[entry['item_id']]
        PrivateBlueskyStatus.new(post).as_json if post
      else
        status = native[entry['item_id']]
        ActiveModelSerializers::SerializableResource.new(status, serializer: REST::StatusSerializer, scope: current_user, scope_name: :current_user, relationships: relationships).as_json if status
      end
    end
    next_cursor = favourites.next_cursor
    set_pagination_headers(api_web_private_bluesky_favourites_url(cursor: next_cursor, limit: limit_param(DEFAULT_STATUSES_LIMIT))) if next_cursor
    render json: statuses
  end

  def favourite
    @post.update!(favourited_at: @post.favourited_at || Time.current)
    @post.private_bluesky_media.each { |media| PrivateBlueskyCacheWorker.perform_async(media.id) unless media.cached? }
    render_post
  end

  def unfavourite
    @post.update!(favourited_at: nil)
    render_post
  end

  def hide
    @post.update!(hidden_at: @post.hidden_at || Time.current)
    render_post
  end

  def unhide
    @post.update!(hidden_at: nil)
    render_post
  end

  def hidden
    scope = PrivateBlueskyPost.joins(:private_bluesky_source)
                              .where(private_bluesky_sources: { account_id: current_account.id })
                              .where.not(hidden_at: nil)
    scope = scope.where('private_bluesky_posts.id < ?', params[:before_id].to_i) if params[:before_id].to_s.match?(/\A\d+\z/)
    limit = limit_param(40, 50)
    page = scope.includes(:private_bluesky_source, :private_bluesky_media).order(id: :desc).limit(limit + 1).to_a
    items = page.first(limit)
    render json: { items: items.map { |post| hidden_post_json(post) },
                   next_id: limit.positive? && page.size > limit ? items.last.id.to_s : nil }
  end

  def retry_media
    ids = Array(params[:media_ids]).filter_map { |id| id.to_s[/\Aprivate-bluesky-media-(\d+)\z/, 1] }
    succeeded = []
    @post.private_bluesky_media.where(id: ids).each do |medium|
      PrivateBlueskyCacheWorker.new.perform(medium.id, true)
      succeeded << "private-bluesky-media-#{medium.id}" if medium.reload.cached?
    rescue StandardError => e
      Rails.logger.warn("Private Bluesky media retry #{medium.id}: #{e.class}")
    end
    render json: { status: PrivateBlueskyStatus.new(@post.reload).as_json, succeeded: succeeded }
  end

  private

  def require_feed_owner!
    session_user = request.env['warden']&.user(:user)
    not_found unless session_user && session_user.id == current_user.id && PrivateBlueskyFeed.enabled_for?(current_account)
  end

  def render_sample_progress(kind, id)
    progress = FollowReviewSamples.progress(kind, id)
    render json: { status: progress&.fetch(:status, nil), progress: progress }
  end

  def private_response!
    response.headers['Cache-Control'] = 'private, no-store'
  end

  def candidate_views(scope)
    pending = scope.where(state: 'pending')
    { 'pending' => pending.where(deferred_at: nil).ready_for_review(@content_conditions),
      'deferred' => pending.where.not(deferred_at: nil),
      'followed' => scope.where(state: 'followed'), 'excluded' => scope.where(state: 'excluded') }
  end

  def ordered_candidates(scope, state, order)
    recent_counts = PrivateBlueskyCandidatePost.matching_tags(@content_conditions).where(published_at: 7.days.ago..).group(:private_bluesky_candidate_id)
                                              .select('private_bluesky_candidate_id, COUNT(*) AS image_count')
    ordered = scope.joins("LEFT JOIN (#{recent_counts.to_sql}) AS recent_images ON recent_images.private_bluesky_candidate_id = private_bluesky_candidates.id")
                   .select('private_bluesky_candidates.*, COALESCE(recent_images.image_count, 0) AS image_count')
    ordered = ordered.order(:deferred_at) if state == 'deferred'
    ordered = ordered.order(Arel.sql('COALESCE(recent_images.image_count, 0) DESC')) unless order == 'recent'
    ordered.order(Arel.sql('last_post_at DESC NULLS LAST'), :id)
  end

  def candidate_json(candidate, include_posts)
    sample_progress = FollowReviewSamples.progress('bluesky', candidate.id) if include_posts
    posts = include_posts ? candidate_posts(candidate) : []
    { id: candidate.id.to_s, review_tier: candidate.review_tier, sample_status: sample_progress&.fetch(:status, nil), sample_progress: sample_progress, did: candidate.did, handle: candidate.handle.presence || candidate.did, discovery_tag: candidate.discovery_tag,
      display_name: candidate.display_name, avatar_url: candidate.avatar_url, description: candidate.description,
      image_count: candidate.read_attribute(:image_count).to_i, last_post_at: candidate.last_post_at, posts: posts }
  end

  def candidate_posts(candidate)
    posts = candidate.private_bluesky_candidate_posts.matching_tags(@content_conditions).where('jsonb_array_length(images) > 0').order(published_at: :desc, id: :desc).map do |post|
      { uri: post.uri, published_at: post.published_at, images: post.images }
    end.index_by { |post| post[:uri] }
    source = PrivateBlueskySource.find_by(account: candidate.account, did: candidate.did)
    if source
      local = source.private_bluesky_posts.matching_tags(@content_conditions).joins(:private_bluesky_media).distinct.order(published_at: :desc).includes(:private_bluesky_media, :private_bluesky_source)
      local.where(published_at: 7.days.ago..).each { |post| add_local_candidate_post(posts, post) }
      local.limit(10).each { |post| add_local_candidate_post(posts, post) } if posts.values.sum { |post| post[:images].size } < 5
    end
    posts.values.sort_by { |post| post[:published_at] }.reverse
  end

  def add_local_candidate_post(posts, post)
    images = PrivateBlueskyStatus.new(post).media_attachments.map { |media| { url: media[:url], preview: media[:preview_url], description: media[:description] } }
    return if images.size < posts.dig(post.uri, :images).to_a.size

    posts[post.uri] = { uri: post.uri, published_at: post.published_at, images: images }
  end

  def set_post
    @post = PrivateBlueskyPost.joins(:private_bluesky_source).where(private_bluesky_sources: { account_id: current_account.id }).find(params[:id])
  end

  def hidden_post_json(post)
    source = post.private_bluesky_source
    preview = PrivateBlueskyStatus.new(post).media_attachments.first&.fetch(:preview_url, nil) unless post.sensitive?
    { id: post.virtual_id, url: post.source_url, text: post.text.truncate(280), handle: source.handle, display_name: source.display_name,
      avatar_url: source.avatar_url, hidden_at: post.hidden_at, preview_url: preview, sensitive: post.sensitive? }
  end

  def render_post
    render json: PrivateBlueskyStatus.new(@post).as_json
  end
end
