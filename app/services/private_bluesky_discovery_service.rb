# frozen_string_literal: true

class PrivateBlueskyDiscoveryService < BaseService
  TAG = PrivateBlueskyFeed::AI_ILLUSTRATION_TAG
  FEED = 'at://did:plc:lyrmsmhhg7vzz4ghj44y5xzq/app.bsky.feed.generator/70a2798ff5f1'
  API = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed'
  SEARCH_API = 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts'
  PROFILE_API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles'
  OVERLAP = 5.minutes
  OMIT_LABELS = PrivateBlueskySyncService::OMIT_LABELS

  def call(state, recent: false)
    @state = state
    @discovery_tag = TagDiscoveryConfig.normalize_tags([state.discovery_tag]).first
    started_at = recent ? (state.recent_started_at || Time.current) : (state.backfill_started_at || Time.current)
    cutoff = if recent
               [state.last_recent_at - OVERLAP, 7.days.ago].max
             else
               started_at - 7.days
             end
    cursor = recent ? state.recent_cursor : state.backfill_cursor
    if @discovery_tag == PrivateBlueskyFeed::LEGACY_TAG
      page = fetch(API, { feed: FEED, limit: 100, cursor: cursor }.compact)
      entries = page.fetch('feed')
    else
      page = fetch(SEARCH_API, { q: "##{state.discovery_tag}", tag: state.discovery_tag, sort: 'latest', limit: 100, cursor: cursor }.compact)
      entries = page.fetch('posts').map { |post| { 'post' => post } }
    end
    next_cursor = page['cursor'].presence
    dates = entries.filter_map { |entry| post_date(entry.dig('post', 'record', 'createdAt')) }
    raise Mastodon::ValidationError, 'Bluesky discovery cursor did not advance' if next_cursor.present? && next_cursor == cursor

    finished = next_cursor.nil? || (dates.present? && dates.max < cutoff)

    state.transaction do
      entries.each { |entry| import(entry) }
      if recent
        state.update!(recent_started_at: finished ? nil : started_at, recent_cursor: finished ? nil : next_cursor,
                      last_recent_at: finished ? started_at : state.last_recent_at)
      else
        state.update!(backfill_started_at: started_at, backfill_cursor: finished ? nil : next_cursor,
                      backfill_complete: finished, last_recent_at: state.last_recent_at || started_at)
      end
    end
    prune if state.last_pruned_at.nil? || state.last_pruned_at < 1.day.ago
  end

  # Fetch only the currently reviewed account, including older review samples.
  def supplement(candidate, cursor: nil, manual: false)
    @state = nil
    @conditions = PrivateBlueskyFeed.content_conditions(candidate.account)
    page = fetch(PrivateBlueskySyncService::API, { actor: candidate.did, limit: 100, filter: 'posts_no_replies', cursor: cursor }.compact)
    page.fetch('feed').each { |entry| import(entry, candidate: candidate, allow_older: true) }
    next_cursor = page['cursor'].presence
    next_cursor if next_cursor != cursor && (manual || candidate.private_bluesky_candidate_posts.matching_tags(@conditions).sum(Arel.sql('jsonb_array_length(images)')) < PrivateBlueskyCandidate::MIN_REVIEW_IMAGES)
  end

  def fetch_profiles(account)
    candidates = PrivateBlueskyCandidate.where(account: account, state: 'pending', profile_checked_at: nil).order(last_post_at: :desc).limit(25).to_a
    return false if candidates.empty?

    profiles = fetch(PROFILE_API, candidates.map { |candidate| ['actors', candidate.did] }).fetch('profiles').index_by { |profile| profile['did'] }
    candidates.each do |candidate|
      profile = profiles[candidate.did]
      attributes = { profile_checked_at: Time.current }
      if profile && visible?(profile)
        attributes.merge!(description: profile['description'].to_s, handle: profile['handle'].to_s,
                          display_name: profile['displayName'].to_s, avatar_url: PrivateBlueskyFeed.image_url(profile['avatar']))
      end
      candidate.update!(attributes)
    end
    true
  end

  private

  def fetch(endpoint, params)
    uri = Addressable::URI.parse(endpoint)
    uri.query_values = params
    PrivateBlueskyApi.get(uri) do |response|
      raise Mastodon::UnexpectedResponseError, response unless response.code == 200

      JSON.parse(response.body.to_s)
    end
  end

  def import(entry, candidate: nil, allow_older: false)
    post = entry['post']
    return unless post.is_a?(Hash) && !entry.dig('reason', '$type').to_s.end_with?('#reasonRepost')

    record = post['record']
    author = post['author']
    return unless record.is_a?(Hash) && record['$type'] == 'app.bsky.feed.post' && author.is_a?(Hash)
    return unless visible?(post) && visible?(author)

    did = author['did'].to_s
    return unless did.match?(PrivateBlueskyFeed::DID_PATTERN)
    return if candidate && did != candidate.did
    return unless post['uri'].to_s.match?(%r{\Aat://#{Regexp.escape(did)}/app\.bsky\.feed\.post/[A-Za-z0-9._~:-]+\z})

    published_at = post_date(record['createdAt'])
    return unless published_at && (allow_older || published_at >= 7.days.ago) && published_at <= Time.current

    tags = PrivateBlueskyFeed.record_tags(record)
    if candidate
      unless PrivateBlueskyFeed.matches_content?(tags, @conditions)
        candidate.private_bluesky_candidate_posts.find_by(uri: post['uri'])&.update!(tags: tags)
        return
      end
    else
      return unless tags.include?(@discovery_tag)
    end

    candidate ||= PrivateBlueskyCandidate.find_by(account: @state.account, did: did)
    unless candidate
      existing_source = PrivateBlueskySource.find_by(account: @state.account, did: did)
      candidate = existing_source ? PrivateBlueskyCandidate.for_source!(existing_source) : PrivateBlueskyCandidate.create_with(discovery_tag: @state.discovery_tag).find_or_create_by!(account: @state.account, did: did)
    end
    candidate.update!(discovery_tag: @state.discovery_tag) if @state && candidate.discovery_tag.nil?
    if candidate.last_post_at.nil? || candidate.last_post_at < published_at
      candidate.update!(handle: author['handle'].to_s, display_name: author['displayName'].to_s,
                        avatar_url: PrivateBlueskyFeed.image_url(author['avatar']), last_post_at: published_at)
    end
    images = image_views(post['embed'])
    evidence = candidate.private_bluesky_candidate_posts.find_or_initialize_by(uri: post['uri'])
    if images.present?
      evidence.update!(published_at: published_at, images: images, tags: tags)
    elsif evidence.persisted?
      evidence.destroy!
    end
  end

  def visible?(view)
    labels = Array(view['labels']).reject { |label| label['neg'] }.pluck('val')
    (labels & OMIT_LABELS).empty?
  end

  def post_date(value)
    Time.iso8601(value.to_s)
  rescue ArgumentError
    nil
  end

  def image_views(embed)
    return [] unless embed.is_a?(Hash)

    embed = embed['media'] if embed['$type'] == 'app.bsky.embed.recordWithMedia#view'
    return [] unless embed.is_a?(Hash)

    images = case embed['$type']
             when 'app.bsky.embed.images#view'
               Array(embed['images']).take(4)
             when 'app.bsky.embed.gallery#view'
               Array(embed['items']).select { |item| item['$type'] == 'app.bsky.embed.gallery#viewImage' }.take(20)
             else
               []
             end
    images.filter_map do |image|
      full = PrivateBlueskyFeed.image_url(image['fullsize'])
      thumb = PrivateBlueskyFeed.image_url(image['thumb'] || image['thumbnail'])
      { url: full, preview: thumb, description: image['alt'].to_s } if full && thumb
    end
  end

  def prune
    scope = PrivateBlueskyCandidatePost.joins(:private_bluesky_candidate).where(private_bluesky_candidates: { account_id: @state.account_id })
    ranked = scope.select('private_bluesky_candidate_posts.id, ROW_NUMBER() OVER (PARTITION BY private_bluesky_candidate_id ORDER BY published_at DESC, private_bluesky_candidate_posts.id DESC) AS rank')
    old_ids = PrivateBlueskyCandidatePost.where("id IN (SELECT id FROM (#{ranked.to_sql}) AS ranked_posts WHERE rank > 20)").where('published_at < ?', 7.days.ago)
    old_ids.delete_all
    @state.update!(last_pruned_at: Time.current)
  end
end
