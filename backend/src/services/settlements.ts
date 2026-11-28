import type { Address, Hash } from "viem";
import { randomUUID } from "node:crypto";
import { pool } from "../db";
import { broadcastEscrowTransfer, getChainClient, getPaymentConfig, getRecommendedGasPrice, prepareEscrowTransfer } from "./chain";

type PayoutJob = {
  client_address: string;
  amount_base_units: string;
  automatic_refund_base_units: string;
  status: string;
  settlement_share_bps: number | null;
  client_payout_tx_hash: string | null;
  treasury_payout_tx_hash: string | null;
};
type PayoutIntent = {
  recipient: string;
  amount_base_units: string;
  status: string;
  nonce: string | null;
  raw_transaction: string | null;
  transaction_hash: string | null;
  gas_price: string | null;
  replaced_hashes: string[];
  replacement_count: number;
  broadcast_at: Date | null;
  created_at: Date;
  abandoned_hashes?: string[];
};

const nonceLock = "jellyswarm:escrow-payout-nonce";
const scheduledPayouts = new Map<string, Promise<void>>();

function payoutErrorCode(error: unknown): string {
  const detail = error instanceof Error
    ? String((error as Error & { details?: string }).details ?? error.message).toLowerCase()
    : "";
  if (detail.includes("max fee per gas less than block base fee")) return "gas_price_below_base_fee";
  if (detail.includes("insufficient funds")) return "escrow_gas_balance_low";
  if (detail.includes("nonce too low")) return "payout_nonce_already_used";
  if (detail.includes("replacement transaction underpriced")) return "replacement_underpriced";
  if (detail.includes("transaction reverted")) return "payout_transaction_reverted";
  const message = error instanceof Error ? error.message : "";
  return /^[a-zA-Z0-9_:-]{1,80}$/.test(message) ? message : "payout_broadcast_failed";
}

function payoutErrorDetail(error: unknown): string {
  if (!(error instanceof Error)) return "unknown_error";
  const detail = String((error as Error & { details?: string; shortMessage?: string }).details ?? (error as Error & { shortMessage?: string }).shortMessage ?? error.message);
  return detail.replace(/0x[\da-fA-F]{100,}/g, "[signed transaction omitted]").replace(/[\r\n\t]+/g, " ").slice(0, 240);
}

async function lockJob(jobId: string, run: () => Promise<{ status: string; transactions: string[] }>) {
  const lockToken = randomUUID();
  const acquired = await pool.query(
    `INSERT INTO swarm_payout_job_locks (job_id, lock_token, expires_at)
     VALUES ($1, $2, now() + interval '5 minutes')
     ON CONFLICT (job_id) DO UPDATE SET lock_token = EXCLUDED.lock_token, expires_at = EXCLUDED.expires_at
     WHERE swarm_payout_job_locks.expires_at < now()
     RETURNING job_id`,
    [jobId, lockToken],
  );
  if (!acquired.rowCount) return { status: "payout_busy", transactions: [] as string[] };
  try {
    return await run();
  } finally {
    await pool.query("DELETE FROM swarm_payout_job_locks WHERE job_id = $1 AND lock_token = $2", [jobId, lockToken]).catch(() => {});
  }
}

async function parkPayout(jobId: string, kind: "client" | "treasury", errorCode: string): Promise<void> {
  await pool.query("UPDATE swarm_payouts SET status = 'failed', error_code = $3, updated_at = now() WHERE job_id = $1 AND kind = $2", [jobId, kind, errorCode]);
  await pool.query("UPDATE swarm_jobs SET status = 'payout_failed', error_code = $2, updated_at = now() WHERE id = $1 AND status IN ('payout_pending', 'settlement_pending')", [jobId, errorCode]);
  console.error(JSON.stringify({ event: "payout_parked_for_operator", jobId, kind, errorCode }));
}

