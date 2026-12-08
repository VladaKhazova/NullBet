import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";

export interface Duel {
  id: string;
  owner_id: string;
  game: "dice" | "sic-bo";
  status: "active" | "finished";
  current_player: number;
  phase: "ready" | "result";
  version: number;
}
export interface DuelPlayer {
  seat: number;
  nickname: string;
  balance: number;
}

export class DuelRepository {
  constructor(private readonly database: Database) {}

  async owned(
    sql: Sql,
    userId: string,
    id: string,
    game: Duel["game"],
    lock = false,
  ) {
    const result = await sql.query<Duel>(
      `SELECT * FROM duels WHERE id=$1 AND owner_id=$2 AND game=$3${lock ? " FOR UPDATE" : ""}`,
      [id, userId, game],
    );
    if (!result.rows[0])
      throw new HttpError(404, "DUEL_NOT_FOUND", "Дуэль не найдена");
    return result.rows[0];
  }
  async players(sql: Sql, id: string) {
    return (
      await sql.query<DuelPlayer>(
        "SELECT seat, nickname, balance FROM duel_players WHERE duel_id=$1 ORDER BY seat",
        [id],
      )
    ).rows;
  }
  async view(sql: Sql, duel: Duel) {
    const players = await this.players(sql, duel.id);
    const last = await sql.query(
      'SELECT id, number, bets, result, created_at AS "createdAt" FROM duel_rounds WHERE duel_id=$1 ORDER BY number DESC LIMIT 1',
      [duel.id],
    );
    return {
      duelId: duel.id,
      game: duel.game,
      status: duel.status,
      phase: duel.phase,
      currentPlayer: duel.current_player,
      version: duel.version,
      players,
      lastRound: last.rows[0] ?? null,
    };
  }
  async get(userId: string, id: string, game: Duel["game"]) {
    return this.database.transaction(async (sql) => {
      // A shared lock keeps the duel, player balances and latest round in one logical snapshot.
      const result = await sql.query<Duel>(
        "SELECT * FROM duels WHERE id=$1 AND owner_id=$2 AND game=$3 FOR SHARE",
        [id, userId, game],
      );
      if (!result.rows[0])
        throw new HttpError(404, "DUEL_NOT_FOUND", "Дуэль не найдена");
      return this.view(sql, result.rows[0]);
    });
  }
}
