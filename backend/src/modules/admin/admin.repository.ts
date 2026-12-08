import type { Database } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { Game } from "../../http/validation.js";
import { searchPattern } from "../leaderboard/leaderboard.repository.js";
import { roundRdo, type Round } from "../games/round.repository.js";
import type { Duel, DuelRepository } from "../duels/duel.repository.js";

interface Page {
  limit: number;
  offset: number;
}

export class AdminRepository {
  constructor(
    private readonly database: Database,
    private readonly duels: DuelRepository,
  ) {}

  private async list(
    select: string,
    from: string,
    values: unknown[],
    page: Page,
    order: string,
  ) {
    const count = await this.database.query(
      `SELECT count(*)::int AS total ${from}`,
      values,
    );
    const items = await this.database.query(
      `${select} ${from} ORDER BY ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, page.limit, page.offset],
    );
    return { items: items.rows, total: count.rows[0]!.total };
  }

  users(search: string, page: Page) {
    return this.list(
      `SELECT u.id,u.email,u.nickname,u.avatar,u.role,u.version,w.balance,
      u.created_at AS "createdAt",u.play_restricted_at AS "playRestrictedAt",u.play_restriction_reason AS "playRestrictionReason"`,
      `FROM users u JOIN wallets w ON w.user_id=u.id WHERE u.nickname_search LIKE $1 OR u.email LIKE $1`,
      [searchPattern(search)],
      page,
      "u.created_at DESC,u.id DESC",
    );
  }

  async user(id: string) {
    const result = await this.database.query(
      `SELECT u.id,u.email,u.nickname,u.avatar,u.role,u.version,w.balance,
      u.created_at AS "createdAt",u.play_restricted_at AS "playRestrictedAt",u.play_restriction_reason AS "playRestrictionReason"
      FROM users u JOIN wallets w ON w.user_id=u.id WHERE u.id=$1`,
      [id],
    );
    if (!result.rows[0])
      throw new HttpError(404, "USER_NOT_FOUND", "Пользователь не найден");
    return result.rows[0];
  }

  async entries(userId: string, page: Page) {
    await this.user(userId);
    return this.list(
      `SELECT id,kind,delta,round_id AS "roundId",actor_id AS "actorId",reason,
      balance_before AS "balanceBefore",balance_after AS "balanceAfter",reverses_entry_id AS "reversesEntryId",created_at AS "createdAt"`,
      "FROM wallet_entries WHERE user_id=$1",
      [userId],
      page,
      "created_at DESC,id DESC",
    );
  }

  async rounds(
    filter: {
      game?: Game;
      userId?: string;
      status?: string;
      from?: string;
      to?: string;
    },
    page: Page,
  ) {
    const result = await this.list(
      'SELECT id AS "roundId",user_id AS "userId",game,status,stake,payout,payout-stake AS net,rules_version AS "rulesVersion",created_at AS "createdAt",finished_at AS "finishedAt"',
      `FROM game_rounds WHERE ($1::text IS NULL OR game=$1) AND ($2::uuid IS NULL OR user_id=$2)
      AND ($3::text IS NULL OR status=$3) AND ($4::timestamptz IS NULL OR created_at >= $4)
      AND ($5::timestamptz IS NULL OR created_at < $5)`,
      [filter.game, filter.userId, filter.status, filter.from, filter.to],
      page,
      "created_at DESC,id DESC",
    );
    result.items = result.items.map((item) => ({
      ...item,
      net: item.status === "active" ? null : item.net,
    }));
    return result;
  }

  async round(id: string) {
    const result = await this.database.query<
      Round & {
        mine_count: number | null;
        mines: number[] | null;
        opened: number[] | null;
      }
    >(
      `SELECT r.*,s.mine_count,s.mines,s.opened FROM game_rounds r LEFT JOIN mines_states s ON s.round_id=r.id WHERE r.id=$1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "ROUND_NOT_FOUND", "Партия не найдена");
    return {
      ...roundRdo(row),
      userId: row.user_id,
      ...(row.game === "mines"
        ? {
            mineCount: row.mine_count,
            opened: row.opened,
            ...(row.status !== "active" ? { mines: row.mines } : {}),
          }
        : {}),
    };
  }

