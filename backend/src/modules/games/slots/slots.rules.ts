import type { RandomSource } from "../random-source.js";

export const slotsSymbols = ["cherry", "flower", "star"] as const;
export type SlotSymbol = (typeof slotsSymbols)[number];
export const slotsMultipliers: Record<SlotSymbol, number> = {
  cherry: 2,
  flower: 3,
  star: 5,
};

export function slotsResult(random: RandomSource) {
  const grid = Array.from({ length: 3 }, () =>
    Array.from(
      { length: 3 },
      () => slotsSymbols[random.integer(0, slotsSymbols.length)]!,
    ),
  );
  const line = grid[1]!;
  const multiplier = line.every((symbol) => symbol === line[0])
    ? slotsMultipliers[line[0]!]
    : 0;
  return { grid, multiplier, winningLine: multiplier ? [3, 4, 5] : [] };
}
