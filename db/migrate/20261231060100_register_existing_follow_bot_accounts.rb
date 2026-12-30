# frozen_string_literal: true

class RegisterExistingFollowBotAccounts < ActiveRecord::Migration[8.1]
  def up
    safety_assured do
      execute <<~SQL.squish
        UPDATE tag_discovery_accounts AS candidate
        SET state = 'followed', followed_at = COALESCE(candidate.followed_at, follows.created_at),
            target_account_id = follows.target_account_id, updated_at = CURRENT_TIMESTAMP
        FROM follows, accounts AS target
        WHERE follows.account_id = candidate.follow_account_id
          AND target.id = follows.target_account_id
          AND (candidate.target_account_id = target.id OR candidate.acct = lower(target.username || '@' || target.domain))
          AND NOT candidate.excluded
      SQL

      execute <<~SQL.squish
        WITH configs AS (
          SELECT DISTINCT ON (owner_id, follow_account_id) id, owner_id, follow_account_id
          FROM tag_discovery_configs
          ORDER BY owner_id, follow_account_id, enabled DESC, id
        )
        INSERT INTO tag_discovery_accounts
          (tag_discovery_config_id, owner_id, follow_account_id, target_account_id,
           acct, source_host, state, followed_at, created_at, updated_at)
        SELECT configs.id, configs.owner_id, configs.follow_account_id, target.id,
               lower(target.username || '@' || target.domain),
               (SELECT source.host FROM tag_discovery_sources source
                WHERE source.tag_discovery_config_id = configs.id AND source.host = target.domain LIMIT 1),
               'followed', follows.created_at, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM configs JOIN follows ON follows.account_id = configs.follow_account_id
        JOIN accounts target ON target.id = follows.target_account_id
        WHERE target.domain IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM tag_discovery_accounts candidate
            WHERE candidate.owner_id = configs.owner_id AND candidate.follow_account_id = configs.follow_account_id
              AND (candidate.target_account_id = target.id OR candidate.acct = lower(target.username || '@' || target.domain))
          )
        ON CONFLICT (owner_id, follow_account_id, acct) DO NOTHING
      SQL
    end
  end

  def down
    raise ActiveRecord::IrreversibleMigration, 'Existing follows have been registered for review'
  end
end
