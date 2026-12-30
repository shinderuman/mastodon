# frozen_string_literal: true

require 'rails_helper'

RSpec.describe TagDiscoveryReviewSampleService do
  let(:owner) { Fabricate(:admin_user).account }
  let(:bot) { Fabricate(:user).account }
  let(:config) { TagDiscoveryConfig.create!(owner: owner, follow_account: bot, column_uuid: 'column-id') }
  let(:record) { config.accounts_for_following.create!(tag_discovery_config: config, acct: 'artist@example.com', source_host: 'example.com') }

  before do
    Web::Setting.create!(user: owner.user, data: { columns: [{ uuid: config.column_uuid, id: 'HASHTAG', params: { id: 'AIイラスト', tags: { all: ['art'], none: ['excluded'] } } }] })
  end

  %w(mastodon misskey).each do |kind|
    it "applies the review tag conditions to #{kind} samples" do
      endpoint = TagDiscoveryEndpoint.new('example.com', kind: kind)
      [[], %w(aiイラスト), %w(aiイラスト art excluded), %w(AIイラスト ART)].each_with_index do |tags, index|
        url = "https://example.com/posts/#{index}"
        common = { 'id' => index.to_s, 'url' => url, 'visibility' => 'public' }
        entry = if kind == 'mastodon'
                  common.merge('created_at' => 1.hour.ago.iso8601, 'tags' => tags.map { |tag| { 'name' => tag } }, 'media_attachments' => [{ 'type' => 'image', 'url' => "#{url}.png" }])
                else
                  common.merge('createdAt' => 1.hour.ago.iso8601, 'tags' => tags, 'files' => [{ 'type' => 'image/png', 'url' => "#{url}.png" }])
                end
        described_class.new.capture(record, endpoint, entry)
      end

      expect(record.tag_discovery_review_posts.pluck(:url, :tags)).to eq([['https://example.com/posts/3', %w(aiイラスト art)]])
    end

    it "retains tagged #{kind} posts with an OurtAI work link and no attachment" do
      endpoint = TagDiscoveryEndpoint.new('example.com', kind: kind)
      entry = if kind == 'mastodon'
                { 'created_at' => 1.hour.ago.iso8601, 'tags' => [{ 'name' => 'AIイラスト' }, { 'name' => 'art' }], 'content' => '<a href="https://ourt-ai.work/image/artwork-123?ref=test">work</a>' }
              else
                { 'createdAt' => 1.hour.ago.iso8601, 'tags' => %w(aiイラスト art), 'text' => '[work](https://ourt-ai.work/image/artwork-123)' }
              end
      entry.merge!('id' => '3', 'url' => 'https://example.com/posts/3', 'visibility' => 'public')

      described_class.new.capture(record, endpoint, entry)

      review_post = record.tag_discovery_review_posts.sole
      expect(review_post.ourt_image_id).to eq('artwork-123')
      expect(review_post.images).to be_empty
      expect(review_post.tags).to eq(%w(aiイラスト art))
    end
  end
end
