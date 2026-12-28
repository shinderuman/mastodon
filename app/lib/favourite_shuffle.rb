# frozen_string_literal: true

class FavouriteShuffle
  SEED_PATTERN = /\A[0-9a-f]{32}\z/
  CURSOR_PATTERN = /\A([0-9a-f]{32}):([0-9]{1,19})\z/
  MAX_ID = (2**63) - 1

  def initialize(scope, params, limit)
    @scope = scope
    @limit = limit
    @seed = params[:shuffle_seed] || SecureRandom.hex(16)
    raise Mastodon::InvalidParameterError, 'Invalid shuffle seed' unless @seed.is_a?(String) && @seed.match?(SEED_PATTERN)
    if params[:shuffle_after].present? && (params[:shuffle_seed].nil? || params[:shuffle_snapshot].nil?)
      raise Mastodon::InvalidParameterError, 'Missing shuffle seed or snapshot'
    end

    @snapshot = params[:shuffle_snapshot].nil? ? @scope.maximum(:id).to_i : parse_id(params[:shuffle_snapshot])
    @cursor = parse_cursor(params[:shuffle_after])
  end

  def results
    @results ||= begin
      query = @scope.joins(:status).preload(:status).where(table[:id].lteq(@snapshot))
      if @cursor
        hash, id = @cursor
        query = query.where(rank.gt(hash).or(rank.eq(hash).and(table[:id].gt(id))))
      end
      query.select(table[Arel.star], rank.dup.as('shuffle_rank')).reorder(rank.asc, table[:id].asc).limit(@limit).to_a
    end
  end

  def next_params
    return unless @limit.positive? && results.size == @limit

    last = results.last
    {
      shuffle: true,
      shuffle_seed: @seed,
      shuffle_snapshot: @snapshot,
      shuffle_after: "#{last[:shuffle_rank]}:#{last.id}",
      limit: @limit,
    }
  end

  private

  def table
    Favourite.arel_table
  end

  def rank
    @rank ||= begin
      seed_and_id = Arel::Nodes::NamedFunction.new('CONCAT', [Arel::Nodes.build_quoted("#{@seed}:"), table[:id]])
      Arel::Nodes::NamedFunction.new('MD5', [seed_and_id])
    end
  end

  def parse_id(value)
    raise Mastodon::InvalidParameterError, 'Invalid shuffle ID' unless value.is_a?(String) && value.match?(/\A[0-9]{1,19}\z/) && value.to_i <= MAX_ID

    value.to_i
  end

  def parse_cursor(value)
    return if value.nil?

    match = CURSOR_PATTERN.match(value) if value.is_a?(String)
    raise Mastodon::InvalidParameterError, 'Invalid shuffle cursor' unless match

    [match[1], parse_id(match[2])]
  end
end
