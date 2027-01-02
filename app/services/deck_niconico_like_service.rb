# frozen_string_literal: true

class DeckNiconicoLikeService
  class InvalidSession < StandardError; end
  class Unavailable < StandardError; end

  ENDPOINT = 'https://nvapi.nicovideo.jp/v1/users/me/likes'
  SESSION_FORMAT = /\A[A-Za-z0-9_.%+\-=]{1,2048}\z/

  def verify(session_secret)
    call(:get, ENDPOINT, { pageSize: 1 }, session_secret)
  end

  def like(video_id, session_secret)
    raise ArgumentError unless video_id.is_a?(String) && video_id.length <= 30 && DeckVideoMetadataService::NICO_ID.match?(video_id)

    call(:post, "#{ENDPOINT}/items", { videoId: video_id }, session_secret)
  end

  private

  def call(method, endpoint, query, session_secret)
    raise ArgumentError unless session_secret.is_a?(String) && SESSION_FORMAT.match?(session_secret)

    url = Addressable::URI.parse(endpoint)
    url.query_values = query
    Request.new(method, url.to_s, follow: false).add_headers(
      'Accept' => 'application/json',
      'Cookie' => "user_session=#{session_secret}",
      'X-Frontend-Id' => '6',
      'X-Frontend-Version' => '0',
      'X-Request-With' => 'https://www.nicovideo.jp'
    ).perform do |response|
      raise InvalidSession if response.code == 401
      raise Unavailable unless response.code.between?(200, 299)
      next if response.code == 204

      meta = JSON.parse(response.body_with_limit(2.megabytes))['meta']
      raise Unavailable unless meta.is_a?(Hash) && meta['status'].is_a?(Integer) && meta['status'].between?(200, 299)
    end
  rescue HTTP::Error, SocketError, Mastodon::ValidationError, Mastodon::UnexpectedResponseError, JSON::ParserError
    raise Unavailable
  end
end
