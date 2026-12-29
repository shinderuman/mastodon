# frozen_string_literal: true

require 'rails_helper'

RSpec.describe MediaDownloadControl do
  let(:url) { 'https://unresolved-media.example/first.png' }
  let(:other_url) { 'https://unresolved-media.example/second.png' }
  let(:id) { 42 }
  let(:error) do
    begin
      raise HTTP::ConnectionError, 'failed to connect', cause: SocketError.new('No address for unresolved-media.example')
    rescue HTTP::ConnectionError => e
      e
    end
  end

  after do
    described_class.succeeded(id, remote_url: url)
  end

  it 'suppresses repeat requests to an unresolved host, including other attachments' do
    expect(described_class.failed(id, error, remote_url: url)).to eq [503, 1.hour.to_i]
    expect(described_class.host_unavailable?(other_url)).to be true
    expect(described_class.failure(43, remote_url: other_url)).to start_with(503)
    expect(described_class.host_unavailable?('https://different.example/other.png')).to be false
    described_class.succeeded(id, remote_url: url)
    expect(described_class.host_unavailable?(other_url)).to be false
  end

  it 'uses the unavailable preview for an uncached image, without changing its stored type' do
    described_class.failed(id, error, remote_url: url)
    attachment = MediaAttachment.new(type: :image, remote_url: other_url)

    expect(REST::MediaAttachmentSerializer.new(attachment).type).to eq 'unknown'
    expect(attachment.type).to eq 'image'
  end

  it 'does not mark a different host unavailable when a redirect target fails to resolve' do
    described_class.failed(id, error, remote_url: 'https://redirect.example/first.png')
    expect(described_class.host_unavailable?('https://redirect.example/first.png')).to be false
  end
end
