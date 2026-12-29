# frozen_string_literal: true

class TagDiscoveryFollowService < BaseService
  BATCH_SIZE = 40

  def call(config)
    @config = config
    @follow_account = config.follow_account
    return unless config.runnable?

    candidates = config.accounts_for_following.pending.where(tag_discovery_config: config, source_host: config.tag_discovery_sources.select(:host)).order(:id).limit(BATCH_SIZE)
    candidates.each do |candidate|
      break unless config.reload.runnable? && config.follow_account_id == @follow_account.id
      next if candidate.reload.excluded? || candidate.state != 'pending'
      next unless config.tag_discovery_sources.exists?(host: candidate.source_host)

      process(candidate)
    rescue Mastodon::RateLimitExceededError
      # Leave the current and remaining records queued until the normal follow limit permits them.
      break
    rescue Webfinger::Error, Mastodon::UnexpectedResponseError, Mastodon::HostValidationError, *Mastodon::HTTP_CONNECTION_ERRORS
      candidate.update!(retry_at: 1.hour.from_now)
    rescue Mastodon::NotPermittedError, ActiveRecord::RecordNotFound
      candidate.update!(state: 'skipped')
    rescue ActiveRecord::RecordInvalid
      candidate.update!(retry_at: 1.hour.from_now)
    end
  end

  private

  def process(candidate)
    target = ResolveAccountService.new.call(candidate.acct, suppress_errors: false)
    return candidate.update!(retry_at: 1.hour.from_now) unless target

    candidate.update!(target_account: target)
    if excluded_target?(target) || target.local? || target.unavailable? || target.moved? || @config.owner.blocking?(target) || @config.owner.muting?(target) || @config.owner.domain_blocking?(target.domain) || @follow_account.following?(target) || @follow_account.requested?(target) || target.followers.local.exists?
      return candidate.update!(state: 'skipped')
    end

    candidate.with_lock do
      return if candidate.excluded? || candidate.state != 'pending'

      FollowService.new.call(@follow_account, target, with_rate_limit: true)
      candidate.update!(state: 'followed', followed_at: Time.current, retry_at: nil)
    end
  end

  def excluded_target?(target)
    excluded = @config.accounts_for_following.where(excluded: true)
    excluded.where(target_account: target).or(excluded.where(acct: TagDiscoveryEndpoint.normalize_acct(target.acct))).exists?
  end
end
