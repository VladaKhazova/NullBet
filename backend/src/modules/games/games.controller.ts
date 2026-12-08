import { Router } from "express";
import { z } from "zod";
import { principal, requireSession } from "../../http/session.middleware.js";
import {
  commandKey,
  paramId,
  stakeSchema,
  versionSchema,
} from "../../http/validation.js";
import type { DuelRepository } from "../duels/duel.repository.js";
import type { DuelService } from "../duels/duel.service.js";
import type { GameSettingsRepository } from "./game-settings.repository.js";
import type { InstantGameService } from "./instant-game.service.js";
import type { MinesService } from "./mines/mines.service.js";
import {
  rouletteBetSchema,
  wheelOrder,
  rouletteResult,
} from "./roulette/roulette.rules.js";
import { sicBoBetSchema } from "./sic-bo/sic-bo.rules.js";
import { slotsMultipliers, slotsSymbols } from "./slots/slots.rules.js";
import { minesMultiplierHundredths } from "./mines/mines.rules.js";
import type { RoundRepository } from "./round.repository.js";
import { pageArgs } from "../../http/validation.js";

const versionBody = z.object({ expectedVersion: versionSchema }).strict();
const createDuel = z
  .object({
    names: z
      .tuple([
        z.string().trim().min(1).max(30),
        z.string().trim().min(1).max(30),
      ])
      .default(["Игрок 1", "Игрок 2"]),
  })
  .strict();

export class GamesController {
  readonly router = Router();

  constructor(
    settings: GameSettingsRepository,
    instant: InstantGameService,
    mines: MinesService,
    duels: DuelService,
    duelRepository: DuelRepository,
    rounds: RoundRepository,
  ) {
    this.router.get("/", async (_req, res) => {
      res.json({
        games: await settings.list(),
        rules: {
          version: "1",
          stake: { min: 1, max: 10000 },
          payoutIncludesStake: true,
          slots: {
            symbols: slotsSymbols,
            multipliers: slotsMultipliers,
            winningLine: [3, 4, 5],
            probabilityPerSymbol: "1/3",
          },
          roulette: {
            wheel: wheelOrder.map(rouletteResult),
            colorMultiplier: 2,
            parityMultiplier: 2,
            numberMultiplier: 36,
          },
          mines: {
            size: 25,
            minMines: 1,
            maxMines: 24,
            multipliers: Array.from({ length: 24 }, (_, index) => {
              const mineCount = index + 1;
              return {
                mineCount,
                values: Array.from(
                  { length: 25 - mineCount },
                  (_, opened) =>
                    Number(minesMultiplierHundredths(mineCount, opened + 1)) /
                    100,
                ),
              };
            }),
          },
          dice: { players: 2, startingBalance: 100, winMultiplier: 2 },
          sicBo: {
            small: [4, 10],
            big: [11, 17],
            tripleWins: false,
            winMultiplier: 2,
            startingDuelBalance: 100,
          },
        },
      });
    });
    this.router.use(requireSession);
    this.router.post("/slots/spins", async (req, res) => {
      const dto = z.object({ stake: stakeSchema }).strict().parse(req.body);
      res
        .status(201)
        .json(await instant.slots(principal(req).id, commandKey(req), dto));
    });
    this.router.post("/roulette/spins", async (req, res) => {
      const dto = z
        .object({ stake: stakeSchema, bet: rouletteBetSchema })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(await instant.roulette(principal(req).id, commandKey(req), dto));
    });
    this.router.get("/roulette/history", async (req, res) => {
      const page = pageArgs(req.query);
      res.json({
        ...(await rounds.history(
          principal(req).id,
          "roulette",
          page.limit,
          page.offset,
        )),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.post("/sic-bo/rounds", async (req, res) => {
      const dto = z
        .object({ stake: stakeSchema, bet: sicBoBetSchema })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(await instant.sicBo(principal(req).id, commandKey(req), dto));
    });
    this.router.get("/mines/rounds/active", async (req, res) => {
      res.json({ round: await mines.active(principal(req).id) });
    });
    this.router.get("/mines/rounds/:id", async (req, res) => {
      res.json(await mines.detail(principal(req).id, paramId(req)));
    });
    this.router.post("/mines/rounds", async (req, res) => {
      const dto = z
        .object({
          stake: stakeSchema,
          mineCount: z.number().int().min(1).max(24),
        })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(await mines.start(principal(req).id, commandKey(req), dto));
    });
    this.router.post("/mines/rounds/:id/reveal", async (req, res) => {
      const dto = versionBody
        .extend({ cellIndex: z.number().int().min(0).max(24) })
        .parse(req.body);
      res.json(
        await mines.act(
          principal(req).id,
          commandKey(req),
          paramId(req),
          dto,
          false,
        ),
      );
    });
    this.router.post("/mines/rounds/:id/cashout", async (req, res) => {
      res.json(
        await mines.act(
          principal(req).id,
          commandKey(req),
          paramId(req),
          versionBody.parse(req.body),
          true,
        ),
      );
    });
    for (const game of ["dice", "sic-bo"] as const) {
      this.router.post(`/${game}/duels`, async (req, res) => {
        res
          .status(201)
          .json(
            await duels.create(
              principal(req).id,
              commandKey(req),
              game,
              createDuel.parse(req.body).names,
            ),
          );
      });
      this.router.get(`/${game}/duels/:id`, async (req, res) => {
        res.json(
          await duelRepository.get(principal(req).id, paramId(req), game),
        );
      });
      this.router.post(`/${game}/duels/:id/finish`, async (req, res) => {
        res.json(
          await duels.finish(
            principal(req).id,
            commandKey(req),
            paramId(req),
            game,
            versionBody.parse(req.body).expectedVersion,
          ),
        );
      });
    }
    this.router.post("/dice/duels/:id/roll", async (req, res) => {
      const dto = versionBody
        .extend({ stake: stakeSchema, bet: z.enum(["even", "odd"]) })
        .parse(req.body);
      res.json(
        await duels.rollDice(
          principal(req).id,
          commandKey(req),
          paramId(req),
          dto,
        ),
      );
    });
    this.router.post("/dice/duels/:id/pass", async (req, res) => {
      res.json(
        await duels.pass(
          principal(req).id,
          commandKey(req),
          paramId(req),
          versionBody.parse(req.body).expectedVersion,
        ),
      );
    });
    this.router.post("/sic-bo/duels/:id/rounds", async (req, res) => {
      const dto = versionBody
        .extend({
          bets: z
            .array(
              z
                .object({
                  seat: z.number().int().min(1).max(2),
                  stake: stakeSchema,
                  bet: sicBoBetSchema,
                })
                .strict(),
            )
            .length(2)
            .refine(
              (bets) => new Set(bets.map((bet) => bet.seat)).size === 2,
              "Укажите ставку каждого участника",
            ),
        })
        .parse(req.body);
      res.json(
        await duels.sicBo(
          principal(req).id,
          commandKey(req),
          paramId(req),
          dto,
        ),
      );
    });
  }
}
