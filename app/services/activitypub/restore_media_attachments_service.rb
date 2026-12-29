# frozen_string_literal: true

class ActivityPub::RestoreMediaAttachmentsService < BaseService
  include JsonLdHelper
  include Redisable
  include Lockable

  def call(status, owner)
    return unless status && !status.local? && !status.discarded? && !status.reblog?

    viewer = viewer_for(status, owner)
    return unless viewer

    json = fetch_resource(status.uri, on_behalf_of: viewer, raise_on_error: :all)
    return unless json.is_a?(Hash) && supported_context?(json)
    return unless value_or_id(first_of_value(json['attributedTo'])) == ActivityPub::TagManager.instance.uri_for(status.account)

    parser = ActivityPub::Parser::StatusParser.new(json, followers_collection: status.account.followers_url)
    return unless parser.visibility.to_s == status.visibility

    parsers = as_array(json['attachment']).filter_map do |attachment|
      next unless attachment.is_a?(Hash) && attachment['href'].blank?

      attachment_parser = ActivityPub::Parser::MediaAttachmentParser.new(attachment)
      attachment_parser if attachment_parser.remote_url.present?
    end.uniq(&:remote_url).take(Status.remote_media_attachments_limit)

    new_media = []
    with_redis_lock("create:#{status.uri}") do
      status.reload
      return if status.discarded? || parser.visibility.to_s != status.visibility

      current = status.ordered_media_attachments
      # The original must still contain the stored media in the same order.
      # A remote edit must not replace existing media or its local identifiers.
      return 0 if parsers.size <= current.size
      return unless parsers.first(current.size).map(&:remote_url) == current.map(&:remote_url)

      Status.transaction do
        previous = status.media_attachments.index_by(&:remote_url)
        parsers.drop(current.size).each do |attachment_parser|
          medium = previous[attachment_parser.remote_url] || status.media_attachments.create!(
            account: status.account,
            remote_url: attachment_parser.remote_url,
            thumbnail_remote_url: attachment_parser.thumbnail_remote_url,
            description: attachment_parser.description,
            focus: attachment_parser.focus,
            blurhash: attachment_parser.blurhash
          )
          new_media << [medium, attachment_parser.file_content_type]
        end
        status.update!(ordered_media_attachment_ids: current.map(&:id) + new_media.map { |medium, _| medium.id })
      end
    end

    new_media.each_with_index do |(medium, content_type), index|
      next if DomainBlock.reject_media?(status.account.domain)
      next if content_type.present? && !MediaAttachment.supported_mime_types.include?(content_type)
      next unless medium.needs_redownload?

      RedownloadMediaWorker.set(queue: 'media_recovery').perform_in((index * 2).seconds, medium.id, false)
    end
    new_media.size
  end

  private

  def viewer_for(status, owner)
    return owner || Account.representative if status.public_visibility? || status.unlisted_visibility?
    return unless status.private_visibility? && owner
    return owner if StatusPolicy.new(owner, status).show?

    TagDiscoveryConfig.where(owner: owner).includes(:follow_account).filter_map(&:follow_account).uniq.find do |account|
      account.local? && account.user&.functional? && StatusPolicy.new(account, status).show?
    end
  end
end
