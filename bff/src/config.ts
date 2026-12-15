import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(4000),
  DATA_SOURCE: z.enum(["live", "demo"]).default("demo"),
  SHIPPULSE_URL: z.url().default("http://localhost:8200"),
  LEDGERSYNC_URL: z.url().default("http://localhost:5177"),
  BFF_JWT_SECRET: z.string().min(32, "BFF_JWT_SECRET must be at least 32 characters"),
  /** Signs the FieldGo app's bearer tokens. Separate from BFF_JWT_SECRET, which only the web server holds. */
  MOBILE_JWT_SECRET: z.string().min(32, "MOBILE_JWT_SECRET must be at least 32 characters"),
  INTAKEFLOW_URL: z.url().default("http://localhost:8100"),
  /** In demo mode, "live" still sends field photos to a running IntakeFlow for real extraction. */
  DEMO_INTAKEFLOW: z.enum(["stub", "live"]).default("stub"),
  /** expo: send push notifications through Expo's push service. log: record them only (local runs, tests). */
  PUSH: z.enum(["expo", "log"]).default("log"),
  DB_PATH: z.string().default("./data/clienthub.db"),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),
  /** Demo mode only: how often a simulated carrier scan advances a shipment. */
  DEMO_TICK_MS: z.coerce.number().int().min(200).default(7000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  return parsed.data;
}
