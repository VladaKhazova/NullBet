import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import { z } from "zod";
import type { Config } from "../../config/env.js";
import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { WalletService } from "../wallet/wallet.service.js";

const password = z.string().min(8).max(128);
export const registerSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    nickname: z.string().trim().min(2).max(30),
    password,
    passwordConfirmation: z.string().optional(),
    avatar: z
      .enum(["cloud", "mint", "peach", "lavender", "clover", "moon"])
      .default("cloud"),
  })
  .strict()
  .refine(
    (value) =>
      value.passwordConfirmation === undefined ||
      value.password === value.passwordConfirmation,
    { path: ["passwordConfirmation"], message: "Пароли должны совпадать" },
  );
export const loginSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    password: z.string().min(1).max(128),
    rememberMe: z.boolean().default(false),
  })
  .strict();

export interface Principal {
  id: string;
  role: "user" | "admin";
  tokenHash: string;
  csrfToken: string;
}
export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export class AuthService {
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly database: Database,
    private readonly wallet: WalletService,
    private readonly config: Config,
  ) {
    this.dummyHash = argon2.hash(randomBytes(32), { type: argon2.argon2id });
  }

  private async createSession(
    sql: Sql,
    userId: string,
    remember: boolean,
    oldToken?: string,
  ) {
    if (oldToken)
      await sql.query("DELETE FROM auth_sessions WHERE token_hash = $1", [
        tokenHash(oldToken),
      ]);
    await sql.query("DELETE FROM auth_sessions WHERE expires_at <= now()");
    const token = randomBytes(32).toString("hex");
    const csrfToken = randomBytes(32).toString("hex");
    const days = remember
      ? this.config.REMEMBER_SESSION_DAYS
      : this.config.SESSION_DAYS;
    const expiresAt = new Date(Date.now() + days * 86400000);
    await sql.query(
      `INSERT INTO auth_sessions(token_hash, user_id, csrf_token, expires_at)
      VALUES ($1,$2,$3,$4)`,
      [tokenHash(token), userId, csrfToken, expiresAt],
    );
    return { token, csrfToken, expiresAt, userId };
  }

  async register(dto: z.infer<typeof registerSchema>, oldToken?: string) {
    const hash = await argon2.hash(dto.password, { type: argon2.argon2id });
    return this.database.transaction(async (sql) => {
      const result = await sql.query(
        `INSERT INTO users(email, nickname, avatar, password_hash, nickname_search)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [
          dto.email,
          dto.nickname,
          dto.avatar,
          hash,
          dto.nickname.normalize("NFC").toLowerCase(),
        ],
      );
      const id = result.rows[0]!.id as string;
      await sql.query("INSERT INTO wallets(user_id) VALUES ($1)", [id]);
      await this.wallet.change(sql, {
        userId: id,
        delta: 100,
        kind: "initial",
      });
      return this.createSession(sql, id, false, oldToken);
    });
  }

  async login(dto: z.infer<typeof loginSchema>, oldToken?: string) {
    const result = await this.database.query(
      "SELECT id, password_hash FROM users WHERE email = $1",
      [dto.email],
    );
    const user = result.rows[0];
    const valid = await argon2.verify(
      user?.password_hash ?? (await this.dummyHash),
      dto.password,
    );
    if (!user || !valid)
      throw new HttpError(
        401,
        "INVALID_CREDENTIALS",
        "Неверный email или пароль",
      );
    return this.database.transaction((sql) =>
      this.createSession(sql, user.id, dto.rememberMe, oldToken),
    );
  }

  async authenticate(token: string): Promise<Principal | undefined> {
    if (!/^[a-f0-9]{64}$/.test(token)) return undefined;
    const hash = tokenHash(token);
    const result = await this.database.query(
      `SELECT u.id, u.role, s.csrf_token FROM auth_sessions s
      JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hash],
    );
    const row = result.rows[0];
    return row
      ? {
          id: row.id,
          role: row.role,
          csrfToken: row.csrf_token,
          tokenHash: hash,
        }
      : undefined;
  }

  async logout(principal: Principal) {
    await this.database.query(
      "DELETE FROM auth_sessions WHERE token_hash = $1",
      [principal.tokenHash],
    );
  }
}
