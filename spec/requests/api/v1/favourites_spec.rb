# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Favourites' do
  include_context 'with API authentication', oauth_scopes: 'read:favourites'

  describe 'GET /api/v1/favourites' do
    subject do
      get '/api/v1/favourites', headers: headers, params: params
    end

    let(:params)      { {} }
    let!(:favourites) { Fabricate.times(2, :favourite, account: user.account) }

    let(:expected_response) do
      favourites.map do |favourite|
        a_hash_including(id: favourite.status.id.to_s, account: a_hash_including(id: favourite.status.account.id.to_s))
      end
    end

    it_behaves_like 'forbidden for wrong scope', 'write'

    it 'returns http success and includes the favourites' do
      subject

      expect(response).to have_http_status(200)
      expect(response.content_type)
        .to start_with('application/json')
      expect(response.parsed_body).to match_array(expected_response)
    end

    context 'with limit param' do
      let(:params) { { limit: 1 } }

      it 'returns only the requested number of favourites and sets pagination headers' do
        subject

        expect(response.parsed_body.size).to eq(params[:limit])
        expect(response)
          .to include_pagination_headers(
            prev: api_v1_favourites_url(limit: params[:limit], min_id: favourites.last.id),
            next: api_v1_favourites_url(limit: params[:limit], max_id: favourites.second.id)
          )
        expect(response.content_type)
          .to start_with('application/json')
      end
    end

    context 'with a limit above the standard maximum' do
      let(:params)      { { limit: 240 } }
      let!(:favourites) { Fabricate.times(41, :favourite, account: user.account) }

      it 'limits the response to 40 favourites and includes pagination headers' do
        subject

        expect(response).to have_http_status(200)
        expect(response.parsed_body).to match_array(expected_response.drop(1))
        expect(response)
          .to include_pagination_headers(
            prev: api_v1_favourites_url(limit: params[:limit], min_id: favourites.last.id),
            next: api_v1_favourites_url(limit: params[:limit], max_id: favourites.second.id)
          )
      end
    end

    context 'with shuffle enabled' do
      let(:seed)        { '0123456789abcdef0123456789abcdef' }
      let(:params)      { { shuffle: true, shuffle_seed: seed, limit: 2 } }
      let!(:favourites) { Fabricate.times(3, :favourite, account: user.account) }

      it 'paginates the complete shuffled set without including favourites added after the shuffle' do
        Fabricate(:favourite)
        ordered = favourites.sort_by { |favourite| [Digest::MD5.hexdigest("#{seed}:#{favourite.id}"), favourite.id] }
        last = ordered.second
        next_params = params.merge(
          shuffle_snapshot: favourites.map(&:id).max,
          shuffle_after: "#{Digest::MD5.hexdigest("#{seed}:#{last.id}")}:#{last.id}"
        )

        subject

        expect(response.parsed_body.pluck(:id)).to eq(ordered.first(2).map { |favourite| favourite.status_id.to_s })
        expect(response).to include_pagination_headers(next: api_v1_favourites_url(next_params))

        Fabricate(:favourite, account: user.account)
        get '/api/v1/favourites', headers: headers, params: next_params

        expect(response.parsed_body.pluck(:id)).to eq([ordered.last.status_id.to_s])
        expect(response.headers['Link']).to be_nil
      end
    end

    context 'without an authorization header' do
      let(:headers) { {} }

      it 'returns http unauthorized' do
        subject

        expect(response).to have_http_status(401)
        expect(response.content_type)
          .to start_with('application/json')
      end
    end
  end
end
