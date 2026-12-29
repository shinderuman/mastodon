# frozen_string_literal: true

require 'sidekiq/api'

class RemoteMediaRecoveryWorker
  include Sidekiq::Worker
  include Redisable
  include Lockable
  include JsonLdHelper

  sidekiq_options queue: 'pull', retry: 0, lock: :until_executed, lock_ttl: 5.minutes.to_i

  def perform
    # Do not keep discovering old attachments while downloads are backlogged.
    return if Sidekiq::Queue.new('media_recovery').size >= 16 || Sidekiq::Queue.new('media').size >= 4 || Sidekiq::Queue.new('pull').size >= 32 || Sidekiq::Queue.new('default').size >= 32 || Sidekiq::Queue.new('ingress').size >= 16

    with_redis_lock('remote_media_recovery', raise_on_failure: false) do
      job = RemoteMediaRecovery.pending.where('next_attempt_at <= ?', Time.current).order(:priority, :next_attempt_at, :id).first
      next unless job

      status = job.status
      unless status
        job.update!(state: :unavailable)
        next
      end

      host = begin
        Addressable::URI.parse(status.uri)&.normalized_host
      rescue Addressable::URI::InvalidURIError
        nil
      end
      unless host
        job.update!(state: :unavailable, last_error: 'Invalid status URI')
        next
      end

      host_key = "remote_media_recovery:#{host}"
      unless with_redis { |redis| redis.set(host_key, '1', nx: true, ex: 15) }
        job.update!(next_attempt_at: 15.seconds.from_now)
        next
      end

      recover(job, status, host_key)
    end
  end

  private

  def recover(job, status, host_key)
    job.increment!(:attempts)
    count = ActivityPub::RestoreMediaAttachmentsService.new.call(status, PrivateBlueskyFeed.owner)
    job.update!(state: count.nil? ? :unavailable : :completed, restored_count: count || 0, last_error: nil)
  rescue Mastodon::UnexpectedResponseError => e
    code = e.response.code
    if code == 429
      delay = [e.response.headers['Retry-After'].to_i, 5.minutes.to_i].max
      with_redis { |redis| redis.set(host_key, '1', ex: delay) }
      job.update!(next_attempt_at: delay.seconds.from_now, last_error: "HTTP #{code}")
    elsif response_error_unsalvageable?(e.response)
      job.update!(state: :unavailable, last_error: "HTTP #{code}")
    else
      retry_or_fail(job, "HTTP #{code}")
    end
  rescue *Mastodon::HTTP_CONNECTION_ERRORS, Mastodon::RaceConditionError => e
    retry_or_fail(job, e.class.name)
  rescue StandardError => e
    Rails.logger.warn("Remote media recovery #{job.id}: #{e.class}: #{e.message}")
    retry_or_fail(job, e.class.name)
  end

  def retry_or_fail(job, error)
    job.update!(state: job.attempts >= 3 ? :failed : :pending, next_attempt_at: (15 * job.attempts).minutes.from_now, last_error: error)
  end
end
