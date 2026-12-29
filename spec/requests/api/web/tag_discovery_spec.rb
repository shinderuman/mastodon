# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Tag discovery settings' do
  let(:owner) { Fabricate(:admin_user) }
  let(:following_user) { Fabricate(:user, account_attributes: { username: 'follow_bot' }) }
  let(:column_uuid) { 'a0c43a24-1644-4eee-9dc6-7ce7011422b7' }
  let(:path) { "/api/web/tag_discovery/#{column_uuid}" }
  let(:settings) do
    {
      enabled: true,
      follow_account: following_user.account.username,
      interval_minutes: 10,
      only_media: true,
      japanese_only: true,
      tag_mode: 'column',
      custom_tags: [],
      hosts: ['fedibird.com', 'neko.blue'],
    }
  end

  before do
    Web::Setting.create!(user: owner, data: { columns: [{ uuid: column_uuid, id: 'HASHTAG', params: { id: 'StabilityAI', tags: { any: [{ value: 'AIイラスト' }] } } }] })
  end

  it 'does not expose settings to another ordinary account' do
    sign_in Fabricate(:user)
    get path

    expect(response).to have_http_status(404)
  end

  context 'as the administrator' do
    before { sign_in owner }

    it 'displays defaults without starting discovery' do
      get path

      expect(response).to have_http_status(200)
      expect(response.parsed_body[:saved]).to be false
      expect(response.parsed_body[:sources].pluck(:host)).to eq(TagDiscoveryConfig::DEFAULT_HOSTS)
      expect(TagDiscoveryConfig.count).to eq(0)
    end

    it 'detects the API type when saving server addresses' do
      stub_request(:get, 'https://fedibird.com/api/v2/instance').to_return(status: 200, body: { version: '4.6.0', domain: 'fedibird.com' }.to_json)
      stub_request(:get, 'https://fedibird.com/api/v1/timelines/tag/stabilityai').with(query: { limit: 1, only_media: false }).to_return(status: 200, body: '[]')
      stub_request(:get, 'https://neko.blue/api/v2/instance').to_return(status: 404)
      stub_request(:get, 'https://neko.blue/api/v1/instance').to_return(status: 404)
      stub_request(:post, 'https://neko.blue/api/meta').to_return(status: 200, body: { version: '2026.12.0', name: 'neko.blue' }.to_json)
      stub_request(:post, 'https://neko.blue/api/notes/search-by-tag').to_return(status: 200, body: '[]')

      expect { put path, params: settings, as: :json }.to change(TagDiscoveryConfig, :count).by(1)
      expect(response).to have_http_status(200)

      config = TagDiscoveryConfig.find_by!(owner: owner.account)
      expect(config.follow_account).to eq(following_user.account)
      expect(config.tag_discovery_sources.pluck(:host, :kind)).to contain_exactly(['fedibird.com', 'mastodon'], ['neko.blue', 'misskey'])
      expect(response.parsed_body[:sources].first).not_to have_key(:kind)
      expect(config.tag_conditions[:any]).to eq(%w(stabilityai aiイラスト))
    end

    it 'rejects invalid server URLs' do
      post "#{path}/probe", params: { host: 'https://neko.blue/api/meta' }
      expect(response).to have_http_status(422)
    end
  end
end
