import type { Database } from "../../database/database.js";

export function searchPattern(value: string) {
  return `%${value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\\%_]/g, "\\$&")}%`;
}

export class LeaderboardRepository {
  constructor(private readonly database: Database) {}
  async list(query: string, limit: number, offset: number, userId?: string) {
    const result = await this.database.query(
      `WITH ranked AS (
      SELECT u.id,u.nickname,u.avatar,w.balance,
        row_number() OVER (ORDER BY w.balance DESC,u.created_at,u.id)::int AS place,
        (SELECT count(*)::int FROM game_rounds r WHERE r.user_id=u.id AND r.status<>'active') AS "gamesPlayed"
      FROM users u JOIN wallets w ON w.user_id=u.id
    ), filtered AS (SELECT * FROM ranked WHERE id IN (SELECT id FROM users WHERE nickname_search LIKE $1)),
    paged AS (SELECT * FROM filtered ORDER BY place LIMIT $2 OFFSET $3),
    top_three AS (SELECT * FROM ranked ORDER BY place LIMIT 3)
    SELECT COALESCE((SELECT json_agg(p ORDER BY place) FROM paged p),'[]') AS items,
      (SELECT count(*)::int FROM filtered) AS total,
      COALESCE((SELECT json_agg(t ORDER BY place) FROM top_three t),'[]') AS "topThree",
      (SELECT row_to_json(me) FROM ranked me WHERE me.id=$4) AS me`,
      [searchPattern(query), limit, offset, userId ?? null],
    );
    return result.rows[0]!;
  }
}
