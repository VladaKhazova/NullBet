import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import supertest from "supertest";
import type { Express } from "express";
import { Database } from "../src/database/database.js";
import { migrate } from "../src/database/migrate.js";
import { readConfig } from "../src/config/env.js";
import { createApp } from "../src/app.js";
import type { RandomSource } from "../src/modules/games/random-source.js";

const url = process.env.TEST_DATABASE_URL;
const enabled = Boolean(url);
let database: Database;
let app: Express;
let admin: Account;
class TestRandom implements RandomSource {
  values: number[] = [];
  integer(min: number, max: number) {
    const value = this.values.shift() ?? min;
    assert.ok(value >= min && value < max);
    return value;
  }
}
const random = new TestRandom();
interface Account {
  id: string;
  cookie: string;
  csrf: string;
  email: string;
}

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const cookies = response.headers["set-cookie"];
  assert.ok(Array.isArray(cookies));
  const first = cookies[0];
  assert.ok(typeof first === "string");
  const cookie = first.split(";")[0];
  assert.ok(cookie);
  return cookie;
}

async function account(nickname = "Игрок"): Promise<Account> {
  const email = `${randomUUID()}@example.com`;
  const response = await supertest(app)
    .post("/api/v1/auth/register")
    .send({ nickname, email, password: "Test-password-123" })
    .expect(201);
  return {
    id: response.body.user.id,
    cookie: sessionCookie(response),
    csrf: response.body.csrfToken,
    email,
  };
}
function command(
  user: Account,
  path: string,
  body: object,
  key = randomUUID(),
  method: "post" | "put" = "post",
) {
  return supertest(app)
    [method](path)
    .set("Cookie", user.cookie)
    .set("X-CSRF-Token", user.csrf)
    .set("Idempotency-Key", key)
    .send(body);
}
function get(user: Account, path: string) {
  return supertest(app).get(path).set("Cookie", user.cookie);
}

before(async () => {
  if (!url) return;
  const name = new URL(url).pathname.slice(1);
  assert.match(
    name,
    /_test$/,
    "TEST_DATABASE_URL must name a disposable database ending in _test",
  );
  assert.notEqual(
    url,
    process.env.DATABASE_URL,
    "Use a separate database for integration tests",
  );
  database = new Database(url);
  await migrate(database);
  await migrate(database);
  await database.query("TRUNCATE users, game_settings CASCADE");
  await database.query(
    "INSERT INTO game_settings(game) VALUES ('slots'),('roulette'),('mines'),('dice'),('sic-bo')",
  );
  app = await createApp(
    database,
    readConfig({ DATABASE_URL: url, NODE_ENV: "test" }),
    random,
  );
  admin = await account("Администратор");
  await database.query("UPDATE users SET role='admin' WHERE id=$1", [admin.id]);
});
after(async () => {
  if (database) await database.close();
});
const integration = (name: string, action: () => Promise<void>) =>
  test(name, { skip: !enabled }, action);

integration(
  "public health, rules, documentation and access control",
  async () => {
    await supertest(app).get("/health").expect(200);
    const games = await supertest(app).get("/api/v1/games").expect(200);
    assert.equal(games.body.games.length, 5);
    assert.equal(games.body.rules.mines.multipliers[2].values[2], 1.5);
    await supertest(app).get("/openapi.json").expect(200);
    await supertest(app).get("/api/v1/me").expect(401);
    await supertest(app).get("/api/v1/admin/users").expect(401);
    const user = await account();
    await get(user, "/api/v1/admin/users").expect(403);
    await command(user, `/api/v1/admin/users/${user.id}/wallet-adjustments`, {
      delta: 1,
      reason: "test",
    }).expect(403);
    await supertest(app)
      .post("/api/v1/auth/register")
      .send({
        nickname: "Test",
        email: "bad@example.com",
        password: "password123",
        role: "admin",
      })
      .expect(400);
    const profile = await get(user, "/api/v1/me").expect(200);
    assert.equal(profile.body.user.balance, 100);
    assert.equal(profile.body.user.password_hash, undefined);
    const entries = await get(user, "/api/v1/me/wallet-entries").expect(200);
    assert.equal(entries.body.items.length, 1);
    assert.equal(entries.body.items[0].kind, "initial");
  },
);

