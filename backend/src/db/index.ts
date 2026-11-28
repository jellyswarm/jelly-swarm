import "dotenv/config";
import { Pool } from "pg";

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: positiveInteger(process.env.DB_POOL_MAX, 20),
  connectionTimeoutMillis: positiveInteger(process.env.DB_CONNECTION_TIMEOUT_MS, 5_000),
  idleTimeoutMillis: positiveInteger(process.env.DB_IDLE_TIMEOUT_MS, 30_000),
});