async function persistSignedIntent(jobId: string, kind: "client" | "treasury", recipient: Address, amount: bigint): Promise<PayoutIntent> {
  const column = kind === "client" ? "client_payout_tx_hash" : "treasury_payout_tx_hash";
  await pool.query(
    `INSERT INTO swarm_payouts (job_id, kind, recipient, amount_base_units, status)
     VALUES ($1, $2, $3, $4, 'prepared') ON CONFLICT (job_id, kind) DO NOTHING`,
    [jobId, kind, recipient, amount.toString()],
  );

  const lockConnection = await pool.connect();
  try {
    await lockConnection.query("SELECT pg_advisory_lock(hashtext($1))", [nonceLock]);
    await lockConnection.query("BEGIN");
    const found = await lockConnection.query<PayoutIntent>(
      `SELECT recipient, amount_base_units, status, nonce, raw_transaction, transaction_hash
              , gas_price, replaced_hashes, replacement_count, broadcast_at, created_at
              , abandoned_hashes
       FROM swarm_payouts WHERE job_id = $1 AND kind = $2 FOR UPDATE`,
      [jobId, kind],
    );
    const intent = found.rows[0];
    if (!intent) throw new Error("payout_intent_missing");
    if (intent.recipient.toLowerCase() !== recipient.toLowerCase() || BigInt(intent.amount_base_units) !== amount) {
      throw new Error("payout_intent_mismatch");
    }

    if (!intent.transaction_hash && !intent.raw_transaction) {
      const { escrow } = getPaymentConfig();
      const [pendingNonce, highestStored] = await Promise.all([
        getChainClient().getTransactionCount({ address: escrow, blockTag: "pending" }),
        lockConnection.query<{ nonce: string | null }>("SELECT max(nonce)::text AS nonce FROM swarm_payouts WHERE nonce IS NOT NULL"),
      ]);
      const storedNonce = highestStored.rows[0]?.nonce;
      const nonce = Math.max(pendingNonce, storedNonce === null || storedNonce === undefined ? 0 : Number(storedNonce) + 1);
      const prepared = await prepareEscrowTransfer(recipient, amount, nonce);
      const saved = await lockConnection.query(
        `UPDATE swarm_payouts SET nonce = $3, raw_transaction = $4, transaction_hash = $5, gas_price = $6,
                attempt_count = attempt_count + 1, updated_at = now()
         WHERE job_id = $1 AND kind = $2 AND transaction_hash IS NULL
         RETURNING transaction_hash`,
        [jobId, kind, nonce, prepared.serializedTransaction, prepared.hash, prepared.gasPrice.toString()],
      );
      if (!saved.rowCount) throw new Error("payout_intent_race");
      await lockConnection.query(`UPDATE swarm_jobs SET ${column} = $2, updated_at = now() WHERE id = $1`, [jobId, prepared.hash]);
    }
    await lockConnection.query("COMMIT");
    const latest = await lockConnection.query<PayoutIntent>(
      `SELECT recipient, amount_base_units, status, nonce, raw_transaction, transaction_hash,
              gas_price, replaced_hashes, replacement_count, broadcast_at, created_at
       FROM swarm_payouts WHERE job_id = $1 AND kind = $2`,
      [jobId, kind],
    );
    return latest.rows[0];
  } catch (error) {
    await lockConnection.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    try {
      await lockConnection.query("SELECT pg_advisory_unlock(hashtext($1))", [nonceLock]);
    } finally {
      lockConnection.release();
    }
  }
}

