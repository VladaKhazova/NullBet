import { z } from "zod";
import { diceResult } from "../dice/dice.rules.js";

export const sicBoBetSchema = z.enum(["small", "big"]);
export type SicBoBet = z.infer<typeof sicBoBetSchema>;

export function sicBoResult(dice: number[]) {
  return { ...diceResult(dice), triple: dice.every((die) => die === dice[0]) };
}
export function sicBoPayout(stake: number, bet: SicBoBet, dice: number[]) {
  const { sum, triple } = sicBoResult(dice);
  if (triple) return 0;
  const won = bet === "small" ? sum >= 4 && sum <= 10 : sum >= 11 && sum <= 17;
  return won ? stake * 2 : 0;
}
