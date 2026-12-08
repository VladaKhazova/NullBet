import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { Game } from "../../http/validation.js";
import type { UserRepository } from "../users/user.repository.js";

export class GameSettingsRepository {
  constructor(
    private readonly database: Database,
    private readonly users: UserRepository,
  ) {}

  async allowNew(sql: Sql, userId: string, game: Game) {
    const user = await this.users.lock(sql, userId);
    if (user.play_restricted_at)
      throw new HttpError(403, "PLAY_RESTRICTED", "Новые игры приостановлены");
    const settings = await sql.query(
      "SELECT * FROM game_settings WHERE game = $1 FOR SHARE",
      [game],
    );
    if (!settings.rows[0]?.accepting_new_rounds) {
      throw new HttpError(
        409,
        "GAME_UNAVAILABLE",
        settings.rows[0]?.message || "Новые раунды временно недоступны",
      );
    }
  }

  async list() {
    return (
      await this.database
        .query(`SELECT game, accepting_new_rounds AS "acceptingNewRounds", message, version
      FROM game_settings ORDER BY game`)
    ).rows;
  }
}