async function replaceStuckIntent(jobId: string, kind: "client" | "treasury"): Promise<PayoutIntent | null> {
  const column = kind === "client" ? "client_payout_tx_hash" : "treasury_payout_tx_hash";
  const connection = await pool.connect();
  try {
    await connection.query("SELECT pg_advisory_lock(hashtext($1))", [nonceLock]);
    await connection.query("BEGIN");
    const result = await connection.query<PayoutIntent>(
      `SELECT recipient, amount_base_units, status, nonce, raw_transaction, transaction_hash,
              gas_price, replaced_hashes, replacement_count, broadcast_at, created_at
              , abandoned_hashes
       FROM swarm_payouts WHERE job_id = $1 AND kind = $2 FOR UPDATE`,
      [jobId, kind],
    );
    const current = result.rows[0];
    if (!current || current.nonce === null || !current.gas_price || current.replacement_count >= 2) {
      await connection.query("ROLLBACK");
      return null;
    }
    const submittedAt = current.broadcast_at?.getTime() ?? current.created_at.getTime();
    const retryDelayMs = current.broadcast_at ? 120_000 : 30_000;
    if (Date.now() - submittedAt < retryDelayMs) {
      await connection.query("ROLLBACK");
      return null;
    }
    const networkGasPrice = await getRecommendedGasPrice();
    const previousGasPrice = BigInt(current.gas_price);
    const bumpedGasPrice = previousGasPrice * 125n / 100n + 1n;
    const prepared = await prepareEscrowTransfer(
      current.recipient as Address,
      BigInt(current.amount_base_units),
      Number(current.nonce),
      networkGasPrice > bumpedGasPrice ? networkGasPrice : bumpedGasPrice,
    );
    await connection.query(
      `UPDATE swarm_payouts SET replaced_hashes = array_append(replaced_hashes, transaction_hash),
              raw_transaction = $3, transaction_hash = $4, gas_price = $5,
              replacement_count = replacement_count + 1, status = 'prepared', broadcast_at = NULL, error_code = NULL,
              attempt_count = attempt_count + 1, updated_at = now()
       WHERE job_id = $1 AND kind = $2`,
      [jobId, kind, prepared.serializedTransaction, prepared.hash, prepared.gasPrice.toString()],
    );
    await connection.query(`UPDATE swarm_jobs SET ${column} = $2, updated_at = now() WHERE id = $1`, [jobId, prepared.hash]);
    await connection.query("COMMIT");
    const latest = await connection.query<PayoutIntent>(
      `SELECT recipient, amount_base_units, status, nonce, raw_transaction, transaction_hash,
              gas_price, replaced_hashes, replacement_count, broadcast_at, created_at
       FROM swarm_payouts WHERE job_id = $1 AND kind = $2`,
      [jobId, kind],
    );
    return latest.rows[0] ?? null;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    try {
      await connection.query("SELECT pg_advisory_unlock(hashtext($1))", [nonceLock]);
    } finally {
      connection.release();
    }
  }
}

async function trackedTransferInternal(
  jobId: string,
  kind: "client" | "treasury",
  recipient: Address,
  amount: bigint,
  existingHash: string | null,
): Promise<string | null> {
  if (amount === 0n) return null;
  if (existingHash) {
    await pool.query(
      `INSERT INTO swarm_payouts (job_id, kind, recipient, amount_base_units, status, transaction_hash)
       VALUES ($1, $2, $3, $4, 'broadcast', $5) ON CONFLICT (job_id, kind) DO NOTHING`,
      [jobId, kind, recipient, amount.toString(), existingHash],
    );
  }
  const intent = await persistSignedIntent(jobId, kind, recipient, amount);
  if (intent.status === "confirmed") return intent.transaction_hash;
  if (intent.status === "failed") throw new Error("payout_transaction_failed_operator_action_required");
  if (!intent.transaction_hash) throw new Error("payout_transaction_hash_missing");

  const priorHashes = [...(intent.replaced_hashes ?? []), intent.transaction_hash];
  for (const hash of priorHashes) {
    try {
      const knownReceipt = await getChainClient().getTransactionReceipt({ hash: hash as Hash });
      if (knownReceipt.status === "success") {
        await pool.query("UPDATE swarm_payouts SET status = 'confirmed', updated_at = now() WHERE job_id = $1 AND kind = $2", [jobId, kind]);
        const column = kind === "client" ? "client_payout_tx_hash" : "treasury_payout_tx_hash";
        await pool.query(`UPDATE swarm_jobs SET ${column} = $2, updated_at = now() WHERE id = $1`, [jobId, hash]);
        return hash;
      }
      await parkPayout(jobId, kind, "payout_transaction_reverted");
      throw new Error("payout_transaction_reverted");
    } catch (error) {
      if (error instanceof Error && error.message === "payout_transaction_reverted") throw error;
    }
  }

  if (intent.nonce !== null) {
    const { escrow } = getPaymentConfig();
    const minedNonce = await getChainClient().getTransactionCount({ address: escrow, blockTag: "latest" });
    if (minedNonce > BigInt(intent.nonce)) {
      await parkPayout(jobId, kind, "payout_nonce_used_by_unknown_transaction");
      throw new Error("payout_nonce_used_by_unknown_transaction");
    }
  }

  const replacement = await replaceStuckIntent(jobId, kind);
  const activeIntent = replacement ?? intent;

  if (activeIntent.raw_transaction) {
    try {
      const broadcastHash = await broadcastEscrowTransfer(activeIntent.raw_transaction as `0x${string}`);
      if (broadcastHash.toLowerCase() !== activeIntent.transaction_hash?.toLowerCase()) throw new Error("payout_transaction_hash_mismatch");
      await pool.query(
        "UPDATE swarm_payouts SET status = 'broadcast', error_code = NULL, broadcast_at = COALESCE(broadcast_at, now()), updated_at = now() WHERE job_id = $1 AND kind = $2 AND status <> 'confirmed'",
        [jobId, kind],
      );
    } catch (error) {
      if (error instanceof Error && error.message === "payout_transaction_hash_mismatch") throw error;
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      const alreadySubmitted = message.includes("already known") || message.includes("known transaction") || message.includes("already imported");
      if (!alreadySubmitted) throw error;
    }
  }

  let receipt;
  try {
    receipt = await getChainClient().waitForTransactionReceipt({ hash: activeIntent.transaction_hash as Hash, confirmations: 3, timeout: 90_000 });
  } catch {
    throw new Error("payout_confirmation_pending");
  }
  if (receipt.status !== "success") {
    await parkPayout(jobId, kind, "payout_transaction_reverted");
    throw new Error("payout_transaction_reverted");
  }
  await pool.query(
    "UPDATE swarm_payouts SET status = 'confirmed', error_code = NULL, updated_at = now() WHERE job_id = $1 AND kind = $2",
    [jobId, kind],
  );
  const column = kind === "client" ? "client_payout_tx_hash" : "treasury_payout_tx_hash";
  await pool.query(`UPDATE swarm_jobs SET ${column} = $2, updated_at = now() WHERE id = $1`, [jobId, activeIntent.transaction_hash]);
  return activeIntent.transaction_hash;
}

