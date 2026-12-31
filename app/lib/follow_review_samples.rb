# frozen_string_literal: true

module FollowReviewSamples
  RETRY_LIMIT = 8
  PAGE_LIMIT = 3
  STALE_AFTER = 15.minutes.to_i
  HISTORY_TTL = 1.day.to_i
  BLUESKY_MANUAL_QUEUE = 'follow_review_sample:bluesky:manual_queue'
  BLUESKY_AUTO_QUEUE = 'follow_review_sample:bluesky:auto_queue'
  BLUESKY_REVIEW_SLOT = 'follow_review_sample:bluesky:slot'
  BLUESKY_REVIEW_INTERVAL = 30

  module_function

  def status(kind, id)
    progress(kind, id)&.fetch(:status, nil)
  end

  def progress(kind, id)
    RedisConnection.with do |redis|
      state = visible_state(redis, kind, decode(redis.get(key(kind, id))))
      state&.except(:request_id, :deadline_at)
    end
  end

  def request(kind, id, manual: false, initial_images: nil, refresh: false)
    now = Time.current.to_i
    state = {
      request_id: SecureRandom.uuid, status: 'pending', phase: kind == 'bluesky' ? 'waiting_api' : 'queued',
      started_at: now, updated_at: now, deadline_at: now + STALE_AFTER, page: 1, attempts: 0,
      revision: 0, initial_images: initial_images, manual: !!manual,
    }
    sample_key = key(kind, id)
    queued = RedisConnection.with do |redis|
      loop do
        previous = redis.get(sample_key)
        existing = visible_state(redis, kind, decode(previous))
        break false if existing && (!(manual || refresh) || existing[:status] == 'pending')
        break true if replace(redis, sample_key, previous, state)
      end
    end
    if queued
      if kind == 'bluesky'
        enqueue_bluesky(id, state[:request_id], nil, 1, !!manual)
      else
        FollowReviewSampleWorker.perform_async(kind, id, 0, nil, 1, !!manual, state[:request_id])
      end
    end
    status(kind, id)
  rescue StandardError
    finish(kind, id, 'failed', request_id: state[:request_id], reason: 'queue_error') if queued
    raise
  end

  def active?(kind, id, request_id)
    RedisConnection.with do |redis|
      state = visible_state(redis, kind, decode(redis.get(key(kind, id))))
      state && state[:status] == 'pending' && state[:request_id] == request_id
    end
  end

  def update(kind, id, request_id, revision: false, **changes)
    sample_key = key(kind, id)
    RedisConnection.with do |redis|
      loop do
        previous = redis.get(sample_key)
        state = decode(previous)
        break false unless state && state[:status] == 'pending' && state[:request_id] == request_id

        now = Time.current.to_i
        updated = state.merge(changes).merge(updated_at: now, deadline_at: [now, changes[:next_at].to_i].max + STALE_AFTER)
        updated[:started_at] ||= now
        updated[:revision] = state[:revision].to_i + 1 if revision
        break true if replace(redis, sample_key, previous, updated)
      end
    end
  end

  def finish(kind, id, status = 'complete', request_id: nil, reason: nil, error: nil)
    details = { status: status, phase: status, reason: reason, next_at: nil }
    details[:error] = error if error || status == 'complete'
    update(kind, id, request_id, **details, revision: true)
  end

  def wait(kind, id, request_id, phase:, seconds:, page:, attempts: 0)
    now = Time.current.to_i
    update(kind, id, request_id, phase: phase, next_at: now + seconds, page: page, attempts: attempts)
  end

  # Only the shared Bluesky sync worker consumes these queues, after claiming a
  # normal API slot. Manual requests take precedence and at most one review
  # page is served per 30 seconds, leaving slots for the ordinary feeds.
  def enqueue_bluesky(id, request_id, cursor, page, manual, delay: 0, attempts: 0, phase: nil)
    return unless active?('bluesky', id, request_id)

    phase ||= delay.positive? ? 'waiting_page' : 'waiting_api'
    wait('bluesky', id, request_id, phase: phase, seconds: delay, page: page, attempts: attempts)
    queue = manual ? BLUESKY_MANUAL_QUEUE : BLUESKY_AUTO_QUEUE
    entry = JSON.generate([id, request_id, cursor, page, manual, attempts])
    RedisConnection.with do |redis|
      redis.zadd(queue, Time.current.to_i + delay, entry)
      redis.expire(queue, HISTORY_TTL)
    end
  end

  def bluesky_waiting?
    RedisConnection.with do |redis|
      [BLUESKY_MANUAL_QUEUE, BLUESKY_AUTO_QUEUE].any? { |queue| redis.zcount(queue, '-inf', Time.current.to_i).positive? }
    end
  end

  def bluesky_review_slot_available?
    RedisConnection.with { |redis| !redis.exists?(BLUESKY_REVIEW_SLOT) }
  end

  def take_bluesky
    RedisConnection.with do |redis|
      next if redis.exists?(BLUESKY_REVIEW_SLOT)

      [BLUESKY_MANUAL_QUEUE, BLUESKY_AUTO_QUEUE].each do |queue|
        ready = redis.zrangebyscore(queue, '-inf', Time.current.to_i, limit: [0, 50])
        ready.each do |entry|
          redis.zrem(queue, entry)
          args = JSON.parse(entry)
          state = visible_state(redis, 'bluesky', decode(redis.get(key('bluesky', args[0]))))
          next unless state && state[:status] == 'pending' && state[:request_id] == args[1]

          redis.set(BLUESKY_REVIEW_SLOT, '1', ex: BLUESKY_REVIEW_INTERVAL)
          return args
        end
      end
      nil
    end
  end

  def key(kind, id)
    "follow_review_sample:#{kind}:#{id}"
  end

  def decode(raw)
    return if raw.nil?
    return { status: raw, phase: raw == 'pending' ? 'queued' : raw, revision: 0 } unless raw.start_with?('{')

    JSON.parse(raw, symbolize_names: true)
  end

  def replace(redis, sample_key, previous, state)
    ttl = [HISTORY_TTL, state[:deadline_at].to_i - Time.current.to_i + HISTORY_TTL].max
    redis.eval(<<~LUA, keys: [sample_key], argv: [previous.to_s, JSON.generate(state), ttl]) == 1
      if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
      redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
      return 1
    LUA
  end

  def visible_state(redis, kind, state)
    return state unless state && state[:status] == 'pending'

    now = Time.current.to_i
    deadline = state[:deadline_at]
    if kind == 'bluesky' && %w(queued waiting_api waiting_page waiting_cooldown).include?(state[:phase])
      cooldown = redis.ttl(PrivateBlueskyApi::COOLDOWN_KEY)
      cooldown_until = redis.get(PrivateBlueskyApi::COOLDOWN_UNTIL_KEY).to_i
      cooldown_until = [cooldown_until, now + cooldown].max if cooldown.positive?
      deadline = [deadline || 0, cooldown_until + STALE_AFTER].max if cooldown_until.positive? && cooldown_until >= state[:started_at].to_i
      if cooldown.positive?
        state = state.merge(phase: 'waiting_cooldown', next_at: [state[:next_at].to_i, now + cooldown].max)
      else
        earliest = [state[:next_at].to_i, now + [redis.ttl(PrivateBlueskyApi::SLOT_KEY), redis.ttl(BLUESKY_REVIEW_SLOT), 0].max].max
        phase = state[:next_at].to_i > now && %w(waiting_page waiting_cooldown).include?(state[:phase]) ? state[:phase] : 'waiting_api'
        state = state.merge(phase: phase, next_at: earliest)
      end
    end
    if deadline && now >= deadline
      state.merge(status: 'failed', phase: 'failed', reason: 'expired', next_at: nil)
    else
      state
    end
  end
end
