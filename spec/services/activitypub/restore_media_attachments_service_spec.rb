# frozen_string_literal: true

require 'rails_helper'

RSpec.describe ActivityPub::RestoreMediaAttachmentsService do
  let(:owner) { Fabricate(:user).account }
  let(:author) { Fabricate(:account, domain: 'example.com', uri: 'https://example.com/users/author') }
  let(:status) { Fabricate(:status, account: author, uri: 'https://example.com/notes/123', visibility: :public) }
  let(:urls) { (1..6).map { |number| "https://example.com/images/#{number}.png" } }

  before do
    attachments = urls.first(4).map { |url| Fabricate(:media_attachment, status: status, account: author, remote_url: url) }
    status.update!(ordered_media_attachment_ids: attachments.map(&:id))
    stub_request(:get, status.uri).to_return(headers: { 'Content-Type' => 'application/activity+json' }, body: { '@context' => 'https://www.w3.org/ns/activitystreams', id: status.uri, type: 'Note', attributedTo: author.uri, to: ['https://www.w3.org/ns/activitystreams#Public'], attachment: urls.map { |url| { type: 'Image', url: url, mediaType: 'image/png' } } }.to_json)
  end

  it 'adds missing attachments in original order and preserves existing ids on repeated recovery' do
    original_ids = status.ordered_media_attachment_ids
    expect(described_class.new.call(status, owner)).to eq(2)
    expect(status.reload.ordered_media_attachment_ids.first(4)).to eq(original_ids)
    expect(status.ordered_media_attachments.map(&:remote_url)).to eq(urls)
    expect(described_class.new.call(status, owner)).to eq(0)
    expect(status.reload.ordered_media_attachment_ids.size).to eq(6)
  end
end
