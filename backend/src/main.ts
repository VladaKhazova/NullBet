import { createApp } from "./app.js";
import { readConfig } from "./config/env.js";
import { Database } from "./database/database.js";

const config = readConfig();
const database = new Database(config.DATABASE_URL);
try {
  await database.query("SELECT 1 FROM schema_migrations LIMIT 1");
  const app = await createApp(database, config);
  const server = app.listen(config.PORT, config.HOST, () =>
    console.log(`NullBet API http://${config.HOST}:${config.PORT}`),
  );
  server.on("error", async (error) => {
    console.error(error);
    await database.close();
    process.exitCode = 1;
  });
  const stop = () => {
    const deadline = setTimeout(() => {
      server.closeAllConnections();
    }, 10000);
    deadline.unref();
    server.close(async () => {
      clearTimeout(deadline);
      await database.close();
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} catch (error) {
  console.error(error);
  await database.close();
  process.exitCode = 1;
}
