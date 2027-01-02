# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Deck Niconico credentials' do
  let(:user) { Fabricate(:user) }
  let(:secret) { 'user_session_test_fixture' }
  let(:token) { 'a' * 64 }
  let(:endpoint) { 'https://nvapi.nicovideo.jp/v1/users/me/likes' }
  let(:record) { DeckNiconicoCredential.create!(user: user, sync_token_digest: DeckNiconicoCredential.digest(token)) }

  def verify_session(status: 200, session: secret)
    stub_request(:get, endpoint).with(query: { pageSize: 1 }, headers: { 'Cookie' => "user_session=#{session}" })
      .to_return(status: status, body: { meta: { status: status } }.to_json)
  end

  def sync(session: secret, key: token, observed_at: Time.current)
    post '/api/web/deck_niconico/sync', params: { sync_token: key, session_secret: session, observed_at: (observed_at.to_f * 1000).to_i }, as: :json
  end

  it 'requires a Mastodon login to like' do
    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response).to have_http_status(422)
  end

  it 'accepts automatic synchronization using only the dedicated key and encrypts the session' do
    record
    verification = verify_session
    sync
    expect(response.parsed_body).to eq('connected' => true)
    expect(record.reload.session_secret).to eq(secret)
    expect(record.ciphertext_for(:session_secret)).to_not include(secret)

    sync
    expect(response.parsed_body).to eq('connected' => true)
    expect(verification).to have_been_requested.once
  end

  it 'rejects unknown keys and unsuccessful authentication without storing a session' do
    record
    verification = verify_session(status: 401)
    sync(key: 'b' * 64)
    expect(response).to have_http_status(401)
    expect(verification).to_not have_been_requested
    sync
    expect(response).to have_http_status(422)
    expect(record.reload.session_secret).to be_nil
  end

  it 'updates the session on change and rejects older observations from other tabs' do
    record
    first = verify_session
    second_secret = 'user_session_second_fixture'
    verify_session(session: second_secret)
    sync(observed_at: 1.minute.ago)
    sync(session: second_secret)
    expect(response.parsed_body).to eq('connected' => true)
    sync(observed_at: 30.seconds.ago)
    expect(response).to have_http_status(409)
    expect(record.reload.session_secret).to eq(second_secret)
    expect(first).to have_been_requested.once
  end

  it 'registers a like only for the authenticated account and invalidates an expired session' do
    record.update!(session_secret: secret)
    sign_in user
    request = stub_request(:post, "#{endpoint}/items")
      .with(query: { videoId: 'sm123' }, headers: { 'Cookie' => "user_session=#{secret}" })
      .to_return(status: 201, body: { meta: { status: 201 } }.to_json)
      .then.to_return(status: 401)

    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('liked' => true)
    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('error' => 'invalid_session')
    expect(record.reload.session_secret).to be_nil

    post '/api/web/deck_niconico/like', params: { video_id: 'sm123' }
    expect(response.parsed_body).to eq('error' => 'not_connected')
    expect(request).to have_been_requested.twice
  end
end
