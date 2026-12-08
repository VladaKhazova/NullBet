import { z } from "zod";

export const rouletteBetSchema = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal("color"), value: z.enum(["red", "black"]) })
    .strict(),
  z
    .object({ type: z.literal("parity"), value: z.enum(["even", "odd"]) })
    .strict(),
  z
    .object({
      type: z.literal("number"),
      value: z.number().int().min(0).max(36),
    })
    .strict(),
]);
export type RouletteBet = z.infer<typeof rouletteBetSchema>;
export const wheelOrder = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24,
  16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];
const redNumbers = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

export function rouletteResult(number: number) {
  return {
    number,
    color: number === 0 ? "green" : redNumbers.has(number) ? "red" : "black",
    parity: number === 0 ? null : number % 2 === 0 ? "even" : "odd",
  };
}
export function roulettePayout(
  stake: number,
  bet: RouletteBet,
  number: number,
): number {
  const result = rouletteResult(number);
  if (bet.type === "number") return bet.value === number ? stake * 36 : 0;
  return result[bet.type] === bet.value ? stake * 2 : 0;
}
