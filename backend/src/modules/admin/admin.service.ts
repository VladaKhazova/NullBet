import type { Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import type { Game } from "../../http/validation.js";
import type { CommandRepository } from "../commands/command.repository.js";
import type { WalletService } from "../wallet/wallet.service.js";
import type { UserRepository } from "../users/user.repository.js";
import type { AuditRepository } from "./audit/audit.repository.js";

export class AdminService {
  constructor(
    private readonly commands: CommandRepository,
    private readonly users: UserRepository,
    private readonly wallet: WalletService,
    private readonly audit: AuditRepository,
  ) {}

  private async admin(sql: Sql, actorId: string) {
    const result = await sql.query("SELECT role FROM users WHERE id=$1", [
      actorId,
    ]);
    if (result.rows[0]?.role !== "admin")
      throw new HttpError(403, "FORBIDDEN", "Требуются права администратора");
  }

  adjust(
    actorId: string,
    key: string,
    userId: string,
    dto: { delta: number; reason: string; reversesEntryId?: string },
    requestId: string,
  ) {
    return this.commands.execute(
      actorId,
      `admin.wallet:${userId}`,
      key,
      dto,
      async (sql) => {
        await this.admin(sql, actorId);
        await this.users.lock(sql, userId);
        if (dto.reversesEntryId) {
          const original = await sql.query(
            `SELECT delta FROM wallet_entries
          WHERE id=$1 AND user_id=$2 AND kind='admin_adjustment'`,
            [dto.reversesEntryId, userId],
          );
          if (!original.rows[0] || original.rows[0].delta !== -dto.delta) {
            throw new HttpError(
              400,
              "INVALID_REVERSAL",
              "Корректировка должна полностью компенсировать исходную операцию",
            );
          }
        }
        const entry = await this.wallet.change(sql, {
          userId,
          kind: "admin_adjustment",
          delta: dto.delta,
          actorId,
          reason: dto.reason,
          reversesEntryId: dto.reversesEntryId,
        });
        await this.audit.record(sql, {
          actorId,
          action: "wallet.adjust",
          targetType: "wallet",
          targetId: userId,
          before: { balance: entry.balanceBefore },
          after: { balance: entry.balanceAfter, delta: dto.delta },
          reason: dto.reason,
          requestId,
          walletEntryId: entry.entryId,
        });
        return entry;
      },
    );
  }

  restrict(
    actorId: string,
    key: string,
    userId: string,
    dto: { restricted: boolean; reason: string; expectedVersion: number },
    requestId: string,
  ) {
    return this.commands.execute(
      actorId,
      `admin.restrict:${userId}`,
      key,
      dto,
      async (sql) => {
        await this.admin(sql, actorId);
        await this.users.lock(sql, userId);
        const before = (
          await sql.query(
            `SELECT role,version,play_restricted_at AS "playRestrictedAt",
        play_restriction_reason AS "playRestrictionReason" FROM users WHERE id=$1`,
            [userId],
          )
        ).rows[0]!;
        if (before.role === "admin")
          throw new HttpError(
            409,
            "ADMIN_TARGET",
            "Ограничение применяется к игровым аккаунтам",
          );
        if (before.version !== dto.expectedVersion)
          throw new HttpError(
            409,
            "STALE_VERSION",
            "Обновите карточку пользователя",
          );
        const result = await sql.query(
          `UPDATE users SET play_restricted_at=CASE WHEN $1 THEN now() ELSE NULL END,
        play_restriction_reason=CASE WHEN $1 THEN $2 ELSE NULL END, version=version+1 WHERE id=$3
        RETURNING id, version, play_restricted_at AS "playRestrictedAt", play_restriction_reason AS "playRestrictionReason"`,
          [dto.restricted, dto.reason, userId],
        );
        const after = result.rows[0]!;
        await this.audit.record(sql, {
          actorId,
          action: dto.restricted ? "user.restrict_play" : "user.allow_play",
          targetType: "user",
          targetId: userId,
          before,
          after,
          reason: dto.reason,
          requestId,
        });
        return after;
      },
    );
  }

  availability(
    actorId: string,
    key: string,
    game: Game,
    dto: {
      acceptingNewRounds: boolean;
      message: string;
      reason: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    return this.commands.execute(
      actorId,
      `admin.game:${game}`,
      key,
      dto,
      async (sql) => {
        await this.admin(sql, actorId);
        const result = await sql.query(
          `SELECT game,accepting_new_rounds AS "acceptingNewRounds",message,version
        FROM game_settings WHERE game=$1 FOR UPDATE`,
          [game],
        );
        const before = result.rows[0]!;
        if (before.version !== dto.expectedVersion)
          throw new HttpError(409, "STALE_VERSION", "Обновите настройки игры");
        const after = (
          await sql.query(
            `UPDATE game_settings SET accepting_new_rounds=$1,message=$2,version=version+1 WHERE game=$3
        RETURNING game,accepting_new_rounds AS "acceptingNewRounds",message,version`,
            [dto.acceptingNewRounds, dto.message, game],
          )
        ).rows[0]!;
        await this.audit.record(sql, {
          actorId,
          action: dto.acceptingNewRounds ? "game.resume" : "game.pause",
          targetType: "game",
          targetId: game,
          before,
          after,
          reason: dto.reason,
          requestId,
        });
        return after;
      },
    );
  }
}
