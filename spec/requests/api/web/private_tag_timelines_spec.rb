# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Private tag timelines' do
  let(:owner) { Fabricate(:admin_user) }
  let(:following_user) { Fabricate(:user) }
  let(:author) { Fabricate(:account, domain: 'example.com') }
  let(:tag) { Fabricate(:tag, name: 'stabilityai') }
  let(:uuid) { 'tag-column' }
  let(:path) { "/api/web/tag_timelines/#{uuid}/stabilityai" }
  let!(:public_post) { Fabricate(:status, account: author, tags: [tag], visibility: :public) }
  let!(:unlisted_post) { Fabricate(:status, account: author, tags: [tag], visibility: :unlisted) }
  let!(:private_post) { Fabricate(:status, account: author, tags: [tag], visibility: :private) }
  let!(:direct_post) { Fabricate(:status, account: author, tags: [tag], visibility: :direct) }
  let!(:unfollowed_post) { Fabricate(:status, tags: [tag], visibility: :private) }

  before do
    Web::Setting.create!(user: owner, data: { columns: [{ uuid: uuid, id: 'HASHTAG', params: { id: 'stabilityai' } }] })
    TagDiscoveryConfig.create!(owner: owner.account, follow_account: following_user.account, column_uuid: uuid)
    following_user.account.follow!(author)
  end

  it 'rejects another signed-in account' do
    sign_in Fabricate(:user)
    get path, params: { include_unlisted: true, include_followers: true }
    expect(response).to have_http_status(404)
  end

  it 'keeps pagination headers bounded when numerous tags are selected' do
    sign_in owner
    long_tags = Array.new(15) { |index| "#{'あ' * 100}#{index}" }
    get path, params: { include_unlisted: true, include_followers: true, any: long_tags, none: long_tags, limit: 1 }

    expect(response).to have_http_status(200)
    expect(response.headers.fetch('Link').bytesize).to be < 1024
    expect(response.headers['Link']).to include('include_unlisted=true', 'include_followers=true')
  end

  it 'only extends the owner session timeline with the configured follow account' do
    sign_in owner
    get path, params: { include_unlisted: true, include_followers: true }
    expect(response).to have_http_status(200)
    expect(response.parsed_body.pluck(:id)).to contain_exactly(public_post.id.to_s, unlisted_post.id.to_s, private_post.id.to_s)
    expect(response.headers['Cache-Control']).to include('no-store')

    get '/api/v1/timelines/tag/stabilityai', params: { include_unlisted: true, include_followers: true }
    expect(response.parsed_body.pluck(:id)).to eq([public_post.id.to_s])

    following_user.account.unfollow!(author)
    get path, params: { include_unlisted: true, include_followers: true }
    expect(response.parsed_body.pluck(:id)).to contain_exactly(public_post.id.to_s, unlisted_post.id.to_s)
  end
end
