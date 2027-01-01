# frozen_string_literal: true

# Fill review galleries before they are opened, using the same limited queue
# as manual review retrieval. Only one candidate is queued per available slot.
class PrivateBlueskyReviewPrefetchService < BaseService
  BATCH_SIZE = 50
  SCAN_INTERVAL = 30

  def enqueue(owner)
    cursor_key = "private_bluesky:review_prefetch:cursor:#{owner.id}"
    scan_key = "private_bluesky:review_prefetch:scan:#{owner.id}"
    cursor = RedisConnection.with do |redis|
      return unless redis.set(scan_key, '1', nx: true, ex: SCAN_INTERVAL)

      redis.get(cursor_key).to_i
    end

    ids = PrivateBlueskyCandidate.where(account: owner).where('id > ?', cursor).order(:id).limit(BATCH_SIZE).pluck(:id)
    if ids.empty?
      RedisConnection.with { |redis| redis.del(cursor_key) }
      return
    end

    conditions = PrivateBlueskyFeed.content_conditions(owner)
    stats = self.class.image_stats(ids, conditions)
    sampled = RedisConnection.with { |redis| redis.hmget(self.class.sampled_key(owner.id), *ids.map(&:to_s)) }
    ids.each_with_index do |id, index|
      count, last_image_at = stats.fetch(id, [0, nil])
      next if count >= PrivateBlueskyCandidate::MIN_REVIEW_IMAGES
      next if sampled[index] == self.class.version(count, last_image_at, conditions)

      progress = FollowReviewSamples.progress('bluesky', id)
      next if progress && %w(pending failed).include?(progress[:status])

      FollowReviewSamples.request('bluesky', id, initial_images: count, refresh: true)
      RedisConnection.with { |redis| redis.set(cursor_key, id) }
      return
    end
    RedisConnection.with { |redis| redis.set(cursor_key, ids.last) }
  rescue StandardError => e
    FeedApiErrorNotificationWorker.report('Bluesky 審査画像事前取得エラー', e)
  end

  # Remember the evidence at the end of a successful retrieval. Candidates
  # still short of images are reconsidered when discovery finds a new image,
  # rather than repeatedly scanning the same history.
  def self.record_sampled(candidate)
    conditions = PrivateBlueskyFeed.content_conditions(candidate.account)
    count, last_image_at = image_stats([candidate.id], conditions).fetch(candidate.id, [0, nil])
    RedisConnection.with do |redis|
      redis.hset(sampled_key(candidate.account_id), candidate.id.to_s, version(count, last_image_at, conditions))
    end
  end

  def self.image_stats(ids, conditions)
    PrivateBlueskyCandidatePost.matching_tags(conditions).where(private_bluesky_candidate_id: ids)
      .where('jsonb_array_length(images) > 0')
      .group(:private_bluesky_candidate_id)
      .pluck(:private_bluesky_candidate_id, Arel.sql('SUM(jsonb_array_length(images))'), Arel.sql('MAX(published_at)'))
      .to_h { |id, count, date| [id, [count.to_i, date]] }
  end

  def self.version(count, date, conditions)
    "#{count}:#{date}:#{Digest::SHA256.hexdigest(conditions.to_json)}"
  end

  def self.sampled_key(owner_id)
    "private_bluesky:review_prefetch:sampled:#{owner_id}"
  end
end