async function trackedTransfer(
  jobId: string,
  kind: "client" | "treasury",
  recipient: Address,
  amount: bigint,
  existingHash: string | null,
): Promise<string | null> {
  try {
    return await trackedTransferInternal(jobId, kind, recipient, amount, existingHash);
  } catch (error) {
    const errorCode = payoutErrorCode(error);
    if (["payout_transaction_reverted", "payout_nonce_used_by_unknown_transaction", "payout_transaction_hash_mismatch", "payout_intent_mismatch"].includes(errorCode)) {
      await parkPayout(jobId, kind, errorCode).catch(() => {});
    }
    await pool.query(
      "UPDATE swarm_payouts SET error_code = $3, updated_at = now() WHERE job_id = $1 AND kind = $2 AND status <> 'confirmed'",
      [jobId, kind, errorCode],
    ).catch(() => {});
    console.error(JSON.stringify({
      event: "payout_transfer_failed",
      jobId,
      kind,
      errorCode,
      detail: payoutErrorDetail(error),
      errorType: error instanceof Error ? error.name : "unknown_error",
    }));
    throw error;
  }
}

async function loadPayoutJob(jobId: string) {
  const result = await pool.query<PayoutJob>(
    `SELECT client_address, amount_base_units, automatic_refund_base_units, status, settlement_share_bps,
            client_payout_tx_hash, treasury_payout_tx_hash
     FROM swarm_jobs WHERE id = $1`,
    [jobId],
  );
  return result.rows[0];
}

export async function executeSuccessPayout(jobId: string) {
  return lockJob(jobId, async () => {
    const payment = getPaymentConfig();
    const job = await loadPayoutJob(jobId);
    if (!job) throw new Error("job_not_found");
    if (job.status === "settled") return { status: "settled", transactions: [] as string[] };
    if (job.status !== "payout_pending") throw new Error("success_payout_not_pending");

    const amount = BigInt(job.amount_base_units);
    const clientAmount = BigInt(job.automatic_refund_base_units);
    if (clientAmount > amount) throw new Error("automatic_refund_exceeds_job_amount");
    const clientHash = await trackedTransfer(jobId, "client", job.client_address as Address, clientAmount, job.client_payout_tx_hash);
    const treasuryHash = await trackedTransfer(
      jobId,
      "treasury",
      payment.treasury,
      amount - clientAmount,
      job.treasury_payout_tx_hash,
    );
    await pool.query(
      "UPDATE swarm_jobs SET status = 'settled', settlement_tx_hash = $2, updated_at = now() WHERE id = $1 AND status = 'payout_pending'",
      [jobId, treasuryHash ?? clientHash],
    );
    return { status: "settled", transactions: [clientHash, treasuryHash].filter((hash): hash is string => Boolean(hash)) };
  });
}

