# frozen_string_literal: true

# Used exclusively by the owner-authenticated web endpoint.
class PrivateTagFeed < TagFeed
  private

  def public_scope
    visibilities = [:public]
    visibilities << :unlisted if options[:include_unlisted]
    scope = Status.where(visibility: visibilities)
    follow_account = options[:follow_account]
    if follow_account&.local? && follow_account.user&.functional?
      followed = Follow.where(account_id: follow_account.id).select(:target_account_id)
      accounts = Account.where(id: followed).not_excluded_by_account(follow_account).not_domain_blocked_by_account(follow_account).select(:id)
      private_scope = Status.private_visibility.where(account_id: accounts)
      scope = scope.or(private_scope)
    end
    scope.joins(:account).merge(Account.without_suspended.without_silenced)
  end
end
