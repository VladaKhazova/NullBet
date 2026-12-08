import { z } from "zod";

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url().refine((value) => /^postgres(ql)?:/.test(value)),
  FRONTEND_ORIGIN: z.url().default("http://localhost:4200"),
  SESSION_DAYS: z.coerce.number().int().min(1).max(7).default(1),
  REMEMBER_SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
});

export type Config = z.infer<typeof schema>;

export function readConfig(environment = process.env): Config {
  return schema.parse(environment);
}
