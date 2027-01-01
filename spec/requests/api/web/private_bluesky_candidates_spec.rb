# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Private Bluesky candidates' do
  let(:owner) { Fabricate(:user) }
  let(:did) { 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax' }
  let!(:candidate) { PrivateBlueskyCandidate.create!(account: owner.account, did: did, handle: 'example.bsky.social') }
  let!(:another) { PrivateBlueskyCandidate.create!(account: owner.account, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ay') }
  let(:path) { '/api/web/private_bluesky/candidates' }

  around do |example|
    ClimateControl.modify PRIVATE_BLUESKY_OWNER: owner.account.username do
      example.run
    end
  end

  it 'does not expose or allow decisions on another account’s candidates' do
    sign_in Fabricate(:user)
    get path
    expect(response).to have_http_status(404)
    get "#{path}/locate", params: { did: did }
    expect(response).to have_http_status(404)
    post "#{path}/#{candidate.id}/approve"
    expect(response).to have_http_status(404)
    expect(candidate.reload.state).to eq('pending')
  end

  context 'as the owner' do
    before { sign_in owner }

    it 'ranks by the rolling seven-day image post count and separates deferred candidates' do
      [1.day.ago, 2.days.ago, 8.days.ago].each_with_index do |date, index|
        candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/#{index}", published_at: date, images: review_images(2))
      end
      another.private_bluesky_candidate_posts.create!(uri: "at://#{another.did}/app.bsky.feed.post/older", published_at: 8.days.ago, images: review_images(5))
      get path, params: { limit: 1 }
      expect(response.parsed_body[:items].first).to include(id: candidate.id.to_s, image_count: 2)
      expect(response.headers['Cache-Control']).to include('no-store')

      post "#{path}/#{candidate.id}/defer"
      expect(response).to have_http_status(200)
      get path, params: { limit: 1 }
      expect(response.parsed_body[:items].first[:id]).to eq(another.id.to_s)
      expect(response.parsed_body[:counts]).to include(pending: 1, deferred: 1)
      get path, params: { state: 'deferred' }
      expect(response.parsed_body[:items].first).to include(id: candidate.id.to_s, image_count: 2)
      expect(candidate.reload.state).to eq('pending')
    end

    it 'locates an account in its current review tab and activity order' do
      candidate.approve!
      another.approve!
      another.private_bluesky_candidate_posts.create!(uri: "at://#{another.did}/app.bsky.feed.post/example", published_at: 1.hour.ago, images: review_images(5))

      get "#{path}/locate", params: { did: did }
      expect(response).to have_http_status(200)
      expect(response.parsed_body).to include(id: candidate.id.to_s, state: 'followed', offset: 1)

      candidate.defer!(3)
      get "#{path}/locate", params: { did: did }
      expect(response.parsed_body).to include(id: candidate.id.to_s, state: 'deferred', offset: 0)

      candidate.exclude!(2)
      get "#{path}/locate", params: { did: did }
      expect(response.parsed_body).to include(id: candidate.id.to_s, state: 'excluded', offset: 0)
    end

    it 'resumes the saved account in its current position or clamps a stale offset after reclassification' do
      candidate.exclude!(2)
      another.exclude!(2)
      another.private_bluesky_candidate_posts.create!(uri: "at://#{another.did}/app.bsky.feed.post/example", published_at: 1.hour.ago, images: review_images(5))

      get path, params: { state: 'excluded', tier: 2, resume_id: candidate.id, offset: 0, limit: 1 }
      expect(response).to have_http_status(200)
      expect(response.parsed_body).to include(offset: 1, total: 2, items: [a_hash_including(id: candidate.id.to_s)])

      candidate.defer!(3)
      get path, params: { state: 'excluded', tier: 2, resume_id: candidate.id, offset: 1, limit: 1 }
      expect(response.parsed_body).to include(offset: 0, total: 1, items: [a_hash_including(id: another.id.to_s)])
    end

    it 'includes sample images on request for every review tab and omits them for lists' do
      %w(pending deferred followed excluded).each_with_index do |view, index|
        candidate = PrivateBlueskyCandidate.create!(account: owner.account, did: "did:plc:candidate#{index}", state: view == 'deferred' ? 'pending' : view, deferred_at: view == 'deferred' ? Time.current : nil)
        candidate.private_bluesky_candidate_posts.create!(uri: "at://#{candidate.did}/app.bsky.feed.post/example", published_at: 1.hour.ago, images: review_images(view == 'pending' ? 5 : 1))

        get path, params: { state: view, candidate_id: candidate.id, include_posts: true, limit: 1 }

        expect(response).to have_http_status(200)
        expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, image_count: 1, posts: [a_hash_including(uri: candidate.private_bluesky_candidate_posts.sole.uri)])

        get path, params: { state: view, include_posts: false }

        expect(response).to have_http_status(200)
        expect(response.parsed_body[:items]).to include(a_hash_including(id: candidate.id.to_s, posts: []))
      end
    end

    it 'keeps undisplayed candidates until five review images are available' do
      get path
      expect(response.parsed_body[:items]).to be_empty
      expect(response.parsed_body[:counts][:pending]).to eq(0)

      candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/four", published_at: 9.days.ago, images: review_images(4))
      get path
      expect(response.parsed_body[:items]).to be_empty

      candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/one", published_at: 8.days.ago, images: review_images(1))
      get path
      expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, image_count: 0)
      expect(response.parsed_body[:counts][:pending]).to eq(1)
      expect(another.reload.state).to eq('pending')
    end

    it 'counts and displays review images matching the current column tags' do
      Web::Setting.create!(user: owner, data: { 'columns' => [{ 'id' => 'HASHTAG', 'params' => { 'id' => 'StabilityAI', 'tags' => { 'any' => [{ 'value' => 'AI絵' }], 'none' => [{ 'value' => 'cats' }] } } }] })
      candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/matching", published_at: 1.day.ago, images: review_images(5), tags: ['ai絵'])
      candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/excluded", published_at: 1.hour.ago, images: review_images(5), tags: %w(ai絵 cats))
      another.private_bluesky_candidate_posts.create!(uri: "at://#{another.did}/app.bsky.feed.post/other", published_at: 1.hour.ago, images: review_images(5), tags: ['aiイラスト'])

      get path, params: { include_posts: true }
      expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, image_count: 1, posts: [a_hash_including(uri: "at://#{did}/app.bsky.feed.post/matching")])
      expect(response.parsed_body[:counts][:pending]).to eq(1)
    end

    it 'reclassifies followed and excluded accounts directly into any tier' do
      post "#{path}/#{candidate.id}/approve"
      post "#{path}/#{candidate.id}/defer", params: { tier: 3 }
      expect(candidate.reload).to have_attributes(state: 'pending', review_tier: 3)
      expect(PrivateBlueskySource.find_by!(account: owner.account, did: did)).not_to be_active

      post "#{path}/#{candidate.id}/exclude", params: { tier: 1 }
      get path, params: { state: 'excluded', tier: 1 }
      expect(response.parsed_body[:items].sole).to include(id: candidate.id.to_s, review_tier: 1)
      expect(response.parsed_body[:tier_counts][:excluded]).to include('1': 1, '2': 0, '3': 0)
      get path, params: { state: 'excluded', tier: 3 }
      expect(response.parsed_body[:items]).to be_empty

      post "#{path}/#{candidate.id}/approve"
      expect(candidate.reload).to have_attributes(state: 'followed', review_tier: nil)
      expect(PrivateBlueskySource.find_by!(account: owner.account, did: did)).to be_active
    end

    it 'displays more than six stored review posts without fetching remote data' do
      8.times do |index|
        candidate.private_bluesky_candidate_posts.create!(uri: "at://#{did}/app.bsky.feed.post/#{index}", published_at: 1.hour.ago, images: [{ url: 'https://cdn.bsky.app/full/example', preview: 'https://cdn.bsky.app/thumb/example' }])
      end
      get path, params: { candidate_id: candidate.id, include_posts: true }
      expect(response.parsed_body[:items].sole[:posts].size).to eq(8)
    end

    it 'starts local import only after approval and preserves the source on exclusion' do
      expect { post "#{path}/#{candidate.id}/approve" }.to change(PrivateBlueskySource, :count).by(1)
      expect(response).to have_http_status(200)
      expect(candidate.reload.state).to eq('followed')
      source = PrivateBlueskySource.find_by!(account: owner.account, did: did)
      expect(source).to have_attributes(active: true, backfill_complete: true)
      expect(source.import_since).to be_within(1.second).of(7.days.ago)

      post "#{path}/#{candidate.id}/exclude"
      expect(response).to have_http_status(200)
      expect(candidate.reload.state).to eq('excluded')
      expect(source.reload.active?).to be(false)
      post "#{path}/#{candidate.id}/restore"
      expect(candidate.reload.state).to eq('pending')
      expect(candidate.deferred_at).to be_present
      expect(source.reload.active?).to be(false)
    end
  end

  def review_images(count)
    Array.new(count) do |index|
      { url: "https://cdn.bsky.app/full/#{index}", preview: "https://cdn.bsky.app/thumb/#{index}" }
    end
  end
end
