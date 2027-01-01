# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Private Bluesky reader' do
  let(:owner) { Fabricate(:user) }
  let(:did) { 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax' }
  let!(:source) { PrivateBlueskySource.create!(account: owner.account, did: did, handle: 'example.bsky.social') }
  let!(:external_post) do
    source.private_bluesky_posts.create!(uri: "at://#{did}/app.bsky.feed.post/abc", cid: 'cid', text: '<private text>', ai_illustration_tagged: true, source_url: "https://bsky.app/profile/#{did}/post/abc", published_at: 1.hour.ago)
  end

  around do |example|
    ClimateControl.modify PRIVATE_BLUESKY_OWNER: owner.account.username do
      example.run
    end
  end

  it 'requires authentication and does not return a private post' do
    get '/api/web/private_bluesky/posts'

    expect(response).to have_http_status(422)
    expect(response.body).not_to include(external_post.text)
  end

  it 'does not allow another signed-in account to access the private feed' do
    sign_in Fabricate(:user)
    get '/api/web/private_bluesky/posts'

    expect(response).to have_http_status(404)
    expect(response.body).not_to include(external_post.text)
  end

  it 'does not allow another account to register a source' do
    sign_in Fabricate(:user)
    post '/api/web/private_bluesky/sources', params: { handle: 'example.bsky.social' }

    expect(response).to have_http_status(404)
  end

  context 'as the owner' do
    before { sign_in owner }

    it 'registers an account from a Bluesky handle and reactivates it after removal' do
      handle = 'example.bsky.social'
      stub_request(:get, 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile')
        .with(query: { actor: handle })
        .to_return(status: 200, body: { did: did, handle: handle, displayName: 'Example' }.to_json)

      external_post.update!(favourited_at: Time.current)
      delete "/api/web/private_bluesky/sources/#{source.id}"
      expect(response).to have_http_status(200)
      expect(source.reload.active?).to be(false)

      get '/api/web/private_bluesky/posts'
      expect(response.parsed_body[:statuses]).to be_empty

      get '/api/web/private_bluesky/favourites'
      expect(response.parsed_body.pluck(:id)).to include(external_post.virtual_id)

      expect do
        post '/api/web/private_bluesky/sources', params: { handle: "https://bsky.app/profile/#{handle}" }
      end.not_to change(PrivateBlueskySource, :count)
      expect(response).to have_http_status(200)
      expect(source.reload.active?).to be(true)
      expect(response.parsed_body.pluck(:handle)).to eq([handle])
    end

    it 'returns the newly followed candidate when adding a profile from the management screen' do
      handle = 'newartist.bsky.social'
      new_did = 'did:plc:mfnlko5bbxt7f4rqd2f5b3ay'
      stub_request(:get, 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile')
        .with(query: { actor: new_did })
        .to_return(status: 200, body: { did: new_did, handle: handle, displayName: 'New artist' }.to_json)

      post '/api/web/private_bluesky/sources', params: { handle: "https://bsky.app/profile/#{new_did.gsub(':', '%3A')}", include_candidate: true }

      expect(response).to have_http_status(200)
      added = PrivateBlueskyCandidate.find_by!(account: owner.account, did: new_did)
      expect(added.state).to eq('followed')
      expect(response.parsed_body).to include(candidate_id: added.id.to_s, sources: array_including(a_hash_including(handle: handle)))
    end

    it 'allows the Bluesky image CDN in the owner web interface' do
      get '/deck/public'

      expect(response.headers['Content-Security-Policy'].split(';').find { |part| part.strip.start_with?('img-src') }).to include('https://cdn.bsky.app')
    end

    it 'pauses synchronization while the feed is disabled' do
      Web::Setting.create!(user: owner, data: { 'privateBlueskyEnabled' => false })

      expect(PrivateBlueskyFeed.sync_enabled?(owner.account)).to be(false)
    end

    it 'serves the private feed with a non-cacheable response' do
      get '/api/web/private_bluesky/posts'

      expect(response).to have_http_status(200)
      expect(response.headers['Cache-Control']).to include('no-store')
      expect(response.parsed_body[:statuses].pluck(:id)).to eq([external_post.virtual_id])
      expect(response.parsed_body[:statuses].first[:content]).to include('&lt;private text&gt;')
    end

    it 'orders the timeline by receipt and returns every new post even if its publication date is older' do
      get '/api/web/private_bluesky/posts', params: { limit: 1 }
      latest_id = response.parsed_body[:latest_id]
      expect(response.parsed_body).to include(latest_id: external_post.id.to_s, arrivals: [])

      incoming = (1..2).map do |index|
        source.private_bluesky_posts.create!(uri: "at://#{did}/app.bsky.feed.post/delayed#{index}", cid: "cid#{index}", ai_illustration_tagged: true, source_url: "https://bsky.app/profile/#{did}/post/delayed#{index}", published_at: 1.day.ago)
      end

      get '/api/web/private_bluesky/posts', params: { since_id: latest_id, limit: 1 }
      expect(response.parsed_body).to include(arrivals: [incoming.first.virtual_id], more_arrivals: true)
      expect(response.parsed_body[:statuses].pluck(:id)).to eq([incoming.first.virtual_id])

      get '/api/web/private_bluesky/posts', params: { since_id: response.parsed_body[:latest_id], limit: 1 }
      expect(response.parsed_body).to include(arrivals: [incoming.last.virtual_id], more_arrivals: false)

      get '/api/web/private_bluesky/posts', params: { limit: 2 }
      expect(response.parsed_body[:statuses].pluck(:id)).to eq(incoming.reverse.map(&:virtual_id))
      expect(response.parsed_body[:statuses].first[:private_bluesky_received_at]).to eq(incoming.last.created_at.iso8601(6))
      expect(response.parsed_body[:arrivals]).to be_empty

      get '/api/web/private_bluesky/posts', params: { cursor: response.parsed_body[:next_cursor], limit: 2 }
      expect(response.parsed_body[:statuses].pluck(:id)).to eq([external_post.virtual_id])
      expect(response.parsed_body[:arrivals]).to be_empty
    end

    it 'excludes pre-existing untagged posts from the feed while preserving saved posts' do
      external_post.update!(ai_illustration_tagged: false, favourited_at: Time.current)
      get '/api/web/private_bluesky/posts'
      expect(response.parsed_body[:statuses]).to be_empty
      get '/api/web/private_bluesky/favourites'
      expect(response.parsed_body.pluck(:id)).to include(external_post.virtual_id)
    end

    it 'hides an individual post from the timeline without deleting the favourite and restores it explicitly' do
      external_post.update!(favourited_at: Time.current)
      post "/api/web/private_bluesky/posts/#{external_post.id}/hide"
      expect(response).to have_http_status(200)
      expect(external_post.reload.hidden_at).to be_present
      get '/api/web/private_bluesky/posts'
      expect(response.parsed_body[:statuses]).to be_empty
      get '/api/web/private_bluesky/favourites'
      expect(response.parsed_body.pluck(:id)).to include(external_post.virtual_id)
      get '/api/web/private_bluesky/hidden'
      expect(response.parsed_body[:items].pluck(:id)).to include(external_post.virtual_id)
      post "/api/web/private_bluesky/posts/#{external_post.id}/unhide"
      expect(external_post.reload.hidden_at).to be_nil
      get '/api/web/private_bluesky/posts'
      expect(response.parsed_body[:statuses].pluck(:id)).to include(external_post.virtual_id)
    end

    it 'provides an image preview for a hidden post without exposing sensitive images in the management list' do
      preview = 'https://cdn.bsky.app/thumb/example'
      external_post.private_bluesky_media.create!(remote_url: 'https://cdn.bsky.app/full/example', preview_url: preview, position: 0)
      external_post.update!(hidden_at: Time.current)

      get '/api/web/private_bluesky/hidden'
      expect(response.parsed_body[:items].sole).to include(id: external_post.virtual_id, preview_url: preview, sensitive: false)

      external_post.update!(sensitive: true)
      get '/api/web/private_bluesky/hidden'
      expect(response.parsed_body[:items].sole).to include(preview_url: nil, sensitive: true)
    end

    it 'stores and removes a local favourite without creating a Mastodon status' do
      expect do
        post "/api/web/private_bluesky/posts/#{external_post.id}/favourite"
      end.not_to change(Status, :count)

      expect(response).to have_http_status(200)
      expect(external_post.reload.favourited_at).to be_present

      post "/api/web/private_bluesky/posts/#{external_post.id}/unfavourite"
      expect(response).to have_http_status(200)
      expect(external_post.reload.favourited_at).to be_nil
    end

    it 'paginates native and private favourites in a single shuffled sequence' do
      favourite = Fabricate(:favourite, account: owner.account)
      external_post.update!(favourited_at: Time.current)

      get '/api/web/private_bluesky/favourites', params: { shuffle: true, limit: 1 }
      expect(response).to have_http_status(200)
      first_ids = response.parsed_body.pluck(:id)
      next_url = response.headers['Link'][/<([^>]+)>/, 1]
      get URI.parse(next_url).request_uri

      expect(response).to have_http_status(200)
      expect(first_ids + response.parsed_body.pluck(:id)).to match_array([favourite.status_id.to_s, external_post.virtual_id])
    end
  end
end