integration(
  "login rotates sessions, enforces CSRF, remembers sessions and logs out",
  async () => {
    const user = await account();
    await supertest(app)
      .post("/api/v1/games/slots/spins")
      .set("Cookie", user.cookie)
      .send({ stake: 1 })
      .expect(403);
    await command(user, "/api/v1/games/slots/spins", { stake: 1 })
      .set("Origin", "https://invalid.example")
      .expect(403);
    const login = await supertest(app)
      .post("/api/v1/auth/login")
      .set("Cookie", user.cookie)
      .set("X-CSRF-Token", user.csrf)
      .send({
        email: user.email,
        password: "Test-password-123",
        rememberMe: true,
      })
      .expect(200);
    assert.match(String(login.headers["set-cookie"]), /Expires=/);
    await get(user, "/api/v1/me").expect(401);
    const next = {
      ...user,
      cookie: sessionCookie(login),
      csrf: login.body.csrfToken,
    };
    await supertest(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", next.cookie)
      .set("X-CSRF-Token", next.csrf)
      .expect(204);
    await get(next, "/api/v1/me").expect(401);
    await supertest(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: "wrong" })
      .expect(401);
  },
);

integration(
  "duplicate concurrent registrations grant the initial balance once",
  async () => {
    const dto = {
      email: `${randomUUID()}@example.com`,
      nickname: "Concurrent",
      password: "Test-password-123",
    };
    const responses = await Promise.all([
      supertest(app).post("/api/v1/auth/register").send(dto),
      supertest(app).post("/api/v1/auth/register").send(dto),
    ]);
    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [201, 409],
    );
    const count = await database.query(
      `SELECT count(*)::int AS count FROM wallet_entries e JOIN users u ON u.id=e.user_id WHERE u.email=$1`,
      [dto.email],
    );
    assert.equal(count.rows[0]!.count, 1);
  },
);

integration(
  "roulette settles correctly and replays only identical commands",
  async () => {
    const user = await account();
    const key = randomUUID();
    const body = { stake: 10, bet: { type: "parity", value: "even" } };
    random.values = [14];
    const played = await command(
      user,
      "/api/v1/games/roulette/spins",
      body,
      key,
    ).expect(201);
    assert.equal(played.body.balance, 110);
    assert.equal(played.body.payout, 20);
    const replay = await command(
      user,
      "/api/v1/games/roulette/spins",
      body,
      key,
    ).expect(201);
    assert.deepEqual(replay.body, played.body);
    await command(
      user,
      "/api/v1/games/roulette/spins",
      { ...body, stake: 11 },
      key,
    ).expect(409);
    const history = await get(user, "/api/v1/games/roulette/history").expect(
      200,
    );
    assert.equal(history.body.total, 1);
  },
);

