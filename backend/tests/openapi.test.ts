import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import SwaggerParser from "@apidevtools/swagger-parser";

test("OpenAPI validates and documents all planned API groups", async () => {
  const source = parse(
    await readFile(
      new URL("../specification/openapi.yaml", import.meta.url),
      "utf8",
    ),
  );
  const result = await SwaggerParser.validate(source);
  assert.equal(result.info.version, "1.0.0");
  assert.equal(Object.keys(result.paths ?? {}).length, 40);
  for (const path of [
    "/api/v1/me",
    "/api/v1/leaderboard",
    "/api/v1/admin/audit-log",
    "/api/v1/games/mines/rounds/{id}/cashout",
  ]) {
    assert.ok(result.paths?.[path]);
  }
});
