import { z } from "zod";
import type { Request } from "express";

export const idSchema = z.uuid();
export const gameSchema = z.enum([
  "slots",
  "roulette",
  "mines",
  "dice",
  "sic-bo",
]);
export type Game = z.infer<typeof gameSchema>;
export const stakeSchema = z.number().int().min(1).max(10000);
export const versionSchema = z.number().int().nonnegative().max(2147483646);
export const reasonSchema = z.string().trim().min(3).max(500);
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export function pageArgs(query: Request["query"]) {
  const { page, limit } = paginationSchema.parse(query);
  return { page, limit, offset: (page - 1) * limit };
}
export function commandKey(req: Request) {
  return idSchema.parse(req.get("Idempotency-Key"));
}
export function paramId(req: Request, name = "id") {
  return idSchema.parse(req.params[name]);
}
