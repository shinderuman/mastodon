# frozen_string_literal: true

module Admin
  class DashboardController < BaseController
    include Redisable

    def index
      authorize :dashboard, :index?

      @pending_appeals_count = Appeal.pending.async_count
      @pending_reports_count = Report.unresolved.async_count
      @pending_tags_count    = pending_tags.async_count
      @pending_users_count   = User.pending.async_count
      @system_checks         = dashboard_checks
      @time_period           = (29.days.ago.to_date..Time.now.utc.to_date)
    end

    private

    def dashboard_checks
      checks = Admin::ServerCheck.checks_for(current_user).index_by(&:key)
      Admin::ServerCheck::RUNNERS.filter_map do |runner|
        check = checks[runner.key]
        next if check.nil? || check.ignored?
        next if check.key == 'software_version' && !SoftwareUpdate.check_enabled?

        # This local check can be evaluated immediately, including before the first scheduled run.
        check.run if check.key == 'rules'
        check if check.pending?
      end
    end

    def pending_tags
      ::Trends::TagFilter.new(status: :pending_review).results
    end
  end
end
