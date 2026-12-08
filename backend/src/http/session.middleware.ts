import { timingSafeEqual } from "node:crypto";
import type { CookieOptions, RequestHandler, Request } from "express";
import type { Config } from "../config/env.js";
import type { AuthService } from "../modules/auth/auth.service.js";
import { HttpError } from "./errors.js";

export function cookieName(config: Config) {
  return config.NODE_ENV === "production"
    ? "__Host-nullbet.sid"
    : "nullbet.sid";
}
export function cookieOptions(config: Config): CookieOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  };
}

export function sessionMiddleware(
  auth: AuthService,
  config: Config,
): RequestHandler {
  return async (req, _res, next) => {
    const cookie: unknown = req.cookies?.[cookieName(config)];
    if (typeof cookie === "string")
      req.principal = await auth.authenticate(cookie);
    next();
  };
}

export const requireSession: RequestHandler = (req, _res, next) => {
  if (!req.principal)
    throw new HttpError(401, "UNAUTHORIZED", "Войдите в аккаунт");
  next();
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.principal)
    throw new HttpError(401, "UNAUTHORIZED", "Войдите в аккаунт");
  if (req.principal.role !== "admin")
    throw new HttpError(403, "FORBIDDEN", "Требуются права администратора");
  next();
};

export function principal(req: Request) {
  if (!req.principal)
    throw new HttpError(401, "UNAUTHORIZED", "Войдите в аккаунт");
  return req.principal;
}

export function csrfProtection(config: Config): RequestHandler {
  return (req, _res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.get("Origin");
    if (origin && origin !== new URL(config.FRONTEND_ORIGIN).origin) {
      throw new HttpError(
        403,
        "INVALID_ORIGIN",
        "Недопустимый источник запроса",
      );
    }
    if (req.principal) {
      const supplied = Buffer.from(req.get("X-CSRF-Token") ?? "");
      const expected = Buffer.from(req.principal.csrfToken);
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      ) {
        throw new HttpError(
          403,
          "INVALID_CSRF_TOKEN",
          "Обновите данные сессии",
        );
      }
    }
    next();
  };
}

export function rateLimit(maximum: number, windowMs: number): RequestHandler {
  const buckets = new Map<string, { count: number; expires: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? "unknown";
    if (buckets.size > 10000) {
      for (const [address, bucket] of buckets)
        if (bucket.expires <= now) buckets.delete(address);
      if (buckets.size > 10000)
        throw new HttpError(429, "RATE_LIMIT", "Повторите запрос позже");
    }
    let bucket = buckets.get(key);
    if (!bucket || bucket.expires <= now) {
      bucket = { count: 0, expires: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > maximum) {
      res.set("Retry-After", String(Math.ceil((bucket.expires - now) / 1000)));
      throw new HttpError(429, "RATE_LIMIT", "Слишком много запросов");
    }
    next();
  };
}
