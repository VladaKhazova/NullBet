export type DiceBet = "even" | "odd";

export function diceResult(dice: number[]) {
  return { dice, sum: dice.reduce((sum, die) => sum + die, 0) };
}

export function diceParity(dice: number[]): DiceBet {
  return diceResult(dice).sum % 2 === 0 ? "even" : "odd";
}

export function dicePayout(stake: number, bet: DiceBet, dice: number[]) {
  return diceParity(dice) === bet ? stake * 2 : 0;
}
