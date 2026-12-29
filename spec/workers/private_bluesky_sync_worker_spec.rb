# frozen_string_literal: true

require 'rails_helper'

RSpec.describe PrivateBlueskySyncWorker do
  let(:owner) { Fabricate(:user).account }
  let!(:first) { PrivateBlueskySource.create!(account: owner, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ax', handle: 'first.bsky.social', backfill_complete: true) }
  let!(:second) { PrivateBlueskySource.create!(account: owner, did: 'did:plc:mfnlko5bbxt7f4rqd2f5b3ay', handle: 'second.bsky.social', backfill_complete: true) }
  let(:service) { instance_double(PrivateBlueskySyncService, call: nil) }

  around do |example|
    ClimateControl.modify PRIVATE_BLUESKY_OWNER: owner.username do
      example.run
    end
  end

  it 'enforces the shared slot and rotates sources fairly' do
    allow(PrivateBlueskyApi).to receive(:claim_feed_slot).and_return(true, false, true)
    allow(PrivateBlueskySyncService).to receive(:new).and_return(service)

    3.times { described_class.new.perform }
    expect(service).to have_received(:call).with(first, backfill: false).once
    expect(service).to have_received(:call).with(second, backfill: false).once
    expect(first.reload.last_polled_at).to be_present
    expect(second.reload.last_polled_at).to be_present
  end

  it 'ignores legacy per-source jobs remaining in the queue' do
    allow(PrivateBlueskySyncService).to receive(:new)
    described_class.new.perform(first.did, true)
    expect(PrivateBlueskySyncService).not_to have_received(:new)
  end
end
