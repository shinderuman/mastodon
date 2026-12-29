# frozen_string_literal: true

class RemoteMediaRecovery < ApplicationRecord
  belongs_to :status

  enum :state, { pending: 0, completed: 1, unavailable: 2, failed: 3 }

  BATCH_SIZE = 500

  def self.enqueue_all!(owner)
    favourite_ids = Favourite.where(account: owner).pluck(:status_id).to_set
    count = favourite_ids.each_slice(BATCH_SIZE).sum do |ids|
      enqueue_batch(attachment_candidates.where(status_id: ids).pluck(:status_id), favourite_ids)
    end

    # Scan bounded ranges of the attachment index instead of joining the entire
    # statuses table in one large query. Favourites have already been queued.
    cursor = 0
    loop do
      ids = attachment_candidates.where('status_id > ?', cursor).order(:status_id).limit(BATCH_SIZE).pluck(:status_id)
      break if ids.empty?

      count += enqueue_batch(ids, favourite_ids)
      cursor = ids.last
    end
    count
  end

  def self.attachment_candidates
    MediaAttachment.where.not(status_id: nil).group(:status_id).having('count(*) >= ?', Status::MEDIA_ATTACHMENTS_LIMIT)
  end
  private_class_method :attachment_candidates

  def self.enqueue_batch(ids, favourite_ids)
    candidates = Status.unscoped.where(id: ids, local: [false, nil], deleted_at: nil, reblog_of_id: nil, visibility: [:public, :unlisted, :private])
                       .where.not(uri: nil)
                       .where('ordered_media_attachment_ids IS NULL OR cardinality(ordered_media_attachment_ids) >= ?', Status::MEDIA_ATTACHMENTS_LIMIT)
                       .pluck(:id)
    rows = candidates.map { |id| { status_id: id, priority: favourite_ids.include?(id) ? 0 : 1 } }
    return 0 if rows.empty?

    insert_all(rows, unique_by: :status_id).rows.size
  end
  private_class_method :enqueue_batch
end