integration("concurrent distinct wagers cannot overdraw a wallet", async () => {
  const user = await account();
  const body = { stake: 100, bet: { type: "number", value: 1 } };
  const responses = await Promise.all([
    command(user, "/api/v1/games/roulette/spins", body),
    command(user, "/api/v1/games/roulette/spins", body),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [201, 409],
  );
  assert.equal((await get(user, "/api/v1/me")).body.user.balance, 0);
  assert.equal((await get(user, "/api/v1/me/rounds")).body.total, 1);
});

integration("concurrent identical commands execute once", async () => {
  const user = await account();
  const key = randomUUID();
  const body = { stake: 10, bet: { type: "number", value: 1 } };
  const responses = await Promise.all([
    command(user, "/api/v1/games/roulette/spins", body, key),
    command(user, "/api/v1/games/roulette/spins", body, key),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status),
    [201, 201],
  );
  assert.deepEqual(responses[0]!.body, responses[1]!.body);
  assert.equal((await get(user, "/api/v1/me")).body.user.balance, 90);
});

integration(
  "mines hides the board, restores state and pays cashout once",
  async () => {
    const user = await account();
    const start = await command(user, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 3,
    }).expect(201);
    const id = start.body.roundId;
    assert.equal(start.body.mines, undefined);
    await command(user, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 3,
    }).expect(409);
    assert.equal(
      (await get(user, `/api/v1/games/mines/rounds/${id}`)).body.mines,
      undefined,
    );
    for (const [expectedVersion, cellIndex] of [24, 23, 22].entries()) {
      await command(user, `/api/v1/games/mines/rounds/${id}/reveal`, {
        expectedVersion,
        cellIndex,
      }).expect(200);
    }
    const restored = await get(
      user,
      "/api/v1/games/mines/rounds/active",
    ).expect(200);
    assert.deepEqual(restored.body.round.opened, [24, 23, 22]);
    assert.equal(restored.body.round.availablePayout, 15);
    const keys = [randomUUID(), randomUUID()];
    const responses = await Promise.all(
      keys.map((key) =>
        command(
          user,
          `/api/v1/games/mines/rounds/${id}/cashout`,
          { expectedVersion: 3 },
          key,
        ),
      ),
    );
    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [200, 409],
    );
    const winner = responses.findIndex((response) => response.status === 200);
    await command(
      user,
      `/api/v1/games/mines/rounds/${id}/cashout`,
      { expectedVersion: 3 },
      keys[winner],
    ).expect(200);
    assert.equal((await get(user, "/api/v1/me")).body.user.balance, 105);
    assert.equal(
      (await get(user, "/api/v1/games/mines/rounds/active")).body.round,
      null,
    );
  },
);

integration(
  "mines enforces ownership, loses on a mine and rejects stale actions",
  async () => {
    const owner = await account();
    const start = await command(owner, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 1,
    }).expect(201);
    const id = start.body.roundId;
    await get(admin, `/api/v1/games/mines/rounds/${id}`).expect(404);
    await command(admin, `/api/v1/games/mines/rounds/${id}/cashout`, {
      expectedVersion: 0,
    }).expect(404);
    await command(owner, `/api/v1/games/mines/rounds/${id}/reveal`, {
      expectedVersion: 1,
      cellIndex: 24,
    }).expect(409);
    const lost = await command(
      owner,
      `/api/v1/games/mines/rounds/${id}/reveal`,
      { expectedVersion: 0, cellIndex: 0 },
    ).expect(200);
    assert.equal(lost.body.status, "lost");
    assert.deepEqual(lost.body.mines, [0]);
    assert.equal(lost.body.balance, 90);
    await command(owner, `/api/v1/games/mines/rounds/${id}/cashout`, {
      expectedVersion: 1,
    }).expect(409);
  },
);

integration(
  "dice maintains turns and isolated balances across reloads",
  async () => {
    const duel = await command(admin, "/api/v1/games/dice/duels", {}).expect(
      201,
    );
    const id = duel.body.duelId;
    const rolled = await command(admin, `/api/v1/games/dice/duels/${id}/roll`, {
      stake: 10,
      bet: "even",
      expectedVersion: 0,
    }).expect(200);
    assert.equal(rolled.body.players[0].balance, 110);
    await command(admin, `/api/v1/games/dice/duels/${id}/roll`, {
      stake: 10,
      bet: "even",
      expectedVersion: 1,
    }).expect(409);
    await command(admin, `/api/v1/games/dice/duels/${id}/pass`, {
      expectedVersion: 1,
    }).expect(200);
    const restored = await get(admin, `/api/v1/games/dice/duels/${id}`).expect(
      200,
    );
    assert.equal(restored.body.currentPlayer, 2);
    assert.equal((await get(admin, "/api/v1/me")).body.user.balance, 100);
    await command(admin, `/api/v1/games/dice/duels/${id}/finish`, {
      expectedVersion: 2,
    }).expect(200);
  },
);

