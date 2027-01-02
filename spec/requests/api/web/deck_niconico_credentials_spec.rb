# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Deck Niconico credentials' do
  let(:user) { Fabricate(:user) }
  let(:secret) { 'user_session_test_fixture' }
  let(:endpoint) { 'https://nvapi.nicovideo.jp/v1/users/me/likes' }

  def verify_session(status: 200)
    stub_request(:get, endpoint).with(query: { pageSize: 1 }, headers: { 'Cookie' => "user_session=#{secret}" })
      .to_return(status: status, body: { meta: { status: status } }.to_json)
  end

  def pair
    sign_in user
    post '/api/web/deck_niconico/pair'
    expect(response).to have_http_status(200)
    token = response.parsed_body.fetch('pairing_token')
    sign_out user
    token
  end

  it 'requires a Mastodon login to issue a pairing token or like' do
    post '/api/web/deck_niconico/pair'
    expect(response).to have_http_status(422)
    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response).to have_http_status(422)
  end

  it 'validates and consumes a one-time pairing token and encrypts the session' do
    token = pair
    verification = verify_session
    post '/api/web/deck_niconico/connect', params: { pairing_token: token, session_secret: secret }
    expect(response.parsed_body).to eq('connected' => true)
    record = DeckNiconicoCredential.find_by!(user: user)
    expect(record.session_secret).to eq(secret)
    expect(record.ciphertext_for(:session_secret)).to_not include(secret)
    expect(record.pairing_token_digest).to be_nil

    post '/api/web/deck_niconico/connect', params: { pairing_token: token, session_secret: secret }
    expect(response).to have_http_status(410)
    expect(verification).to have_been_requested.once

    sign_in user
    get '/api/web/deck_niconico'
    expect(response.parsed_body).to eq('connected' => true)
  end

  it 'rejects expired tokens and failed verification without storing the session' do
    token = pair
    verify_session(status: 401)
    post '/api/web/deck_niconico/connect', params: { pairing_token: token, session_secret: secret }
    expect(response).to have_http_status(422)
    record = DeckNiconicoCredential.find_by!(user: user)
    expect(record.session_secret).to be_nil
    record.update!(pairing_expires_at: 1.minute.ago)

    post '/api/web/deck_niconico/connect', params: { pairing_token: token, session_secret: secret }
    expect(response).to have_http_status(410)
  end

  it 'registers a like only for the authenticated account and invalidates an expired session' do
    DeckNiconicoCredential.create!(user: user, session_secret: secret)
    sign_in user
    request = stub_request(:post, "#{endpoint}/items")
      .with(query: { videoId: 'sm123' }, headers: { 'Cookie' => "user_session=#{secret}" })
      .to_return(status: 201, body: { meta: { status: 201 } }.to_json)
      .then.to_return(status: 401)

    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('liked' => true)
    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('error' => 'invalid_session')
    expect(DeckNiconicoCredential.find_by!(user: user).session_secret).to be_nil

    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('error' => 'not_connected')
    expect(request).to have_been_requested.twice
  end

  it 'disconnects and revokes any outstanding pairing token' do
    record = DeckNiconicoCredential.create!(user: user, session_secret: secret)
    token = record.issue_pairing_token!
    sign_in user
    delete '/api/web/deck_niconico'
    expect(response.parsed_body).to eq('connected' => false)
    expect(record.reload.session_secret).to be_nil
    sign_out user
    post '/api/web/deck_niconico/connect', params: { pairing_token: token, session_secret: secret }
    expect(response).to have_http_status(410)
  end
end
