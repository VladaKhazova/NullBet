import type { Sql } from "../../database/database.js";
import type { Game } from "../../http/validation.js";
import type { CommandRepository } from "../commands/command.repository.js";
import type { WalletService } from "../wallet/wallet.service.js";
import type { GameSettingsRepository } from "./game-settings.repository.js";
import type { RandomSource } from "./random-source.js";
import { RoundRepository, roundRdo } from "./round.repository.js";
import {
  roulettePayout,
  rouletteResult,
  type RouletteBet,
} from "./roulette/roulette.rules.js";
import { slotsResult } from "./slots/slots.rules.js";
import {
  sicBoPayout,
  sicBoResult,
  type SicBoBet,
} from "./sic-bo/sic-bo.rules.js";

export class InstantGameService {
  constructor(
    private readonly commands: CommandRepository,
    private readonly settings: GameSettingsRepository,
    private readonly wallet: WalletService,
    private readonly rounds: RoundRepository,
    private readonly random: RandomSource,
  ) {}

  private play(
    userId: string,
    key: string,
    game: Game,
    payload: { stake: number },
    resolve: () => { payout: number; result: unknown },
  ) {
    return this.commands.execute(
      userId,
      `${game}.play`,
      key,
      payload,
      async (sql: Sql) => {
        await this.settings.allowNew(sql, userId, game);
        const { payout, result } = resolve();
        const round = await this.rounds.create(
          sql,
          userId,
          game,
          payload.stake,
          payout ? "won" : "lost",
          payout,
          result,
        );
        const debit = await this.wallet.change(sql, {
          userId,
          delta: -payload.stake,
          kind: "stake",
          roundId: round.id,
        });
        const credit = payout
          ? await this.wallet.change(sql, {
              userId,
              delta: payout,
              kind: "payout",
              roundId: round.id,
            })
          : debit;
        return { ...roundRdo(round), balance: credit.balanceAfter };
      },
    );
  }

  roulette(
    userId: string,
    key: string,
    dto: { stake: number; bet: RouletteBet },
  ) {
    return this.play(userId, key, "roulette", dto, () => {
      const number = this.random.integer(0, 37);
      return {
        result: { ...rouletteResult(number), bet: dto.bet },
        payout: roulettePayout(dto.stake, dto.bet, number),
      };
    });
  }
  slots(userId: string, key: string, dto: { stake: number }) {
    return this.play(userId, key, "slots", dto, () => {
      const result = slotsResult(this.random);
      return { result, payout: dto.stake * result.multiplier };
    });
  }
  sicBo(userId: string, key: string, dto: { stake: number; bet: SicBoBet }) {
    return this.play(userId, key, "sic-bo", dto, () => {
      const dice = Array.from({ length: 3 }, () => this.random.integer(1, 7));
      return {
        result: { ...sicBoResult(dice), bet: dto.bet },
        payout: sicBoPayout(dto.stake, dto.bet, dice),
      };
    });
  }
}
