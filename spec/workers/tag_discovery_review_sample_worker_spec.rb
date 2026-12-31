# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryReviewSampleWorker do
  let(:owner) { Fabricate(:admin_user).account }
  let(:bot) { Fabricate(:user).account }
  let(:config) { TagDiscoveryConfig.create!(owner: owner, follow_account: bot, column_uuid: 'column-id') }
  let!(:record) { config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@home.example', source_host: 'example.com') }

  it 'keeps existing samples and delays repeated unavailable-account errors for seven days' do
    record.tag_discovery_review_posts.create!(uri: 'https://home.example/post/1', url: 'https://home.example/post/1', published_at: Time.current, tags: ['aiart'])
    service = instance_double(TagDiscoveryReviewSampleService)
    allow(TagDiscoveryReviewSampleService).to receive(:new).and_return(service)
    allow(service).to receive(:call).with(record).and_raise(TagDiscoveryReviewSampleService::Unavailable, 'Account unavailable')
    allow(FeedApiErrorNotificationWorker).to receive(:report)

    2.times { described_class.new.perform }

    expect(record.reload.review_sample_next_at).to be_within(1.second).of(7.days.from_now)
    expect(record.review_sampled_at).to be_present
    expect(record.tag_discovery_review_posts.count).to eq(1)
    expect(service).to have_received(:call).once
    expect(FeedApiErrorNotificationWorker).to have_received(:report).once
  end
end
