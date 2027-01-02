# frozen_string_literal: true

class Api::Web::DeckVideoMetadataController < Api::Web::BaseController
  before_action :require_user!

  def show
    render json: DeckVideoMetadataService.new.call(params[:provider], params[:id], refresh: params[:refresh] == 'true')
  rescue ArgumentError
    render json: { error: 'Invalid video or series ID' }, status: 400
  rescue DeckVideoMetadataService::Unavailable
    render json: { error: 'Video metadata unavailable' }, status: 502
  end
end
