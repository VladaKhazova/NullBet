import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Database } from "./database.js";

export async function migrate(
  database: Database,
  directory = resolve("migrations"),
) {
  await database.transaction(async (sql) => {
    await sql.query("SELECT pg_advisory_xact_lock(2673201)");
    await sql.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    for (const name of (await readdir(directory))
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      const body = await readFile(resolve(directory, name), "utf8");
      const checksum = createHash("sha256").update(body).digest("hex");
      const applied = await sql.query(
        "SELECT checksum FROM schema_migrations WHERE name = $1",
        [name],
      );
      if (applied.rows[0]) {
        if (applied.rows[0].checksum !== checksum)
          throw new Error(`Applied migration changed: ${name}`);
        continue;
      }
      await sql.query(body);
      await sql.query(
        "INSERT INTO schema_migrations(name, checksum) VALUES ($1, $2)",
        [name, checksum],
      );
    }
  });
}
