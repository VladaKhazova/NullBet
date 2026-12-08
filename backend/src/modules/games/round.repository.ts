import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { Game } from "../../http/validation.js";

export interface Round {
  id: string;
  user_id: string;
  game: Game;
  status: string;
  stake: number;
  payout: number;
  result: Record<string, unknown>;
  rules_version: string;
  version: number;
  created_at: Date;
  finished_at: Date | null;
}
export function roundRdo(round: Round) {
  return {
    roundId: round.id,
    game: round.game,
    status: round.status,
    stake: round.stake,
    payout: round.payout,
    net: round.status === "active" ? null : round.payout - round.stake,
    result: round.result,
    rulesVersion: round.rules_version,
    version: round.version,
    createdAt: round.created_at,
    finishedAt: round.finished_at,
  };
}

export class RoundRepository {
  constructor(private readonly database: Database) {}

  async create(
    sql: Sql,
    userId: string,
    game: Game,
    stake: number,
    status: string,
    payout = 0,
    result: unknown = {},
  ) {
    const response = await sql.query<Round>(
      `INSERT INTO game_rounds(user_id, game, stake, status, payout, result, finished_at)
      VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $4 = 'active' THEN NULL ELSE now() END) RETURNING *`,
      [userId, game, stake, status, payout, JSON.stringify(result)],
    );
    return response.rows[0]!;
  }

  async owned(sql: Sql, id: string, userId: string, lock = false) {
    const result = await sql.query<Round>(
      `SELECT * FROM game_rounds WHERE id = $1 AND user_id = $2${lock ? " FOR UPDATE" : ""}`,
      [id, userId],
    );
    if (!result.rows[0])
      throw new HttpError(404, "ROUND_NOT_FOUND", "Партия не найдена");
    return result.rows[0];
  }

  async history(
    userId: string,
    game: Game | undefined,
    limit: number,
    offset: number,
  ) {
    const values = [userId, game ?? null];
    const filter = "user_id = $1 AND ($2::text IS NULL OR game = $2)";
    const [rows, count] = await Promise.all([
      this.database.query<Round>(
        `SELECT * FROM game_rounds WHERE ${filter} ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4`,
        [...values, limit, offset],
      ),
      this.database.query(
        `SELECT count(*)::int AS total FROM game_rounds WHERE ${filter}`,
        values,
      ),
    ]);
    return { items: rows.rows.map(roundRdo), total: count.rows[0]!.total };
  }
}
