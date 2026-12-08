import { randomInt } from "node:crypto";

export interface RandomSource {
  integer(min: number, maxExclusive: number): number;
}
export class CryptoRandomSource implements RandomSource {
  integer(min: number, maxExclusive: number) {
    return randomInt(min, maxExclusive);
  }
}
