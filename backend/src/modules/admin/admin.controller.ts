import { Router } from "express";
import { z } from "zod";
import { principal, requireAdmin } from "../../http/session.middleware.js";
import {
  commandKey,
  gameSchema,
  idSchema,
  pageArgs,
  paramId,
  reasonSchema,
  versionSchema,
} from "../../http/validation.js";
import type { GameSettingsRepository } from "../games/game-settings.repository.js";
import type { AdminRepository } from "./admin.repository.js";
import type { AdminService } from "./admin.service.js";

const dates = z
  .object({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (value) =>
      !value.from || !value.to || new Date(value.from) < new Date(value.to),
    "Начало периода должно быть раньше окончания",
  );

export class AdminController {
  readonly router = Router();
  constructor(
    repository: AdminRepository,
    service: AdminService,
    games: GameSettingsRepository,
  ) {
    this.router.use(requireAdmin);
    this.router.get("/overview", async (req, res) => {
      const range = dates.parse(req.query);
      const to = range.to ?? new Date().toISOString();
      const from =
        range.from ??
        new Date(new Date(to).getTime() - 7 * 86400000).toISOString();
      dates.parse({ from, to });
      res.json(
        await repository.overview(
          from,
          to,
          gameSchema.optional().parse(req.query.game),
        ),
      );
    });
    this.router.get("/users", async (req, res) => {
      const page = pageArgs(req.query);
      res.json({
        ...(await repository.users(
          z.string().max(100).default("").parse(req.query.search),
          page,
        )),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.get("/users/:id", async (req, res) => {
      res.json(await repository.user(paramId(req)));
    });
    this.router.get("/users/:id/wallet-entries", async (req, res) => {
      const page = pageArgs(req.query);
      res.json({
        ...(await repository.entries(paramId(req), page)),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.post("/users/:id/wallet-adjustments", async (req, res) => {
      const dto = z
        .object({
          delta: z
            .number()
            .int()
            .min(-1000000000)
            .max(1000000000)
            .refine((value) => value !== 0),
          reason: reasonSchema,
          reversesEntryId: idSchema.optional(),
        })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(
          await service.adjust(
            principal(req).id,
            commandKey(req),
            paramId(req),
            dto,
            req.requestId,
          ),
        );
    });
    this.router.put("/users/:id/play-restriction", async (req, res) => {
      const dto = z
        .object({
          restricted: z.boolean(),
          reason: reasonSchema,
          expectedVersion: versionSchema,
        })
        .strict()
        .parse(req.body);
      res.json(
        await service.restrict(
          principal(req).id,
          commandKey(req),
          paramId(req),
          dto,
          req.requestId,
        ),
      );
    });
    this.router.get("/rounds", async (req, res) => {
      const page = pageArgs(req.query);
      const filter = z
        .object({
          game: gameSchema.optional(),
          userId: idSchema.optional(),
          status: z.enum(["active", "won", "lost", "cashed_out"]).optional(),
        })
        .parse(req.query);
      res.json({
        ...(await repository.rounds(
          { ...filter, ...dates.parse(req.query) },
          page,
        )),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.get("/rounds/:id", async (req, res) => {
      res.json(await repository.round(paramId(req)));
    });
    this.router.get("/duels", async (req, res) => {
      const page = pageArgs(req.query);
      const filter = z
        .object({
          game: z.enum(["dice", "sic-bo"]).optional(),
          ownerId: idSchema.optional(),
          status: z.enum(["active", "finished"]).optional(),
        })
        .parse(req.query);
      res.json({
        ...(await repository.duelList(filter, page)),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.get("/duels/:id", async (req, res) => {
      const page = pageArgs(req.query);
      res.json({
        ...(await repository.duel(paramId(req), page)),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.get("/games", async (_req, res) => {
      res.json({ items: await games.list(), rulesUrl: "/api/v1/games" });
    });
    this.router.put("/games/:game/availability", async (req, res) => {
      const dto = z
        .object({
          acceptingNewRounds: z.boolean(),
          message: z.string().trim().max(300).default(""),
          reason: reasonSchema,
          expectedVersion: versionSchema,
        })
        .strict()
        .parse(req.body);
      res.json(
        await service.availability(
          principal(req).id,
          commandKey(req),
          gameSchema.parse(req.params.game),
          dto,
          req.requestId,
        ),
      );
    });
    this.router.get("/audit-log", async (req, res) => {
      const page = pageArgs(req.query);
      const filter = z
        .object({
          actorId: idSchema.optional(),
          action: z.string().max(100).optional(),
          targetId: z.string().max(100).optional(),
        })
        .parse(req.query);
      res.json({
        ...(await repository.audit(
          { ...filter, ...dates.parse(req.query) },
          page,
        )),
        page: page.page,
        limit: page.limit,
      });
    });
  }
}