export async function executeRefundPayout(jobId: string) {
  return lockJob(jobId, async () => {
    const payment = getPaymentConfig();
    const job = await loadPayoutJob(jobId);
    if (!job) throw new Error("job_not_found");
    if (job.status === "settled") return { status: "settled", transactions: [] as string[] };
    if (job.status !== "settlement_pending" || !job.settlement_share_bps) throw new Error("refund_payout_not_pending");

    const amount = BigInt(job.amount_base_units);
    const clientAmount = (amount * BigInt(job.settlement_share_bps)) / 10_000n;
    const treasuryAmount = amount - clientAmount;
    const clientHash = await trackedTransfer(jobId, "client", job.client_address as Address, clientAmount, job.client_payout_tx_hash);
    const treasuryHash = await trackedTransfer(jobId, "treasury", payment.treasury, treasuryAmount, job.treasury_payout_tx_hash);
    await pool.query(
      "UPDATE swarm_jobs SET status = 'settled', settlement_tx_hash = $2, updated_at = now() WHERE id = $1 AND status = 'settlement_pending'",
      [jobId, treasuryHash ?? clientHash],
    );
    return { status: "settled", transactions: [clientHash, treasuryHash].filter((hash): hash is string => Boolean(hash)) };
  });
}

/** Start a payout retry without holding an HTTP request open while confirmations arrive. */
export function schedulePayoutRecovery(jobId: string, status: "payout_pending" | "settlement_pending"): void {
  if (scheduledPayouts.has(jobId)) return;
  const maximum = Math.min(10, Math.max(1, Number(process.env.MAX_CONCURRENT_PAYOUTS ?? 2) || 2));
  if (scheduledPayouts.size >= maximum) return;
  const execute = status === "payout_pending" ? executeSuccessPayout : executeRefundPayout;
  const attempt = execute(jobId)
    .then((result) => {
      console.info(JSON.stringify({ event: "payout_recovery_finished", jobId, status: result.status }));
    })
    .catch((error: unknown) => {
      console.error(JSON.stringify({ event: "payout_recovery_pending", jobId, errorCode: payoutErrorCode(error), detail: payoutErrorDetail(error) }));
    })
    .finally(() => scheduledPayouts.delete(jobId));
  scheduledPayouts.set(jobId, attempt);
}

export async function retryFailedPayout(jobId: string, kind: "client" | "treasury", transactionHash: string, signature: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const payout = await client.query<{ transaction_hash: string | null; status: string }>(
      "SELECT transaction_hash, status FROM swarm_payouts WHERE job_id = $1 AND kind = $2 FOR UPDATE",
      [jobId, kind],
    );
    if (!payout.rows[0] || payout.rows[0].status !== "failed" || payout.rows[0].transaction_hash?.toLowerCase() !== transactionHash.toLowerCase()) {
      await client.query("ROLLBACK");
      return false;
    }
    const updated = await client.query(
      `UPDATE swarm_payouts SET abandoned_hashes = array_append(abandoned_hashes, transaction_hash),
              transaction_hash = NULL, raw_transaction = NULL, nonce = NULL, gas_price = NULL,
              status = 'prepared', error_code = NULL, broadcast_at = NULL, retry_signature = $3, updated_at = now()
       WHERE job_id = $1 AND kind = $2 AND status = 'failed' RETURNING job_id`,
      [jobId, kind, signature],
    );
    await client.query(
      `UPDATE swarm_jobs SET status = CASE WHEN settlement_share_bps IS NULL THEN 'payout_pending' ELSE 'settlement_pending' END,
              error_code = NULL, updated_at = now() WHERE id = $1 AND status = 'payout_failed'`,
      [jobId],
    );
    await client.query("COMMIT");
    return Boolean(updated.rowCount);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
