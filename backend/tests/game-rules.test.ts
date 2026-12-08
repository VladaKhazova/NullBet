import { test } from "node:test";
import { dicePayout } from "../src/modules/games/dice/dice.rules.js";
import assert from "node:assert/strict";
import {
  roulettePayout,
  rouletteResult,
  wheelOrder,
} from "../src/modules/games/roulette/roulette.rules.js";
import { slotsResult } from "../src/modules/games/slots/slots.rules.js";
import { sicBoPayout } from "../src/modules/games/sic-bo/sic-bo.rules.js";
import {
  generateMines,
  minesMultiplierHundredths,
  minesPayout,
} from "../src/modules/games/mines/mines.rules.js";

test("roulette has exactly 37 sectors, 18 red, 18 black and a neutral zero", () => {
  assert.equal(new Set(wheelOrder).size, 37);
  const results = wheelOrder.map(rouletteResult);
  assert.equal(results.filter((item) => item.color === "red").length, 18);
  assert.equal(results.filter((item) => item.color === "black").length, 18);
  assert.equal(roulettePayout(10, { type: "number", value: 0 }, 0), 360);
  for (const color of ["red", "black"] as const)
    assert.equal(roulettePayout(10, { type: "color", value: color }, 0), 0);
  for (const parity of ["even", "odd"] as const)
    assert.equal(roulettePayout(10, { type: "parity", value: parity }, 0), 0);
  assert.equal(roulettePayout(10, { type: "parity", value: "even" }, 14), 20);
  assert.equal(rouletteResult(14).color, "red");
});

test("slots pay only on the central horizontal line, with all documented multipliers", () => {
  for (const [symbol, multiplier] of [
    [0, 2],
    [1, 3],
    [2, 5],
  ] as const) {
    const values = [0, 1, 2, symbol, symbol, symbol, 0, 1, 2];
    const result = slotsResult({ integer: () => values.shift()! });
    assert.equal(result.multiplier, multiplier);
    assert.deepEqual(result.winningLine, [3, 4, 5]);
  }
  const values = [2, 2, 2, 0, 1, 2, 2, 2, 2];
  assert.equal(slotsResult({ integer: () => values.shift()! }).multiplier, 0);
});

test("sic bo handles all 216 outcomes and excludes all six triples", () => {
  let small = 0;
  let big = 0;
  for (let a = 1; a <= 6; a += 1)
    for (let b = 1; b <= 6; b += 1)
      for (let c = 1; c <= 6; c += 1) {
        small += sicBoPayout(1, "small", [a, b, c]) > 0 ? 1 : 0;
        big += sicBoPayout(1, "big", [a, b, c]) > 0 ? 1 : 0;
        if (a === b && b === c) {
          assert.equal(sicBoPayout(10, "small", [a, b, c]), 0);
          assert.equal(sicBoPayout(10, "big", [a, b, c]), 0);
        }
      }
  assert.equal(small, 105);
  assert.equal(big, 105);
});

test("dice has eighteen winning outcomes for each parity", () => {
  let even = 0;
  let odd = 0;
  for (let first = 1; first <= 6; first += 1) {
    for (let second = 1; second <= 6; second += 1) {
      even += dicePayout(1, "even", [first, second]) > 0 ? 1 : 0;
      odd += dicePayout(1, "odd", [first, second]) > 0 ? 1 : 0;
    }
  }
  assert.equal(even, 18);
  assert.equal(odd, 18);
});

test("mines has unique positions, monotonic exact multipliers and the mockup payout", () => {
  for (let count = 1; count <= 24; count += 1) {
    const mines = generateMines(count, { integer: (min) => min });
    assert.equal(new Set(mines).size, count);
    assert.ok(mines.every((index) => index >= 0 && index < 25));
    let previous = 100n;
    for (let opened = 1; opened <= 25 - count; opened += 1) {
      const multiplier = minesMultiplierHundredths(count, opened);
      assert.ok(multiplier >= previous);
      assert.ok(Number.isSafeInteger(minesPayout(10000, count, opened)));
      previous = multiplier;
    }
  }
  assert.equal(minesMultiplierHundredths(3, 3), 150n);
  assert.equal(minesPayout(10, 3, 3), 15);
});
