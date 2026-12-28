# frozen_string_literal: true

class PrivateBlueskyFavourites
  PURPOSE = 'private_bluesky_favourites'

  def initialize(account, limit, shuffle: false, cursor: nil)
    @account = account
    @limit = limit
    @cursor = PrivateBlueskyCursor.decode(account, PURPOSE, cursor)
    @snapshot = @cursor['snapshot'] || Time.current.iso8601(6)
    @seed = @cursor.empty? ? (SecureRandom.hex(16) if shuffle) : @cursor['seed']
  end

  def rows
    @rows ||= ApplicationRecord.connection.select_all(query).to_a
  end

  def entries
    rows.first(@limit)
  end

  def next_cursor
    return unless @limit.positive? && rows.size > @limit

    last = entries.last
    saved_at = last['saved_at']
    saved_at = Time.zone.parse(saved_at) if saved_at.is_a?(String)
    PrivateBlueskyCursor.encode(@account, PURPOSE, {
                                 'snapshot' => @snapshot,
                                 'seed' => @seed,
                                 'source' => last['source'],
                                 'entry_id' => last['entry_id'],
                                 'saved_at' => saved_at.utc.iso8601(6),
                                 'rank' => last['rank'],
                               })
  end

  private

  def entries_sql
    native = @account.favourites.joins(:status).where('favourites.created_at <= ?', @snapshot).reorder(nil)
                     .select("favourites.id AS entry_id, favourites.status_id AS item_id, favourites.created_at AS saved_at, 'mastodon'::text AS source")
    external = PrivateBlueskyFeed.saved_posts(@account).where('favourited_at <= ?', @snapshot).reorder(nil)
                                 .select("private_bluesky_posts.id AS entry_id, private_bluesky_posts.id AS item_id, favourited_at AS saved_at, 'bluesky'::text AS source")
    "#{native.to_sql} UNION ALL #{external.to_sql}"
  end

  def query
    if @seed
      ranked = ApplicationRecord.sanitize_sql_array(["SELECT entries.*, md5(CONCAT(?, ':', source, ':', entry_id)) AS rank FROM (#{entries_sql}) AS entries", @seed])
      condition = if @cursor['rank']
                    ApplicationRecord.sanitize_sql_array([' WHERE (rank, source, entry_id) > (?, ?, ?)', @cursor['rank'], @cursor['source'], @cursor['entry_id']])
                  else
                    ''
                  end
      "SELECT * FROM (#{ranked}) AS ranked#{condition} ORDER BY rank, source, entry_id LIMIT #{@limit + 1}"
    else
      condition = if @cursor['saved_at']
                    ApplicationRecord.sanitize_sql_array([' WHERE (saved_at, source, entry_id) < (CAST(? AS timestamp), ?, ?)', @cursor['saved_at'], @cursor['source'], @cursor['entry_id']])
                  else
                    ''
                  end
      "SELECT * FROM (#{entries_sql}) AS entries#{condition} ORDER BY saved_at DESC, source DESC, entry_id DESC LIMIT #{@limit + 1}"
    end
  end
end
