# frozen_string_literal: true

namespace :mastodon do
  namespace :media do
    desc 'Queue historical remote statuses with at least four attachments for attachment recovery'
    task recover_remote: :environment do
      owner = Account.find_local(ENV.fetch('ACCOUNT', '')) || PrivateBlueskyFeed.owner
      abort 'Set ACCOUNT to the local owner username' unless owner&.local?

      count = RemoteMediaRecovery.enqueue_all!(owner)
      puts "Queued #{count} remote statuses for attachment recovery"
      puts RemoteMediaRecovery.group(:state).count.inspect
    end
  end
end
