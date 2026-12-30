# frozen_string_literal: true

class TagDiscoveryFollowService < BaseService
  BATCH_SIZE = 40

  def call(config)
    @config = config
    @follow_account = config.follow_account
    return unless config.reviewable?

    candidates = config.accounts_for_following.approved_pending.where(tag_discovery_config: config).order(:id).limit(BATCH_SIZE)
    candidates.each do |candidate|
      break unless config.reload.reviewable? && config.follow_account_id == @follow_account.id
      next if candidate.reload.excluded? || candidate.state != 'pending' || candidate.reviewed_at.nil?

      process(candidate)
    rescue Mastodon::RateLimitExceededError => e
      # Leave the current and remaining records queued until the normal follow limit permits them.
      FeedApiErrorNotificationWorker.report('Follow Bot 承認後フォローエラー', e, target: candidate.acct)
      break
    rescue Webfinger::Error, Mastodon::UnexpectedResponseError, Mastodon::HostValidationError, *Mastodon::HTTP_CONNECTION_ERRORS => e
      FeedApiErrorNotificationWorker.report("Follow Bot 承認後フォローエラー (#{candidate.acct})", e, endpoint: "https://#{candidate.acct.split('@', 2).last}")
      candidate.update!(retry_at: 1.hour.from_now)
    rescue Mastodon::NotPermittedError, ActiveRecord::RecordNotFound
      candidate.update!(state: 'skipped')
    rescue ActiveRecord::RecordInvalid
      candidate.update!(retry_at: 1.hour.from_now)
    end
  end

  private

  def process(candidate)
    target = candidate.target_account || ResolveAccountService.new.call(candidate.acct, suppress_errors: false)
    unless target
      FeedApiErrorNotificationWorker.report("Follow Bot アカウント解決エラー (#{candidate.acct})", 'Account resolution failed', endpoint: "https://#{candidate.acct.split('@', 2).last}/.well-known/webfinger")
      return candidate.update!(retry_at: 1.hour.from_now)
    end

    candidate.update!(target_account: target)
    if excluded_target?(target) || target.local? || target.unavailable? || target.moved? || @config.owner.blocking?(target) || @config.owner.muting?(target) || @config.owner.domain_blocking?(target.domain) || @follow_account.following?(target) || @follow_account.requested?(target) || target.followers.local.exists?
      return candidate.update!(state: 'skipped')
    end

    candidate.with_lock do
      return if candidate.excluded? || candidate.state != 'pending' || candidate.reviewed_at.nil?

      FollowService.new.call(@follow_account, target, with_rate_limit: true)
      candidate.update!(state: 'followed', followed_at: Time.current, retry_at: nil)
    end
  end

  def excluded_target?(target)
    excluded = @config.accounts_for_following.where(excluded: true)
    excluded.where(target_account: target).or(excluded.where(acct: TagDiscoveryEndpoint.normalize_acct(target.acct))).exists?
  end
end
