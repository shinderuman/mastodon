# frozen_string_literal: true

class Api::Web::PrivateTagTimelinesController < Api::V1::Timelines::TagController
  PERMITTED_PARAMS = %i(local remote limit only_media include_unlisted include_followers).freeze

  before_action :require_user!
  before_action :require_owner!
  skip_before_action :load_tag, only: :show_status

  def show
    @statuses = load_statuses
    relationships = StatusRelationshipsPresenter.new(@statuses, current_account.id)
    render json: @statuses.map { |status| serialize_status(status, relationships) }
  end

  def show_status
    @statuses = []
    status = Status.find(params[:id])
    return not_found unless status.private_visibility? && follow_account && StatusPolicy.new(follow_account, status).show?

    render json: serialize_status(status, StatusRelationshipsPresenter.new([status], current_account.id))
  end

  private

  def require_owner!
    session_user = request.env['warden']&.user(:user)
    not_found unless session_user && session_user.id == current_user.id && TagDiscoveryConfig.authorized?(current_account)
    response.headers['Cache-Control'] = 'private, no-store'
  end

  def tag_feed
    PrivateTagFeed.new(
      @tag,
      current_account,
      any: params[:any],
      all: params[:all],
      none: params[:none],
      local: truthy_param?(:local),
      remote: truthy_param?(:remote),
      only_media: truthy_param?(:only_media),
      include_unlisted: truthy_param?(:include_unlisted),
      follow_account: truthy_param?(:include_followers) ? follow_account : nil
    )
  end

  def follow_account
    @follow_account ||= TagDiscoveryConfig.follow_account_for(current_account, params[:column_uuid])
  end

  def serialize_status(status, relationships)
    data = ActiveModelSerializers::SerializableResource.new(status, serializer: REST::StatusSerializer, scope: current_user, scope_name: :current_user, relationships: relationships).as_json.with_indifferent_access
    return data unless status.private_visibility? && !StatusPolicy.new(current_account, status).show?

    data[:private_tag_column_uuid] = params[:column_uuid]
    attachments = status.ordered_media_attachments.index_by { |media| media.id.to_s }
    data[:media_attachments].each do |attachment|
      medium = attachments[attachment[:id]]
      next unless medium&.needs_redownload?

      attachment[:url] = api_web_private_tag_media_url(params[:column_uuid], medium.id, 'original')
      attachment[:preview_url] = api_web_private_tag_media_url(params[:column_uuid], medium.id, 'small')
    end
    data
  end

  def permitted_params
    super.merge(params.permit(any: [], all: [], none: []))
  end

  def next_path
    api_web_private_tag_timeline_url(params[:column_uuid], params[:id], next_path_params)
  end

  def prev_path
    api_web_private_tag_timeline_url(params[:column_uuid], params[:id], prev_path_params)
  end
end
