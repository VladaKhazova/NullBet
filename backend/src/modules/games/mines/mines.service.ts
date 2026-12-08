import type { Database, Sql } from "../../../database/database.js";
import { HttpError } from "../../../http/errors.js";
import type { CommandRepository } from "../../commands/command.repository.js";
import type { WalletService } from "../../wallet/wallet.service.js";
import type { UserRepository } from "../../users/user.repository.js";
import type { GameSettingsRepository } from "../game-settings.repository.js";
import type { RandomSource } from "../random-source.js";
import { RoundRepository, roundRdo, type Round } from "../round.repository.js";
import {
  generateMines,
  minesMultiplierHundredths,
  minesPayout,
} from "./mines.rules.js";

interface MinesState {
  mine_count: number;
  mines: number[];
  opened: number[];
}

export class MinesService {
  constructor(
    private readonly database: Database,
    private readonly commands: CommandRepository,
    private readonly settings: GameSettingsRepository,
    private readonly users: UserRepository,
    private readonly wallet: WalletService,
    private readonly rounds: RoundRepository,
    private readonly random: RandomSource,
  ) {}

  private async state(sql: Sql, roundId: string) {
    return (
      await sql.query<MinesState>(
        "SELECT * FROM mines_states WHERE round_id = $1",
        [roundId],
      )
    ).rows[0]!;
  }

  private view(round: Round, state: MinesState) {
    const openedSafe = state.opened.filter(
      (index) => !state.mines.includes(index),
    ).length;
    return {
      ...roundRdo(round),
      mineCount: state.mine_count,
      opened: state.opened,
      multiplier:
        Number(minesMultiplierHundredths(state.mine_count, openedSafe)) / 100,
      availablePayout:
        round.status === "active" && openedSafe > 0
          ? minesPayout(round.stake, state.mine_count, openedSafe)
          : 0,
      ...(round.status !== "active" ? { mines: state.mines } : {}),
    };
  }

  async active(userId: string) {
    // One SQL statement supplies a consistent snapshot while another request opens a cell.
    const result = await this.database.query<Round & MinesState>(
      `SELECT r.*, s.mine_count, s.mines, s.opened
      FROM game_rounds r JOIN mines_states s ON s.round_id = r.id
      WHERE r.user_id = $1 AND r.game = 'mines' AND r.status = 'active'`,
      [userId],
    );
    const row = result.rows[0];
    return row ? this.view(row, row) : null;
  }

  async detail(userId: string, id: string) {
    const result = await this.database.query<Round & MinesState>(
      `SELECT r.*, s.mine_count, s.mines, s.opened
      FROM game_rounds r JOIN mines_states s ON s.round_id = r.id WHERE r.user_id = $1 AND r.id = $2`,
      [userId, id],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "ROUND_NOT_FOUND", "Партия не найдена");
    return this.view(row, row);
  }

  start(
    userId: string,
    key: string,
    dto: { stake: number; mineCount: number },
  ) {
    return this.commands.execute(
      userId,
      "mines.start",
      key,
      dto,
      async (sql) => {
        await this.settings.allowNew(sql, userId, "mines");
        const existing = await sql.query(
          `SELECT id FROM game_rounds WHERE user_id = $1 AND game = 'mines' AND status = 'active'`,
          [userId],
        );
        if (existing.rows[0])
          throw new HttpError(
            409,
            "ACTIVE_ROUND_EXISTS",
            "Завершите текущую партию",
          );
        const round = await this.rounds.create(
          sql,
          userId,
          "mines",
          dto.stake,
          "active",
        );
        const state: MinesState = {
          mine_count: dto.mineCount,
          mines: generateMines(dto.mineCount, this.random),
          opened: [],
        };
        await sql.query(
          "INSERT INTO mines_states(round_id, mine_count, mines) VALUES ($1,$2,$3)",
          [round.id, state.mine_count, state.mines],
        );
        const debit = await this.wallet.change(sql, {
          userId,
          delta: -dto.stake,
          kind: "stake",
          roundId: round.id,
        });
        return { ...this.view(round, state), balance: debit.balanceAfter };
      },
    );
  }

  act(
    userId: string,
    key: string,
    id: string,
    dto: { expectedVersion: number; cellIndex?: number },
    cashout: boolean,
  ) {
    return this.commands.execute(
      userId,
      `mines.${cashout ? "cashout" : "reveal"}:${id}`,
      key,
      dto,
      async (sql) => {
        await this.users.lock(sql, userId);
        const round = await this.rounds.owned(sql, id, userId, true);
        if (round.game !== "mines")
          throw new HttpError(404, "ROUND_NOT_FOUND", "Партия не найдена");
        if (round.status !== "active")
          throw new HttpError(409, "ROUND_FINISHED", "Партия уже завершена");
        if (round.version !== dto.expectedVersion)
          throw new HttpError(
            409,
            "STALE_VERSION",
            "Обновите состояние партии",
          );
        const state = await this.state(sql, id);
        if (cashout) {
          if (!state.opened.length)
            throw new HttpError(
              409,
              "OPEN_CELL_FIRST",
              "Сначала откройте безопасную клетку",
            );
          round.status = "cashed_out";
        } else {
          const index = dto.cellIndex!;
          if (state.opened.includes(index))
            throw new HttpError(409, "CELL_ALREADY_OPEN", "Клетка уже открыта");
          state.opened.push(index);
          if (state.mines.includes(index)) round.status = "lost";
          else if (state.opened.length === 25 - state.mine_count)
            round.status = "won";
        }
        if (round.status === "cashed_out" || round.status === "won") {
          round.payout = minesPayout(
            round.stake,
            state.mine_count,
            state.opened.length,
          );
          await this.wallet.change(sql, {
            userId,
            delta: round.payout,
            kind: "payout",
            roundId: id,
          });
        }
        round.version += 1;
        round.finished_at = round.status === "active" ? null : new Date();
        await sql.query(
          "UPDATE mines_states SET opened = $1 WHERE round_id = $2",
          [state.opened, id],
        );
        await sql.query(
          `UPDATE game_rounds SET status=$1, payout=$2, version=$3, finished_at=$4,
        result=$5 WHERE id=$6`,
          [
            round.status,
            round.payout,
            round.version,
            round.finished_at,
            JSON.stringify({ opened: state.opened }),
            id,
          ],
        );
        round.result = { opened: state.opened };
        const balance = (
          await sql.query("SELECT balance FROM wallets WHERE user_id = $1", [
            userId,
          ])
        ).rows[0]!.balance;
        return { ...this.view(round, state), balance };
      },
    );
  }
}
