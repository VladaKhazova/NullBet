import type { Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";

export class WalletRepository {
  async lock(sql: Sql, userId: string): Promise<number> {
    const result = await sql.query(
      "SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
    if (!result.rows[0])
      throw new HttpError(404, "USER_NOT_FOUND", "Пользователь не найден");
    return result.rows[0].balance as number;
  }

  async entry(
    sql: Sql,
    input: {
      userId: string;
      kind: string;
      delta: number;
      before: number;
      after: number;
      roundId?: string;
      actorId?: string;
      reason?: string;
      reversesEntryId?: string;
    },
  ) {
    const result = await sql.query(
      `INSERT INTO wallet_entries
      (user_id, kind, delta, balance_before, balance_after, round_id, actor_id, reason, reverses_entry_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        input.userId,
        input.kind,
        input.delta,
        input.before,
        input.after,
        input.roundId,
        input.actorId,
        input.reason,
        input.reversesEntryId,
      ],
    );
    return result.rows[0]!.id as string;
  }
}
