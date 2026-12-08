import type { RandomSource } from "../random-source.js";

export function generateMines(count: number, random: RandomSource) {
  const cells = Array.from({ length: 25 }, (_, index) => index);
  for (let index = 0; index < count; index += 1) {
    const next = random.integer(index, cells.length);
    [cells[index], cells[next]] = [cells[next]!, cells[index]!];
  }
  return cells.slice(0, count).sort((a, b) => a - b);
}

// Calculate the reciprocal survival probability using integers, then ceil to hundredths.
export function minesMultiplierHundredths(
  mineCount: number,
  opened: number,
): bigint {
  let numerator = 1n;
  let denominator = 1n;
  for (let index = 0; index < opened; index += 1) {
    numerator *= BigInt(25 - index);
    denominator *= BigInt(25 - mineCount - index);
  }
  return (100n * numerator + denominator - 1n) / denominator;
}
export function minesPayout(stake: number, mineCount: number, opened: number) {
  return Number(
    (BigInt(stake) * minesMultiplierHundredths(mineCount, opened)) / 100n,
  );
}
