# frozen_string_literal: true

class TagDiscoveryScanService < BaseService
  def call(config)
    @config = config
    @conditions = config.tag_conditions
    return unless @conditions && @conditions[:any].present?

    @allowed_hosts = config.tag_discovery_sources.pluck(:host)
    @language_cache = {}
    @signature = Digest::SHA256.hexdigest([@conditions, config.only_media?, config.japanese_only?].to_json)
    config.tag_discovery_sources.find_each { |source| scan_source(source) }
  end

  private

  def scan_source(source)
    endpoint = TagDiscoveryEndpoint.new(source.host, kind: source.kind)
    cursors = source.cursors['signature'] == @signature ? source.cursors.fetch('tags', {}) : {}
    searches = if endpoint.kind == 'misskey'
                 # A single OR query prevents repeated searches from exhausting the server's request limit.
                 { 'combined' => @conditions[:any].map { |tag| ([tag] + @conditions[:all]).uniq } }
               else
                 @conditions[:any].index_with { |tag| tag }
               end
    cursors = cursors.slice(*searches.keys)
    limit = endpoint.kind == 'misskey' ? 100 : TagDiscoveryEndpoint::POST_LIMIT
    error = nil
    searches.each do |key, query|
      posts = endpoint.posts(query, cursor: cursors[key], only_media: @config.only_media?, limit: limit)
      posts.each { |entry| discover(endpoint, entry) }
      # Mastodon IDs are decimal strings and Misskey IDs are lexically ordered.
      latest = endpoint.kind == 'mastodon' ? posts.pluck('id').max_by(&:to_i) : posts.pluck('id').max
      cursors[key] = latest if latest.present?
      source.update!(cursors: { 'signature' => @signature, 'tags' => cursors })
    rescue Mastodon::ValidationError, Mastodon::UnexpectedResponseError, *Mastodon::HTTP_CONNECTION_ERRORS => e
      error = e.is_a?(Mastodon::UnexpectedResponseError) && e.response ? "HTTP #{e.response.code}" : e.class.name
      Rails.logger.warn("Tag discovery #{source.host}: #{error}")
      break
    end
    source.update!(last_error: error)
  end

  def discover(endpoint, entry)
    return unless entry['visibility'] == 'public' && eligible_post?(endpoint, entry)

    acct = account_handle(endpoint, entry)
    return if acct.blank?

    record = @config.accounts_for_following.find_by(acct: acct)
    # A recorded follow or exclusion applies across all of the owner's columns.
    if record
      if record.state == 'pending' && !record.excluded? && ((record.tag_discovery_config_id == @config.id && !@allowed_hosts.include?(record.source_host)) || (record.tag_discovery_config_id != @config.id && !record.tag_discovery_config.runnable?))
        record.update!(tag_discovery_config: @config, source_host: endpoint.host)
      end
      return
    end

    return if @config.japanese_only? && !japanese_account?(endpoint, entry, acct)

    @config.accounts_for_following.create_or_find_by!(acct: acct) do |candidate|
      candidate.tag_discovery_config = @config
      candidate.source_host = endpoint.host
    end
  end

  def eligible_post?(endpoint, entry)
    if endpoint.kind == 'mastodon'
      return false if entry['reblog'].present?
      return false if @config.only_media? && Array(entry['media_attachments']).none? { |media| media['type'] == 'image' }

      tags = TagDiscoveryConfig.normalize_tags(Array(entry['tags']).filter_map { |tag| tag['name'] })
    else
      return false if entry['renoteId'].present? || entry['localOnly'] == true
      return false if @config.only_media? && Array(entry['files']).none? { |media| media['type'].to_s.start_with?('image/') }

      tags = TagDiscoveryConfig.normalize_tags(entry['tags'])
    end

    (tags & @conditions[:any]).present? && (@conditions[:all] - tags).empty? && (tags & @conditions[:none]).empty?
  end

  def account_handle(endpoint, entry)
    handle = if endpoint.kind == 'mastodon'
               entry.dig('account', 'acct').to_s
             else
               user = entry['user'] || {}
               return if user['username'].blank?

               [user['username'], user['host'].presence || endpoint.host].join('@')
             end
    handle = "#{handle}@#{endpoint.host}" unless handle.include?('@')
    TagDiscoveryEndpoint.normalize_acct(handle)
  end

  def japanese_account?(endpoint, entry, acct)
    return true if @allowed_hosts.include?(acct.split('@', 2).last)
    return true if entry['language'] == 'ja' || japanese_text?(entry['content'] || entry['text'])
    return true if @language_cache[acct]

    @language_cache[acct] = japanese_text?(endpoint.profile_text(entry)) unless @language_cache.key?(acct)
    @language_cache[acct]
  rescue Mastodon::UnexpectedResponseError, Mastodon::ValidationError, *Mastodon::HTTP_CONNECTION_ERRORS
    false
  end

  def japanese_text?(value)
    text = ActionView::Base.full_sanitizer.sanitize(value.to_s)
    text.gsub(%r{https?://\S+|#[^\s#]+|:[a-zA-Z0-9_@.-]+:}, '').match?(/[\p{Hiragana}\p{Katakana}]/)
  end
end
