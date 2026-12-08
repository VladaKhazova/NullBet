import type { Sql } from "../../../database/database.js";

export interface AuditInput {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  reason: string;
  requestId: string;
  walletEntryId?: string;
}
export class AuditRepository {
  async record(sql: Sql, input: AuditInput) {
    await sql.query(
      `INSERT INTO admin_audit_log(actor_id,action,target_type,target_id,before,after,reason,request_id,wallet_entry_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        input.actorId,
        input.action,
        input.targetType,
        input.targetId,
        JSON.stringify(input.before),
        JSON.stringify(input.after),
        input.reason,
        input.requestId,
        input.walletEntryId,
      ],
    );
  }
}
