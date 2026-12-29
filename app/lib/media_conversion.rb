# frozen_string_literal: true

# One conversion slot shared by Rails and Sidekiq on this host. Remote request
# handlers defer conversions to the media queue instead of occupying a web or
# federation worker while an encoder is running.
module MediaConversion
  class Deferred < Mastodon::RaceConditionError; end

  module_function

  def without_conversion
    previous = Thread.current[:defer_media_conversion]
    Thread.current[:defer_media_conversion] = true
    yield
  ensure
    Thread.current[:defer_media_conversion] = previous
  end

  def run(arguments, interpolations)
    raise Deferred, 'Media conversion must run in the background' if Thread.current[:defer_media_conversion]

    File.open(Rails.root.join('tmp', 'media-conversion.lock'), File::RDWR | File::CREAT, 0o600) do |lock|
      raise Deferred, 'Media conversion is busy' unless lock.flock(File::LOCK_EX | File::LOCK_NB)

      threads = [ENV.fetch('MEDIA_FFMPEG_THREADS', '1').to_i, 1].max
      options = "-filter_threads :media_threads -filter_complex_threads :media_threads #{arguments.sub('-i :source', '-threads :media_threads -i :source -threads :media_threads')}"
      parameters = interpolations.merge(media_threads: threads)
      binary = Rails.configuration.x.ffmpeg_binary

      if RUBY_PLATFORM.include?('linux')
        # The encoder has a resident-memory budget and a separate address-space
        # ceiling. Shared codec mappings alone must not reject valid 4K videos.
        parameters.merge!(media_binary: binary,
                          media_wrapper: Rails.root.join('bin', 'ffmpeg-limited').to_s,
                          media_timeout: [ENV.fetch('MEDIA_FFMPEG_TIMEOUT', '600').to_i, 1].max,
                          media_rss: [ENV.fetch('MEDIA_FFMPEG_RSS_LIMIT_KIB', '524288').to_i, 1].max,
                          media_memory: [ENV.fetch('MEDIA_FFMPEG_MEMORY_LIMIT', '1610612736').to_i, 1].max)
        command = Terrapin::CommandLine.new('timeout', "--signal=TERM --kill-after=10s :media_timeout :media_wrapper :media_rss :media_memory :media_binary #{options}", logger: Paperclip.logger)
      else
        command = Terrapin::CommandLine.new(binary, options, logger: Paperclip.logger)
      end

      command.run(parameters)
    end
  rescue Terrapin::ExitStatusError => e
    Rails.logger.warn("FFmpeg conversion failed: #{e.message.lines.last(4).join.strip}")
    raise
  end
end