integration(
  "sic bo uses a shared roll, rejects invalid participants and rolls back both bets",
  async () => {
    const duel = await command(admin, "/api/v1/games/sic-bo/duels", {}).expect(
      201,
    );
    const id = duel.body.duelId;
    await command(admin, `/api/v1/games/sic-bo/duels/${id}/rounds`, {
      expectedVersion: 0,
      bets: [
        { seat: 1, stake: 10, bet: "small" },
        { seat: 1, stake: 10, bet: "big" },
      ],
    }).expect(400);
    await command(admin, `/api/v1/games/sic-bo/duels/${id}/rounds`, {
      expectedVersion: 0,
      bets: [
        { seat: 1, stake: 10, bet: "small" },
        { seat: 2, stake: 101, bet: "big" },
      ],
    }).expect(409);
    assert.equal(
      (await get(admin, `/api/v1/games/sic-bo/duels/${id}`)).body.players[0]
        .balance,
      100,
    );
    random.values = [2, 3, 4];
    const round = await command(
      admin,
      `/api/v1/games/sic-bo/duels/${id}/rounds`,
      {
        expectedVersion: 0,
        bets: [
          { seat: 1, stake: 10, bet: "small" },
          { seat: 2, stake: 10, bet: "big" },
        ],
      },
    ).expect(200);
    assert.equal(round.body.players[0].balance, 110);
    assert.equal(round.body.players[1].balance, 90);
    assert.equal(round.body.lastRound.result.sum, 9);
    random.values = [3, 3, 3];
    const triple = await command(admin, "/api/v1/games/sic-bo/rounds", {
      stake: 10,
      bet: "small",
    }).expect(201);
    assert.equal(triple.body.payout, 0);
  },
);

integration(
  "admin adjustments are audited, idempotent and reversible",
  async () => {
    const user = await account();
    const key = randomUUID();
    const path = `/api/v1/admin/users/${user.id}/wallet-adjustments`;
    const dto = { delta: 100, reason: "Компенсация ошибки" };
    const entry = await command(admin, path, dto, key).expect(201);
    await command(admin, path, dto, key).expect(201);
    assert.equal((await get(user, "/api/v1/me")).body.user.balance, 200);
    await command(admin, path, {
      delta: -201,
      reason: "Проверка остатка",
    }).expect(409);
    await command(admin, path, {
      delta: -100,
      reason: "Отмена компенсации",
      reversesEntryId: entry.body.entryId,
    }).expect(201);
    assert.equal((await get(user, "/api/v1/me")).body.user.balance, 100);
    const audit = await get(
      admin,
      `/api/v1/admin/audit-log?targetId=${user.id}`,
    ).expect(200);
    assert.equal(audit.body.total, 2);
    const entries = await get(
      admin,
      `/api/v1/admin/users/${user.id}/wallet-entries`,
    ).expect(200);
    assert.equal(entries.body.total, 3);
  },
);

integration(
  "restrictions and game pauses reject new wagers while allowing existing mines to settle",
  async () => {
    const user = await account();
    const start = await command(user, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 3,
    }).expect(201);
    await command(
      admin,
      `/api/v1/admin/users/${user.id}/play-restriction`,
      { restricted: true, reason: "Проверка аккаунта", expectedVersion: 0 },
      randomUUID(),
      "put",
    ).expect(200);
    await command(user, "/api/v1/games/slots/spins", { stake: 1 }).expect(403);
    await command(
      admin,
      "/api/v1/admin/games/mines/availability",
      {
        acceptingNewRounds: false,
        message: "Обслуживание",
        reason: "Проверка паузы",
        expectedVersion: 0,
      },
      randomUUID(),
      "put",
    ).expect(200);
    const id = start.body.roundId;
    await command(user, `/api/v1/games/mines/rounds/${id}/reveal`, {
      expectedVersion: 0,
      cellIndex: 24,
    }).expect(200);
    await command(user, `/api/v1/games/mines/rounds/${id}/cashout`, {
      expectedVersion: 1,
    }).expect(200);
    await command(
      admin,
      `/api/v1/admin/users/${user.id}/play-restriction`,
      { restricted: false, reason: "Проверка завершена", expectedVersion: 1 },
      randomUUID(),
      "put",
    ).expect(200);
    await command(user, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 3,
    }).expect(409);
    await command(
      admin,
      "/api/v1/admin/games/mines/availability",
      {
        acceptingNewRounds: true,
        message: "",
        reason: "Обслуживание завершено",
        expectedVersion: 1,
      },
      randomUUID(),
      "put",
    ).expect(200);
  },
);

