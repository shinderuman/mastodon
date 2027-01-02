# frozen_string_literal: true

class DeckNiconicoCredential < ApplicationRecord
  encrypts :session_secret

  belongs_to :user

  def sync_authorized?(digest)
    sync_token_digest == digest && user.functional?
  end

  def self.digest(token)
    Digest::SHA256.hexdigest(token)
  end
end
