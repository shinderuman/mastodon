# frozen_string_literal: true

class Api::Web::PrivateTagMediaController < MediaProxyController
  private

  def set_media_attachment
    session_user = request.env['warden']&.user(:user)
    return not_found unless session_user && session_user.id == current_user&.id

    viewer = TagDiscoveryConfig.follow_account_for(current_account, params[:column_uuid])
    return not_found unless viewer

    @media_attachment = MediaAttachment.attached.find(params[:id])
    return not_found unless @media_attachment.status&.private_visibility? && MediaAttachmentPolicy.new(viewer, @media_attachment).download?

    response.headers['Cache-Control'] = 'private, no-store'
  end
end
