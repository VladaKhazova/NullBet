import type { Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { CommandRepository } from "../commands/command.repository.js";
import type { UserRepository } from "../users/user.repository.js";
import type { GameSettingsRepository } from "../games/game-settings.repository.js";
import type { RandomSource } from "../games/random-source.js";
import {
  sicBoPayout,
  sicBoResult,
  type SicBoBet,
} from "../games/sic-bo/sic-bo.rules.js";
import {
  diceResult,
  diceParity,
  dicePayout,
} from "../games/dice/dice.rules.js";
import {
  DuelRepository,
  type Duel,
  type DuelPlayer,
} from "./duel.repository.js";

export interface DuelBet {
  seat: number;
  stake: number;
  bet: SicBoBet;
}

export class DuelService {
  constructor(
    private readonly commands: CommandRepository,
    private readonly settings: GameSettingsRepository,
    private readonly users: UserRepository,
    private readonly duels: DuelRepository,
    private readonly random: RandomSource,
  ) {}

  create(userId: string, key: string, game: Duel["game"], names: string[]) {
    return this.commands.execute(
      userId,
      `${game}.duel.create`,
      key,
      { names },
      async (sql) => {
        await this.settings.allowNew(sql, userId, game);
        const response = await sql.query<Duel>(
          "INSERT INTO duels(owner_id,game) VALUES ($1,$2) RETURNING *",
          [userId, game],
        );
        const duel = response.rows[0]!;
        for (const seat of [1, 2]) {
          await sql.query(
            "INSERT INTO duel_players(duel_id, seat, nickname) VALUES ($1,$2,$3)",
            [duel.id, seat, names[seat - 1]],
          );
        }
        return this.duels.view(sql, duel);
      },
    );
  }

  private async active(
    sql: Sql,
    userId: string,
    id: string,
    game: Duel["game"],
    version: number,
  ) {
    await this.users.lock(sql, userId);
    const duel = await this.duels.owned(sql, userId, id, game, true);
    if (duel.status !== "active")
      throw new HttpError(409, "DUEL_FINISHED", "Дуэль завершена");
    if (duel.version !== version)
      throw new HttpError(409, "STALE_VERSION", "Обновите состояние дуэли");
    return duel;
  }

  private async save(sql: Sql, duel: Duel) {
    duel.version += 1;
    await sql.query(
      `UPDATE duels SET status=$1, phase=$2, current_player=$3, version=$4,
      finished_at=CASE WHEN $1='finished' THEN now() ELSE NULL END WHERE id=$5`,
      [duel.status, duel.phase, duel.current_player, duel.version, duel.id],
    );
    return this.duels.view(sql, duel);
  }

  private async round(sql: Sql, id: string, result: unknown, bets: unknown) {
    await sql.query(
      `INSERT INTO duel_rounds(duel_id, number, result, bets)
      SELECT $1, COALESCE(max(number),0)+1, $2, $3 FROM duel_rounds WHERE duel_id=$1`,
      [id, JSON.stringify(result), JSON.stringify(bets)],
    );
  }

  private async settle(
    sql: Sql,
    id: string,
    player: DuelPlayer,
    stake: number,
    payout: number,
  ) {
    if (player.balance < stake)
      throw new HttpError(
        409,
        "INSUFFICIENT_BALANCE",
        "Недостаточно типсов у участника",
      );
    player.balance += payout - stake;
    if (!Number.isSafeInteger(player.balance))
      throw new HttpError(409, "BALANCE_LIMIT", "Превышен предел баланса");
    await sql.query(
      "UPDATE duel_players SET balance=$1 WHERE duel_id=$2 AND seat=$3",
      [player.balance, id, player.seat],
    );
  }

  rollDice(
    userId: string,
    key: string,
    id: string,
    dto: { stake: number; bet: "even" | "odd"; expectedVersion: number },
  ) {
    return this.commands.execute(
      userId,
      `dice.roll:${id}`,
      key,
      dto,
      async (sql) => {
        const duel = await this.active(
          sql,
          userId,
          id,
          "dice",
          dto.expectedVersion,
        );
        if (duel.phase !== "ready")
          throw new HttpError(
            409,
            "PASS_TURN_FIRST",
            "Передайте ход следующему игроку",
          );
        const players = await this.duels.players(sql, id);
        const player = players.find(
          (player) => player.seat === duel.current_player,
        )!;
        const result = diceResult(
          Array.from({ length: 2 }, () => this.random.integer(1, 7)),
        );
        const parity = diceParity(result.dice);
        const payout = dicePayout(dto.stake, dto.bet, result.dice);
        await this.settle(sql, id, player, dto.stake, payout);
        await this.round(sql, id, { ...result, parity }, [
          {
            seat: player.seat,
            stake: dto.stake,
            bet: dto.bet,
            payout,
            net: payout - dto.stake,
          },
        ]);
        duel.phase = "result";
        if (player.balance === 0) duel.status = "finished";
        return this.save(sql, duel);
      },
    );
  }

  pass(userId: string, key: string, id: string, expectedVersion: number) {
    return this.commands.execute(
      userId,
      `dice.pass:${id}`,
      key,
      { expectedVersion },
      async (sql) => {
        const duel = await this.active(
          sql,
          userId,
          id,
          "dice",
          expectedVersion,
        );
        if (duel.phase !== "result")
          throw new HttpError(409, "ROLL_FIRST", "Сначала бросьте кубики");
        duel.current_player = duel.current_player === 1 ? 2 : 1;
        duel.phase = "ready";
        return this.save(sql, duel);
      },
    );
  }

  sicBo(
    userId: string,
    key: string,
    id: string,
    dto: { expectedVersion: number; bets: DuelBet[] },
  ) {
    return this.commands.execute(
      userId,
      `sic-bo.round:${id}`,
      key,
      dto,
      async (sql) => {
        const duel = await this.active(
          sql,
          userId,
          id,
          "sic-bo",
          dto.expectedVersion,
        );
        const players = await this.duels.players(sql, id);
        const dice = Array.from({ length: 3 }, () => this.random.integer(1, 7));
        const bets = [];
        for (const bet of dto.bets) {
          const player = players.find((player) => player.seat === bet.seat)!;
          const payout = sicBoPayout(bet.stake, bet.bet, dice);
          await this.settle(sql, id, player, bet.stake, payout);
          bets.push({ ...bet, payout, net: payout - bet.stake });
        }
        await this.round(sql, id, sicBoResult(dice), bets);
        duel.phase = "result";
        if (players.some((player) => player.balance === 0))
          duel.status = "finished";
        return this.save(sql, duel);
      },
    );
  }

  finish(
    userId: string,
    key: string,
    id: string,
    game: Duel["game"],
    expectedVersion: number,
  ) {
    return this.commands.execute(
      userId,
      `${game}.finish:${id}`,
      key,
      { expectedVersion },
      async (sql) => {
        const duel = await this.active(sql, userId, id, game, expectedVersion);
        duel.status = "finished";
        return this.save(sql, duel);
      },
    );
  }
}