  duelList(
    filter: { game?: string; ownerId?: string; status?: string },
    page: Page,
  ) {
    return this.list(
      `SELECT id AS "duelId",owner_id AS "ownerId",game,status,current_player AS "currentPlayer",phase,version,created_at AS "createdAt"`,
      `FROM duels WHERE ($1::text IS NULL OR game=$1) AND ($2::uuid IS NULL OR owner_id=$2) AND ($3::text IS NULL OR status=$3)`,
      [filter.game, filter.ownerId, filter.status],
      page,
      "created_at DESC,id DESC",
    );
  }

  async duel(id: string, page: Page) {
    return this.database.transaction(async (sql) => {
      const result = await sql.query<Duel>(
        "SELECT * FROM duels WHERE id=$1 FOR SHARE",
        [id],
      );
      if (!result.rows[0])
        throw new HttpError(404, "DUEL_NOT_FOUND", "Дуэль не найдена");
      const view = await this.duels.view(sql, result.rows[0]);
      const rounds = await sql.query(
        `SELECT id,number,bets,result,created_at AS "createdAt" FROM duel_rounds
        WHERE duel_id=$1 ORDER BY number DESC LIMIT $2 OFFSET $3`,
        [id, page.limit, page.offset],
      );
      const count = await sql.query(
        "SELECT count(*)::int AS total FROM duel_rounds WHERE duel_id=$1",
        [id],
      );
      return {
        ...view,
        ownerId: result.rows[0].owner_id,
        rounds: { items: rounds.rows, total: count.rows[0]!.total },
      };
    });
  }

  audit(
    filter: {
      actorId?: string;
      action?: string;
      targetId?: string;
      from?: string;
      to?: string;
    },
    page: Page,
  ) {
    return this.list(
      `SELECT id,actor_id AS "actorId",action,target_type AS "targetType",target_id AS "targetId",before,after,reason,
      request_id AS "requestId",wallet_entry_id AS "walletEntryId",created_at AS "createdAt"`,
      `FROM admin_audit_log WHERE ($1::uuid IS NULL OR actor_id=$1) AND ($2::text IS NULL OR action=$2)
      AND ($3::text IS NULL OR target_id=$3) AND ($4::timestamptz IS NULL OR created_at >= $4)
      AND ($5::timestamptz IS NULL OR created_at < $5)`,
      [filter.actorId, filter.action, filter.targetId, filter.from, filter.to],
      page,
      "created_at DESC,id DESC",
    );
  }

  async overview(from: string, to: string, game?: Game) {
    const result = await this.database.query(
      `SELECT
      (SELECT count(*)::int FROM users) AS "usersTotal",
      (SELECT count(*)::int FROM users WHERE created_at >= $1 AND created_at < $2) AS "newUsers",
      (SELECT count(*)::int FROM game_rounds WHERE finished_at >= $1 AND finished_at < $2 AND ($3::text IS NULL OR game=$3)) AS "completedRounds",
      COALESCE((SELECT sum(-delta)::text FROM wallet_entries w JOIN game_rounds r ON r.id=w.round_id
        WHERE w.kind='stake' AND w.created_at >= $1 AND w.created_at < $2 AND ($3::text IS NULL OR r.game=$3)),'0') AS "stakes",
      COALESCE((SELECT sum(delta)::text FROM wallet_entries w JOIN game_rounds r ON r.id=w.round_id
        WHERE w.kind='payout' AND w.created_at >= $1 AND w.created_at < $2 AND ($3::text IS NULL OR r.game=$3)),'0') AS "payouts",
      (SELECT count(*)::int FROM duels WHERE finished_at >= $1 AND finished_at < $2 AND ($3::text IS NULL OR game=$3)) AS "completedDuels",
      COALESCE((SELECT sum((bet->>'stake')::bigint)::text FROM duel_rounds r JOIN duels d ON d.id=r.duel_id
        CROSS JOIN LATERAL jsonb_array_elements(r.bets) bet WHERE r.created_at >= $1 AND r.created_at < $2 AND ($3::text IS NULL OR d.game=$3)),'0') AS "duelStakes",
      COALESCE((SELECT sum((bet->>'payout')::bigint)::text FROM duel_rounds r JOIN duels d ON d.id=r.duel_id
        CROSS JOIN LATERAL jsonb_array_elements(r.bets) bet WHERE r.created_at >= $1 AND r.created_at < $2 AND ($3::text IS NULL OR d.game=$3)),'0') AS "duelPayouts"`,
      [from, to, game],
    );
    return { from, to, ...result.rows[0] };
  }
}
