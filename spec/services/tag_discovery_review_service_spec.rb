# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryReviewService do
  let(:owner) { Fabricate(:admin_user).account }
  let(:bot) { Fabricate(:user).account }
  let(:config) { TagDiscoveryConfig.create!(owner: owner, follow_account: bot, column_uuid: 'column-id', enabled: true) }
  let(:target) { Fabricate(:account, username: 'artist', domain: 'example.test') }
  let(:record) { config.accounts_for_following.create!(tag_discovery_config: config, acct: target.acct, target_account: target, source_host: 'example.test') }

  it 'never queues an unapproved candidate and queues a follow after approval' do
    expect(TagDiscoveryAccount.approved_pending).not_to include(record)
    expect(TagDiscoveryFollowWorker).to receive(:perform_async).with(config.id)
    described_class.new.approve(record)
    expect(record.reload.reviewed_at).to be_present
    expect(TagDiscoveryAccount.approved_pending).to include(record)
  end

  it 'keeps a previously automatic follow when it is approved again' do
    bot.follow!(target)
    record.update!(state: 'followed', followed_at: 1.day.ago)
    expect(TagDiscoveryFollowWorker).not_to receive(:perform_async)
    described_class.new.approve(record)
    expect(bot.following?(target)).to be(true)
    expect(record.reload.reviewed_at).to be_present
    expect(record.state).to eq('followed')
  end

  it 'unfollows a recorded automatic relationship on exclusion' do
    bot.follow!(target)
    record.update!(state: 'followed', followed_at: 1.day.ago)
    described_class.new.exclude(record)
    expect(bot.following?(target)).to be(false)
    expect(record.reload.excluded?).to be(true)
    expect(record.followed_at).to be_present
  end

  it 'reconsiders an approved existing relationship and changes review tiers' do
    bot.follow!(target)
    described_class.new.approve(record)
    described_class.new.defer(record, 3)
    expect(bot.following?(target)).to be(false)
    expect(record.reload).to have_attributes(excluded: false, reviewed_at: nil, review_tier: 3)
    expect(record.deferred_at).to be_present

    described_class.new.exclude(record, 1)
    expect(record.reload).to have_attributes(excluded: true, deferred_at: nil, review_tier: 1)
    expect(TagDiscoveryFollowWorker).to receive(:perform_async).with(config.id)
    described_class.new.approve(record)
    expect(record.reload).to have_attributes(excluded: false, review_tier: nil)
    expect(record.reviewed_at).to be_present
  end

  it 'does not remove a pre-existing manual follow on exclusion' do
    bot.follow!(target)
    described_class.new.exclude(record)
    expect(bot.following?(target)).to be(true)
    expect(record.reload.excluded?).to be(true)
  end
end
