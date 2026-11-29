import { Router } from "express";
import { pool } from "../db";

export const statsRouter = Router();

let cache: { checkedAt: number; value: unknown } | undefined;

statsRouter.get("/", async (_req, res) => {
  if (cache && Date.now() - cache.checkedAt < 60_000) return res.json(cache.value);

  const result = await pool.query<{
    jobs_run: string;
    jobs_succeeded: string;
    agents_run: string;
    total_paid_base_units: string;
  }>(
    `SELECT
       count(*) FILTER (WHERE payment_tx_hash IS NOT NULL) AS jobs_run,
       count(*) FILTER (WHERE status IN ('payout_pending', 'settled')) AS jobs_succeeded,
       coalesce(sum(agent_count) FILTER (WHERE payment_tx_hash IS NOT NULL), 0) AS agents_run,
       coalesce(sum(amount_base_units) FILTER (WHERE payment_tx_hash IS NOT NULL), 0) AS total_paid_base_units
     FROM swarm_jobs`,
  );
  const row = result.rows[0];
  const jobsRun = Number(row?.jobs_run ?? 0);
  const jobsSucceeded = Number(row?.jobs_succeeded ?? 0);
  const value = {
    jobsRun,
    agentsRun: Number(row?.agents_run ?? 0),
    successRate: jobsRun > 0 ? jobsSucceeded / jobsRun : null,
    totalPaidBaseUnits: String(row?.total_paid_base_units ?? "0"),
  };
  cache = { checkedAt: Date.now(), value };
  res.json(value);
});
