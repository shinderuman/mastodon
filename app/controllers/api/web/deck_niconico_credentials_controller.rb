# frozen_string_literal: true

class Api::Web::DeckNiconicoCredentialsController < Api::Web::BaseController
  before_action :require_user!, except: :sync
  skip_before_action :require_authenticated_user!, only: :sync
  skip_forgery_protection only: :sync

  def sync
    token = params[:sync_token]
    secret = params[:session_secret]
    timestamp = params[:observed_at]
    return render json: { error: 'invalid_sync' }, status: 400 unless token.is_a?(String) && token.match?(/\A[0-9a-f]{64}\z/) && timestamp.is_a?(Integer)
    return render json: { error: 'invalid_sync' }, status: 400 unless timestamp.between?((10.minutes.ago.to_f * 1000).to_i, (10.minutes.from_now.to_f * 1000).to_i)

    observed_at = Time.zone.at(timestamp / 1000.0)
    digest = DeckNiconicoCredential.digest(token)
    record = DeckNiconicoCredential.find_by(sync_token_digest: digest)
    return render json: { error: 'invalid_sync' }, status: 401 unless record&.sync_authorized?(digest)

    record.with_lock do
      return render json: { error: 'invalid_sync' }, status: 401 unless record.sync_authorized?(digest)
      return render json: { error: 'stale_sync' }, status: 409 if record.session_observed_at && record.session_observed_at > observed_at

      DeckNiconicoLikeService.new.verify(secret) unless record.session_secret.present? && record.session_secret == secret
      record.update!(session_secret: secret, session_observed_at: observed_at)
    end
    render json: { connected: true }
  rescue ArgumentError, DeckNiconicoLikeService::InvalidSession
    render json: { error: 'invalid_session' }, status: 422
  rescue DeckNiconicoLikeService::Unavailable
    render json: { error: 'niconico_unavailable' }, status: 502
  end

  def like
    record = DeckNiconicoCredential.find_by(user: current_user)
    secret = record&.session_secret
    return render json: { error: 'not_connected' }, status: 422 if secret.blank?

    DeckNiconicoLikeService.new.like(params[:video_id], secret)
    render json: { liked: true }
  rescue ArgumentError
    render json: { error: 'invalid_video' }, status: 400
  rescue DeckNiconicoLikeService::InvalidSession
    record.with_lock do
      record.update!(session_secret: nil) if record.session_secret == secret
    end
    render json: { error: 'invalid_session' }, status: 422
  rescue DeckNiconicoLikeService::Unavailable
    render json: { error: 'niconico_unavailable' }, status: 502
  end
end
