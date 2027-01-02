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

    it 'rejects invalid IDs and handles external errors' do
      get '/api/web/deck_video_metadata/youtube/invalid'
      expect(response).to have_http_status(400)

      stub_request(:get, 'https://ext.nicovideo.jp/api/getthumbinfo/sm456').to_return(status: 403)
      get '/api/web/deck_video_metadata/nico/sm456'
      expect(response).to have_http_status(502)
    end
  end
end
