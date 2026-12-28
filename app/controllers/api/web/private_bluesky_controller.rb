# frozen_string_literal: true

class Api::Web::PrivateBlueskyController < Api::Web::BaseController
  before_action :require_user!
  before_action :require_feed_owner!
  before_action :set_post, only: [:favourite, :unfavourite, :retry_media]
  before_action :private_response!

  def add_source
    PrivateBlueskySourceService.new.call(current_account, params[:handle])
    render json: PrivateBlueskyFeed.source_list(current_account)
  end

  def remove_source
    PrivateBlueskyFeed.sources(current_account).find(params[:id]).update!(active: false)
    render json: PrivateBlueskyFeed.source_list(current_account)
  end

  def posts
    limit = limit_param(DEFAULT_STATUSES_LIMIT, PrivateBlueskyFeed::MAX_PAGE_SIZE)
    scope = PrivateBlueskyFeed.posts(current_account).includes(:private_bluesky_source, :private_bluesky_media)
    cursor = PrivateBlueskyCursor.decode(current_account, 'private_bluesky_posts', params[:cursor])
    if cursor.present?
      scope = scope.where('(published_at, id) < (?, ?)', Time.iso8601(cursor['published_at']), cursor['id'])
    end
    page = scope.order(published_at: :desc, id: :desc).limit(limit + 1).to_a
    next_cursor = if limit.positive? && page.size > limit
                    last = page[limit - 1]
                    PrivateBlueskyCursor.encode(current_account, 'private_bluesky_posts', { 'published_at' => last.published_at.iso8601(6), 'id' => last.id })
                  end
    render json: { statuses: page.first(limit).map { |post| PrivateBlueskyStatus.new(post).as_json }, next_cursor: next_cursor }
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

  def private_response!
    response.headers['Cache-Control'] = 'private, no-store'
  end

  def set_post
    @post = PrivateBlueskyPost.joins(:private_bluesky_source).where(private_bluesky_sources: { account_id: current_account.id }).find(params[:id])
  end

  def render_post
    render json: PrivateBlueskyStatus.new(@post).as_json
  end
end
