# frozen_string_literal: true

class Api::Web::DeckNiconicoCredentialsController < Api::Web::BaseController
  before_action :require_user!, except: :connect
  skip_before_action :require_authenticated_user!, only: :connect
  skip_forgery_protection only: :connect

  def show
    render json: { connected: credential&.session_secret.present? }
  end

  def pair
    record = DeckNiconicoCredential.create_or_find_by!(user: current_user)
    token = record.issue_pairing_token!
    response.headers['Cache-Control'] = 'no-store'
    render json: { pairing_token: token }
  end

  def connect
    token = params[:pairing_token]
    secret = params[:session_secret]
    return render json: { error: 'invalid_pairing' }, status: 400 unless token.is_a?(String) && token.match?(/\A[0-9a-f]{64}\z/)

    digest = DeckNiconicoCredential.digest(token)
    record = DeckNiconicoCredential.find_by(pairing_token_digest: digest)
    return render json: { error: 'invalid_pairing' }, status: 410 unless record&.pairing_valid?(digest)

    DeckNiconicoLikeService.new.verify(secret)
    record.with_lock do
      return render json: { error: 'invalid_pairing' }, status: 410 unless record.pairing_valid?(digest)

      record.update!(session_secret: secret, pairing_token_digest: nil, pairing_expires_at: nil)
    end
    render json: { connected: true }
  rescue ArgumentError, DeckNiconicoLikeService::InvalidSession
    render json: { error: 'invalid_session' }, status: 422
  rescue DeckNiconicoLikeService::Unavailable
    render json: { error: 'niconico_unavailable' }, status: 502
  end

  def disconnect
    record = credential
    record&.with_lock do
      record.update!(session_secret: nil, pairing_token_digest: nil, pairing_expires_at: nil)
    end
    render json: { connected: false }
  end

  def like
    record = credential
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

  private

  def credential
    DeckNiconicoCredential.find_by(user: current_user)
  end
end
