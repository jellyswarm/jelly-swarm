import "dotenv/config";
import { app } from "./app";
import { migrate } from "./db/migrate";
import { pool } from "./db";
import { runJobAgents } from "./services/agents";
import { schedulePayoutRecovery } from "./services/settlements";
import { getChainClient, getEscrowOutflows } from "./services/chain";

const port = Number(process.env.PORT ?? 3001);
await migrate();

async function recoverWorkers() {
  const abandoned = await pool.query<{ id: string }>(
    `UPDATE swarm_jobs SET status = 'failed', error_code = 'worker_lease_exhausted',
            lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE status = 'running' AND lease_attempts >= 3
       AND (lease_expires_at IS NULL OR lease_expires_at < now())
     RETURNING id`,
  );
  if (abandoned.rowCount) console.warn(`Marked ${abandoned.rowCount} exhausted job lease(s) for operator settlement.`);

  const runnable = await pool.query<{ id: string }>(
    `SELECT id FROM swarm_jobs
     WHERE status = 'queued' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at < now()) AND lease_attempts < 3)
     ORDER BY created_at LIMIT 25`,
  );
  for (const job of runnable.rows) {
    void runJobAgents(job.id).catch(() => console.error(`Job worker remains pending for job ${job.id}.`));
  }
}

async function recoverPayouts() {
  const pending = await pool.query<{ id: string; status: string }>(
    "SELECT id, status FROM swarm_jobs WHERE status IN ('payout_pending', 'settlement_pending') ORDER BY updated_at ASC LIMIT 5",
  );
  for (const job of pending.rows) {
    schedulePayoutRecovery(job.id, job.status as "payout_pending" | "settlement_pending");
  }
}

let scanningOutflows = false;
async function scanEscrowOutflows() {
  if (scanningOutflows) return;
  scanningOutflows = true;
  try {
    const client = getChainClient();
    const head = await client.getBlockNumber();
    const initialized = await pool.query(
      `INSERT INTO swarm_monitor_state (monitor_name, last_block) VALUES ('escrow_usdc_outflows', $1)
       ON CONFLICT (monitor_name) DO NOTHING RETURNING last_block`,
      [head.toString()],
    );
    if (initialized.rowCount) return;
    const state = await pool.query<{ last_block: string }>("SELECT last_block::text FROM swarm_monitor_state WHERE monitor_name = 'escrow_usdc_outflows'");
    let fromBlock = BigInt(state.rows[0]?.last_block ?? head.toString()) + 1n;
    const start = fromBlock;
    const chunkSize = BigInt(Math.max(100, Math.min(5_000, Number(process.env.ESCROW_OUTFLOW_SCAN_BLOCKS ?? 2_000) || 2_000)));
    while (fromBlock <= head) {
      const toBlock = fromBlock + chunkSize - 1n < head ? fromBlock + chunkSize - 1n : head;
      const [events, payouts] = await Promise.all([
        getEscrowOutflows(fromBlock, toBlock),
        pool.query<{ transaction_hash: string | null; replaced_hashes: string[]; abandoned_hashes: string[] }>(
          "SELECT transaction_hash, replaced_hashes, abandoned_hashes FROM swarm_payouts",
        ),
      ]);
      const known = new Set(payouts.rows.flatMap((payout) => [payout.transaction_hash, ...payout.replaced_hashes, ...payout.abandoned_hashes].filter(Boolean).map((hash) => hash!.toLowerCase())));
      for (const event of events) {
        const tx = event.transactionHash?.toLowerCase();
        if (tx && !known.has(tx)) console.error(JSON.stringify({ event: "unrecognized_escrow_usdc_outflow", transactionHash: tx, blockNumber: event.blockNumber?.toString() }));
      }
      await pool.query("UPDATE swarm_monitor_state SET last_block = $1, updated_at = now() WHERE monitor_name = 'escrow_usdc_outflows'", [toBlock.toString()]);
      fromBlock = toBlock + 1n;
    }
    if (fromBlock > start) console.info(JSON.stringify({ event: "escrow_outflow_scan_complete", fromBlock: start.toString(), toBlock: head.toString() }));
  } catch (error) {
    console.error(JSON.stringify({ event: "escrow_outflow_scan_failed", message: error instanceof Error ? error.message : "unknown_error" }));
  } finally {
    scanningOutflows = false;
  }
}

await recoverWorkers();
await recoverPayouts();
await scanEscrowOutflows();
const workerRecovery = setInterval(() => void recoverWorkers().catch(() => console.error("Worker recovery scan failed.")), 15_000);
const payoutRecovery = setInterval(() => void recoverPayouts().catch(() => console.error("Payout recovery scan failed.")), 15_000);
const outflowMonitor = setInterval(() => void scanEscrowOutflows(), 60_000);
workerRecovery.unref?.();
payoutRecovery.unref?.();
outflowMonitor.unref?.();

const server = app.listen(port, () => console.info(`JellySwarm API listening on :${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
  });
}
