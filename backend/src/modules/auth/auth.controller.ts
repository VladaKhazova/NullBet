import { Router } from "express";
import type { Config } from "../../config/env.js";
import {
  cookieName,
  cookieOptions,
  principal,
  rateLimit,
  requireSession,
} from "../../http/session.middleware.js";
import { AuthService, loginSchema, registerSchema } from "./auth.service.js";
import type { UserRepository } from "../users/user.repository.js";

export class AuthController {
  readonly router = Router();

  constructor(auth: AuthService, users: UserRepository, config: Config) {
    this.router.use(rateLimit(20, 15 * 60 * 1000));
    this.router.post("/register", async (req, res) => {
      const session = await auth.register(
        registerSchema.parse(req.body),
        req.cookies?.[cookieName(config)],
      );
      res.cookie(cookieName(config), session.token, cookieOptions(config));
      res.status(201).json({
        user: await users.profile(session.userId),
        csrfToken: session.csrfToken,
      });
    });
    this.router.post("/login", async (req, res) => {
      const dto = loginSchema.parse(req.body);
      const session = await auth.login(dto, req.cookies?.[cookieName(config)]);
      res.cookie(cookieName(config), session.token, {
        ...cookieOptions(config),
        ...(dto.rememberMe ? { expires: session.expiresAt } : {}),
      });
      res.json({
        user: await users.profile(session.userId),
        csrfToken: session.csrfToken,
      });
    });
    this.router.post("/logout", requireSession, async (req, res) => {
      await auth.logout(principal(req));
      res.clearCookie(cookieName(config), cookieOptions(config));
      res.sendStatus(204);
    });
  }
}
