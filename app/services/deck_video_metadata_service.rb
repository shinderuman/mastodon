# frozen_string_literal: true

class DeckVideoMetadataService
  class Unavailable < StandardError; end

  NICO_ID = /\A(?:(?:sm|so|nm)\d+|\d+)\z/
  YOUTUBE_ID = /\A[A-Za-z0-9_-]{11}\z/
  SERIES_ID = /\A\d+\z/

  def call(provider, id)
    raise ArgumentError unless valid?(provider, id)

    Rails.cache.fetch("deck-video-metadata:#{provider}:#{id}", expires_in: provider == 'series' ? 5.minutes : 1.hour) do
      case provider
      when 'nico' then nico_title(id)
      when 'youtube' then youtube_title(id)
      when 'series' then nico_series(id)
      end
    end
  rescue HTTP::Error, SocketError, Mastodon::ValidationError, Mastodon::UnexpectedResponseError, JSON::ParserError, Nokogiri::XML::SyntaxError
    raise Unavailable
  end

  private

  def valid?(provider, id)
    return false unless id.is_a?(String) && id.length <= 30

    case provider
    when 'nico' then NICO_ID.match?(id)
    when 'youtube' then YOUTUBE_ID.match?(id)
    when 'series' then SERIES_ID.match?(id)
    else false
    end
  end

  def fetch(url)
    Request.new(:get, url, read_timeout: 10).add_headers('Accept' => '*/*').perform do |response|
      raise Unavailable unless response.code == 200

      response.body_with_limit(6.megabytes)
    end
  end

  def nico_title(id)
    document = Nokogiri::XML(fetch("https://ext.nicovideo.jp/api/getthumbinfo/#{id}"))
    title = document.at_xpath('/nicovideo_thumb_response/thumb/title')&.text
    raise Unavailable if title.blank?

    { title: title }
  end

  def youtube_title(id)
    url = Addressable::URI.parse('https://www.youtube.com/oembed')
    url.query_values = { url: "https://www.youtube.com/watch?v=#{id}", format: 'json' }
    title = JSON.parse(fetch(url.to_s))['title']
    raise Unavailable unless title.is_a?(String) && title.present?

    { title: title }
  end

  def nico_series(id)
    page = Nokogiri::HTML5(fetch("https://www.nicovideo.jp/series/#{id}?page=1"))
    initial_data = page.at_css('[data-initial-data]')&.[]('data-initial-data')
    raise Unavailable if initial_data.blank?

    entry = Array(JSON.parse(initial_data)['nvapi']).find { |item| item['path'] == "/v2/series/#{id}" }
    data = entry&.dig('body', 'data')
    raise Unavailable unless data.is_a?(Hash) && entry.dig('body', 'meta', 'status') == 200

    items = Array(data['items']).filter_map do |item|
      video = item['video']
      next unless video.is_a?(Hash) && NICO_ID.match?(video['id'].to_s)

      { id: video['id'], title: video['title'].to_s }
    end
    raise Unavailable if items.empty?

    { title: data.dig('detail', 'title').presence || id, total: data['totalCount'] || items.length, items: items }
  end
end
