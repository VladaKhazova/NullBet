import { createHash } from "node:crypto";
import type { Database, Sql } from "../../database/database.js";
import { HttpError } from "../../http/errors.js";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export class CommandRepository {
  constructor(private readonly database: Database) {}

  async execute<T>(
    actorId: string,
    operation: string,
    key: string,
    payload: unknown,
    action: (sql: Sql) => Promise<T>,
  ): Promise<T> {
    const hash = createHash("sha256").update(canonical(payload)).digest("hex");
    return this.database.transaction(async (sql) => {
      const inserted = await sql.query(
        `INSERT INTO processed_commands(actor_id, operation, command_key, payload_hash)
        VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
        [actorId, operation, key, hash],
      );
      if (!inserted.rows[0]) {
        const saved = await sql.query(
          `SELECT payload_hash, response FROM processed_commands
          WHERE actor_id = $1 AND operation = $2 AND command_key = $3`,
          [actorId, operation, key],
        );
        if (saved.rows[0]?.payload_hash !== hash) {
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Ключ уже использован с другими параметрами",
          );
        }
        return saved.rows[0].response as T;
      }
      const response = await action(sql);
      await sql.query(
        "UPDATE processed_commands SET response = $1 WHERE id = $2",
        [JSON.stringify(response), inserted.rows[0].id],
      );
      return response;
    });
  }
}
