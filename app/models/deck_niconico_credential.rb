# frozen_string_literal: true

class DeckNiconicoCredential < ApplicationRecord
  encrypts :session_secret

  belongs_to :user

  def issue_pairing_token!
    token = SecureRandom.hex(32)
    with_lock do
      update!(pairing_token_digest: self.class.digest(token), pairing_expires_at: 5.minutes.from_now)
    end
    token
  end

  def pairing_valid?(digest)
    pairing_token_digest == digest && pairing_expires_at&.future? && user.functional?
  end

  def self.digest(token)
    Digest::SHA256.hexdigest(token)
  end
end
