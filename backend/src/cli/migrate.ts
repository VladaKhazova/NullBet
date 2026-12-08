import { readConfig } from "../config/env.js";
import { Database } from "../database/database.js";
import { migrate } from "../database/migrate.js";

const database = new Database(readConfig().DATABASE_URL);
try {
  await migrate(database);
  console.log("Миграции применены");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await database.close();
}
