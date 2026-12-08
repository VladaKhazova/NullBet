import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import pino from "pino";
import swaggerUi from "swagger-ui-express";
import { parse } from "yaml";
import { z } from "zod";
import type { Config } from "./config/env.js";
import { Database } from "./database/database.js";
import { errorHandler, HttpError } from "./http/errors.js";
import {
  csrfProtection,
  rateLimit,
  sessionMiddleware,
} from "./http/session.middleware.js";
import { pageArgs } from "./http/validation.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { AuthController } from "./modules/auth/auth.controller.js";
import { UserRepository } from "./modules/users/user.repository.js";
import { UserController } from "./modules/users/user.controller.js";
import { WalletRepository } from "./modules/wallet/wallet.repository.js";
import { WalletService } from "./modules/wallet/wallet.service.js";
import { CommandRepository } from "./modules/commands/command.repository.js";
import { GameSettingsRepository } from "./modules/games/game-settings.repository.js";
import { RoundRepository } from "./modules/games/round.repository.js";
import { InstantGameService } from "./modules/games/instant-game.service.js";
import { MinesService } from "./modules/games/mines/mines.service.js";
import {
  CryptoRandomSource,
  type RandomSource,
} from "./modules/games/random-source.js";
import { GamesController } from "./modules/games/games.controller.js";
import { DuelRepository } from "./modules/duels/duel.repository.js";
import { DuelService } from "./modules/duels/duel.service.js";
import { LeaderboardRepository } from "./modules/leaderboard/leaderboard.repository.js";
import { AuditRepository } from "./modules/admin/audit/audit.repository.js";
import { AdminRepository } from "./modules/admin/admin.repository.js";
import { AdminService } from "./modules/admin/admin.service.js";
import { AdminController } from "./modules/admin/admin.controller.js";

export async function createApp(
  database: Database,
  config: Config,
  random: RandomSource = new CryptoRandomSource(),
) {
  const logger = pino({
    level: config.NODE_ENV === "test" ? "silent" : "info",
    redact: ["password", "token", "csrfToken"],
  });
  const users = new UserRepository(database);
  const wallet = new WalletService(new WalletRepository());
  const commands = new CommandRepository(database);
  const settings = new GameSettingsRepository(database, users);
  const rounds = new RoundRepository(database);
  const auth = new AuthService(database, wallet, config);
  const duelRepository = new DuelRepository(database);
  const duels = new DuelService(
    commands,
    settings,
    users,
    duelRepository,
    random,
  );
  const instant = new InstantGameService(
    commands,
    settings,
    wallet,
    rounds,
    random,
  );
  const mines = new MinesService(
    database,
    commands,
    settings,
    users,
    wallet,
    rounds,
    random,
  );
  const leaderboard = new LeaderboardRepository(database);
  const audit = new AuditRepository();
  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY === "true") app.set("trust proxy", 1);
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    const requestPath = req.path;
    res.set("X-Request-Id", req.requestId);
    res.once("finish", () =>
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          path: requestPath,
          status: res.statusCode,
        },
        "HTTP",
      ),
    );
    next();
  });
  app.use(helmet());
  app.use(
    cors({
      origin: new URL(config.FRONTEND_ORIGIN).origin,
      credentials: true,
      allowedHeaders: ["Content-Type", "X-CSRF-Token", "Idempotency-Key"],
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());
  app.get("/health", async (_req, res) => {
    await database.query("SELECT 1");
    res.json({ status: "ok" });
  });
  const specification = parse(
    await readFile(
      new URL("../specification/openapi.yaml", import.meta.url),
      "utf8",
    ),
  );
  app.get("/openapi.json", (_req, res) => {
    res.json(specification);
  });
  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(specification));
  app.use(
    "/api/v1",
    rateLimit(300, 60000),
    sessionMiddleware(auth, config),
    csrfProtection(config),
  );
  app.use("/api/v1/auth", new AuthController(auth, users, config).router);
  app.use("/api/v1/me", new UserController(database, users, rounds).router);
  app.use(
    "/api/v1/games",
    new GamesController(settings, instant, mines, duels, duelRepository, rounds)
      .router,
  );
  app.get("/api/v1/leaderboard", async (req, res) => {
    const page = pageArgs(req.query);
    const q = z.string().max(100).default("").parse(req.query.q);
    res.json({
      ...(await leaderboard.list(
        q,
        page.limit,
        page.offset,
        req.principal?.id,
      )),
      page: page.page,
      limit: page.limit,
    });
  });
  app.use(
    "/api/v1/admin",
    new AdminController(
      new AdminRepository(database, duelRepository),
      new AdminService(commands, users, wallet, audit),
      settings,
    ).router,
  );
  app.use((_req, _res) => {
    throw new HttpError(404, "NOT_FOUND", "Маршрут не найден");
  });
  app.use(errorHandler(logger));
  return app;
}
