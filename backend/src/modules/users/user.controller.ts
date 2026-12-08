import { Router } from "express";
import { principal, requireSession } from "../../http/session.middleware.js";
import { gameSchema, pageArgs } from "../../http/validation.js";
import type { Database } from "../../database/database.js";
import type { RoundRepository } from "../games/round.repository.js";
import type { UserRepository } from "./user.repository.js";

export class UserController {
  readonly router = Router();
  constructor(
    database: Database,
    users: UserRepository,
    rounds: RoundRepository,
  ) {
    this.router.use(requireSession);
    this.router.get("/", async (req, res) => {
      res.json({
        user: await users.profile(principal(req).id),
        csrfToken: principal(req).csrfToken,
      });
    });
    this.router.get("/rounds", async (req, res) => {
      const page = pageArgs(req.query);
      const game = gameSchema.optional().parse(req.query.game);
      res.json({
        ...(await rounds.history(
          principal(req).id,
          game,
          page.limit,
          page.offset,
        )),
        page: page.page,
        limit: page.limit,
      });
    });
    this.router.get("/wallet-entries", async (req, res) => {
      const page = pageArgs(req.query);
      const items = await database.query(
        `SELECT id, kind, delta, balance_before AS "balanceBefore", balance_after AS "balanceAfter",
        round_id AS "roundId", reason, created_at AS "createdAt" FROM wallet_entries WHERE user_id=$1
        ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,
        [principal(req).id, page.limit, page.offset],
      );
      const count = await database.query(
        "SELECT count(*)::int AS total FROM wallet_entries WHERE user_id=$1",
        [principal(req).id],
      );
      res.json({
        items: items.rows,
        total: count.rows[0]!.total,
        page: page.page,
        limit: page.limit,
      });
    });
  }
}
