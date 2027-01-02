# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Deck video metadata' do
  it 'requires authentication' do
    get '/api/web/deck_video_metadata/nico/sm123'

    expect(response).to have_http_status(422)
  end

  context 'with a signed-in user' do
    before { sign_in Fabricate(:user) }

    it 'retrieves the Nico video title' do
      stub_request(:get, 'https://ext.nicovideo.jp/api/getthumbinfo/sm123')
        .to_return(status: 200, body: '<nicovideo_thumb_response><thumb><title>Video title</title></thumb></nicovideo_thumb_response>')

      get '/api/web/deck_video_metadata/nico/sm123'

      expect(response).to have_http_status(200)
      expect(response.parsed_body).to eq('title' => 'Video title')
    end

    it 'retrieves the YouTube video title' do
      stub_request(:get, 'https://www.youtube.com/oembed')
        .with(query: { url: 'https://www.youtube.com/watch?v=abcdefghijk', format: 'json' })
        .to_return(status: 200, body: { title: 'YouTube title' }.to_json)

      get '/api/web/deck_video_metadata/youtube/abcdefghijk'

      expect(response).to have_http_status(200)
      expect(response.parsed_body).to eq('title' => 'YouTube title')
    end

    it 'retrieves the ordered public series and its actual total' do
      data = { nvapi: [{ path: '/v2/series/123', body: { meta: { status: 200 }, data: { detail: { title: 'Series' }, totalCount: 120, items: [{ video: { id: 'sm1', title: 'First' } }, { video: { id: 'sm2', title: 'Second' } }] } } }] }
      stub_request(:get, 'https://www.nicovideo.jp/series/123?page=1')
        .to_return(status: 200, body: "<div data-initial-data='#{ERB::Util.html_escape(data.to_json)}'></div>")

      get '/api/web/deck_video_metadata/series/123'

      expect(response).to have_http_status(200)
      expect(response.parsed_body).to eq('title' => 'Series', 'total' => 120, 'items' => [{ 'id' => 'sm1', 'title' => 'First' }, { 'id' => 'sm2', 'title' => 'Second' }])
    end

    it 'loads later series pages from the canonical URL, including short videos' do
      first = { nvapi: [{ path: '/v2/series/789', query: { page: 1, pageSize: 2 }, body: { meta: { status: 200 }, data: { detail: { title: 'Series' }, totalCount: 3, items: [{ video: { id: 'sm1', title: 'First' } }, { video: { id: 'ss2', title: 'Short' } }] } } }] }
      second = first.deep_dup
      second[:nvapi][0][:query][:page] = 2
      second[:nvapi][0][:body][:data][:items] = [{ video: { id: 'sm3', title: 'Last' } }]

      stub_request(:get, 'https://www.nicovideo.jp/series/789?page=1')
        .to_return(status: 302, headers: { 'Location' => 'https://www.nicovideo.jp/user/42/series/789' })
      stub_request(:get, 'https://www.nicovideo.jp/user/42/series/789')
        .to_return(status: 200, body: "<div data-initial-data='#{ERB::Util.html_escape(first.to_json)}'></div>")
      stub_request(:get, 'https://www.nicovideo.jp/user/42/series/789?page=2')
        .to_return(status: 200, body: "<div data-initial-data='#{ERB::Util.html_escape(second.to_json)}'></div>")

      get '/api/web/deck_video_metadata/series/789'

      expect(response).to have_http_status(200)
      expect(response.parsed_body['total']).to eq(3)
      expect(response.parsed_body['items'].pluck('id')).to eq(%w(sm1 ss2 sm3))
    end

    it 'bypasses the series metadata cache when reloading a series' do
      allow(Rails).to receive(:cache).and_return(ActiveSupport::Cache::MemoryStore.new)
      series = { nvapi: [{ path: '/v2/series/456', body: { meta: { status: 200 }, data: { detail: { title: 'Series' }, totalCount: 1, items: [{ video: { id: 'sm1', title: 'First' } }] } } }] }
      updated = series.deep_dup
      updated[:nvapi][0][:body][:data][:items] << { video: { id: 'ss2', title: 'Short' } }
      updated[:nvapi][0][:body][:data][:totalCount] = 2

      request = stub_request(:get, 'https://www.nicovideo.jp/series/456?page=1')
        .to_return(status: 200, body: "<div data-initial-data='#{ERB::Util.html_escape(series.to_json)}'></div>")
        .then.to_return(status: 200, body: "<div data-initial-data='#{ERB::Util.html_escape(updated.to_json)}'></div>")

      get '/api/web/deck_video_metadata/series/456'
      expect(response.parsed_body['total']).to eq(1)
      get '/api/web/deck_video_metadata/series/456'
      expect(response.parsed_body['total']).to eq(1)
      get '/api/web/deck_video_metadata/series/456', params: { refresh: true }
      expect(response.parsed_body['total']).to eq(2)
      expect(response.parsed_body['items'].pluck('id')).to eq(%w(sm1 ss2))
      expect(request).to have_been_requested.twice
    end

    it 'rejects invalid IDs and handles external errors' do
      get '/api/web/deck_video_metadata/youtube/invalid'
      expect(response).to have_http_status(400)

      stub_request(:get, 'https://ext.nicovideo.jp/api/getthumbinfo/sm456').to_return(status: 403)
      get '/api/web/deck_video_metadata/nico/sm456'
      expect(response).to have_http_status(502)
    end
  end
end
