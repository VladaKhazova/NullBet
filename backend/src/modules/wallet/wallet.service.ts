import type { Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";
import { WalletRepository } from "./wallet.repository.js";

export class WalletService {
  constructor(private readonly repository: WalletRepository) {}

  async change(
    sql: Sql,
    input: {
      userId: string;
      delta: number;
      kind: "initial" | "stake" | "payout" | "admin_adjustment";
      roundId?: string;
      actorId?: string;
      reason?: string;
      reversesEntryId?: string;
    },
  ) {
    const before = await this.repository.lock(sql, input.userId);
    const after = before + input.delta;
    if (after < 0)
      throw new HttpError(409, "INSUFFICIENT_BALANCE", "Недостаточно типсов");
    if (!Number.isSafeInteger(after))
      throw new HttpError(409, "BALANCE_LIMIT", "Превышен предел баланса");
    await sql.query("UPDATE wallets SET balance = $1 WHERE user_id = $2", [
      after,
      input.userId,
    ]);
    const entryId = await this.repository.entry(sql, {
      ...input,
      before,
      after,
    });
    return {
      entryId,
      delta: input.delta,
      balanceBefore: before,
      balanceAfter: after,
    };
  }
}
