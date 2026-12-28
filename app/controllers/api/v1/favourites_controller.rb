# frozen_string_literal: true

class Api::V1::FavouritesController < Api::BaseController
  MAX_STATUSES_LIMIT = 240

  before_action -> { doorkeeper_authorize! :read, :'read:favourites' }
  before_action :require_user!
  after_action :insert_pagination_headers

  def index
    @statuses = load_statuses
    render json: @statuses, each_serializer: REST::StatusSerializer, relationships: StatusRelationshipsPresenter.new(@statuses, current_user&.account_id)
  end

  private

  def load_statuses
    preloaded_favourites
  end

  def preloaded_favourites
    preload_collection(results.map(&:status), Status)
  end

  def results
    return favourite_shuffle.results if shuffle_requested?

    @results ||= account_favourites.joins(:status).eager_load(:status).to_a_paginated_by_id(
      limit_param(DEFAULT_STATUSES_LIMIT, MAX_STATUSES_LIMIT),
      params_slice(:max_id, :since_id, :min_id)
    )
  end

  def account_favourites
    current_account.favourites
  end

  def next_path
    if shuffle_requested?
      next_params = favourite_shuffle.next_params
      return api_v1_favourites_url(next_params) if next_params

      return
    end

    api_v1_favourites_url pagination_params(max_id: pagination_max_id) if records_continue?
  end

  def prev_path
    return if shuffle_requested?

    api_v1_favourites_url pagination_params(min_id: pagination_since_id) unless results.empty?
  end

  def pagination_collection
    results
  end

  def records_continue?
    results.size == limit_param(DEFAULT_STATUSES_LIMIT, MAX_STATUSES_LIMIT)
  end

  def shuffle_requested?
    truthy_param?(:shuffle)
  end

  def favourite_shuffle
    @favourite_shuffle ||= FavouriteShuffle.new(account_favourites, params, limit_param(DEFAULT_STATUSES_LIMIT, MAX_STATUSES_LIMIT))
  end
end
