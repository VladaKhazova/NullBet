import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readConfig } from "../config/env.js";
import { Database } from "../database/database.js";
import { AuditRepository } from "../modules/admin/audit/audit.repository.js";

const email = z.email().parse(process.argv[2]).toLowerCase();
const database = new Database(readConfig().DATABASE_URL);
try {
  await database.transaction(async (sql) => {
    const result = await sql.query(
      "SELECT id,role FROM users WHERE email=$1 FOR NO KEY UPDATE",
      [email],
    );
    const user = result.rows[0];
    if (!user) throw new Error("Сначала зарегистрируйте пользователя");
    if (user.role === "admin") return;
    await sql.query(
      "UPDATE users SET role='admin',version=version+1 WHERE id=$1",
      [user.id],
    );
    await new AuditRepository().record(sql, {
      actorId: user.id,
      action: "user.grant_admin",
      targetType: "user",
      targetId: user.id,
      before: { role: user.role },
      after: { role: "admin" },
      reason: "Назначение через серверную CLI",
      requestId: randomUUID(),
    });
  });
  console.log(`Роль администратора назначена для ${email}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await database.close();
}
