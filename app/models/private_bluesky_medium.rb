# frozen_string_literal: true

class PrivateBlueskyMedium < ApplicationRecord
  self.table_name = 'private_bluesky_media'

  include Attachmentable

  belongs_to :private_bluesky_post

  has_attached_file :file,
                    styles: { small: MediaAttachment::IMAGE_STYLES[:small] },
                    processors: [:lazy_thumbnail]

  validates_attachment_content_type :file, content_type: MediaAttachment::IMAGE_MIME_TYPES
  validates_attachment_size :file, less_than: MediaAttachment::IMAGE_LIMIT
  remotable_attachment :file, MediaAttachment::IMAGE_LIMIT, suppress_errors: false, download_on_assign: false, attribute_name: :remote_url

  def cached?
    file_file_name.present?
  end

  def local?
    false
  end
end
