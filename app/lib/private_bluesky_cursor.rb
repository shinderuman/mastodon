# frozen_string_literal: true

module PrivateBlueskyCursor
  module_function

  def encode(account, purpose, data)
    verifier.generate(data.merge('account_id' => account.id), purpose: purpose)
  end

  def decode(account, purpose, token)
    return {} unless token.present?
    raise Mastodon::InvalidParameterError, 'Invalid private feed cursor' unless token.is_a?(String)

    data = verifier.verified(token, purpose: purpose)
    raise Mastodon::InvalidParameterError, 'Invalid private feed cursor' unless data.is_a?(Hash) && data['account_id'] == account.id

    data
  end

  def verifier
    Rails.application.message_verifier('private_bluesky_feed')
  end
end