integration(
  "leaderboard preserves global ranks through search and pagination; admin reports work",
  async () => {
    const ranking = await get(
      admin,
      "/api/v1/leaderboard?q=администратор",
    ).expect(200);
    assert.equal(ranking.body.items.length, 1);
    assert.equal(ranking.body.items[0].place, ranking.body.me.place);
    assert.equal(ranking.body.topThree.length, 3);
    await get(admin, "/api/v1/admin/overview").expect(200);
    await get(admin, "/api/v1/admin/users?search=Администратор").expect(200);
    await get(admin, "/api/v1/admin/rounds?game=mines").expect(200);
    const duels = await get(admin, "/api/v1/admin/duels").expect(200);
    await get(
      admin,
      `/api/v1/admin/duels/${duels.body.items[0].duelId}`,
    ).expect(200);
    const rounds = await get(admin, "/api/v1/admin/rounds").expect(200);
    await get(
      admin,
      `/api/v1/admin/rounds/${rounds.body.items[0].roundId}`,
    ).expect(200);
    await get(admin, "/api/v1/admin/games").expect(200);
  },
);

integration(
  "admin adjustment rolls back if its audit record cannot be written",
  async () => {
    const user = await account("Откат");
    const key = randomUUID();
    const path = `/api/v1/admin/users/${user.id}/wallet-adjustments`;
    const body = { delta: 50, reason: "Проверка атомарности" };
    await database.query(
      "ALTER TABLE admin_audit_log ADD CONSTRAINT test_reject_adjustment CHECK (action <> 'wallet.adjust') NOT VALID",
    );
    try {
      await command(admin, path, body, key).expect(500);
      assert.equal((await get(user, "/api/v1/me")).body.user.balance, 100);
      assert.equal(
        (await get(user, "/api/v1/me/wallet-entries")).body.total,
        1,
      );
      const saved = await database.query(
        "SELECT id FROM processed_commands WHERE command_key=$1",
        [key],
      );
      assert.equal(saved.rowCount, 0);
    } finally {
      await database.query(
        "ALTER TABLE admin_audit_log DROP CONSTRAINT test_reject_adjustment",
      );
    }
    await command(admin, path, body, key).expect(201);
    assert.equal((await get(user, "/api/v1/me")).body.user.balance, 150);
  },
);

integration(
  "admin correction and player wager serialize on the same wallet",
  async () => {
    const user = await account("Параллельно");
    const results = await Promise.all([
      command(admin, `/api/v1/admin/users/${user.id}/wallet-adjustments`, {
        delta: 50,
        reason: "Проверка параллельного начисления",
      }),
      command(user, "/api/v1/games/roulette/spins", {
        stake: 100,
        bet: { type: "number", value: 1 },
      }),
    ]);
    assert.deepEqual(
      results.map((result) => result.status),
      [201, 201],
    );
    assert.equal((await get(user, "/api/v1/me")).body.user.balance, 50);
  },
);

integration(
  "mines survives a new app instance and pays automatically on the last safe cell",
  async () => {
    const start = await command(admin, "/api/v1/games/mines/rounds", {
      stake: 10,
      mineCount: 24,
    }).expect(201);
    const restarted = await createApp(
      database,
      readConfig({ DATABASE_URL: url!, NODE_ENV: "test" }),
      random,
    );
    const active = await supertest(restarted)
      .get("/api/v1/games/mines/rounds/active")
      .set("Cookie", admin.cookie)
      .expect(200);
    assert.equal(active.body.round.roundId, start.body.roundId);
    assert.equal(active.body.round.mines, undefined);
    const result = await command(
      admin,
      `/api/v1/games/mines/rounds/${start.body.roundId}/reveal`,
      { expectedVersion: 0, cellIndex: 24 },
    ).expect(200);
    assert.equal(result.body.status, "won");
    assert.equal(result.body.payout, 250);
  },
);
