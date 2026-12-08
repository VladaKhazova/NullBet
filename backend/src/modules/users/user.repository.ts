import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";

export class UserRepository {
  constructor(private readonly database: Database) {}

  async lock(sql: Sql, id: string) {
    // Command inserts hold a foreign-key KEY SHARE lock on users. NO KEY UPDATE
    // serializes gameplay while remaining compatible with those FK checks.
    const result = await sql.query(
      "SELECT id, play_restricted_at FROM users WHERE id = $1 FOR NO KEY UPDATE",
      [id],
    );
    if (!result.rows[0])
      throw new HttpError(404, "USER_NOT_FOUND", "Пользователь не найден");
    return result.rows[0];
  }

  async profile(id: string) {
    const result = await this.database.query(
      `SELECT u.id, u.email, u.nickname, u.avatar, u.role,
      u.play_restricted_at AS "playRestrictedAt", u.play_restriction_reason AS "playRestrictionReason",
      u.created_at AS "createdAt", w.balance,
      (SELECT count(*)::int FROM game_rounds r WHERE r.user_id = u.id AND r.status <> 'active') AS "gamesPlayed",
      (SELECT count(*)::int FROM duels d WHERE d.owner_id = u.id AND d.status = 'finished') AS "duelsPlayed"
      FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.id = $1`,
      [id],
    );
    if (!result.rows[0])
      throw new HttpError(404, "USER_NOT_FOUND", "Пользователь не найден");
    return result.rows[0];
  }
}
