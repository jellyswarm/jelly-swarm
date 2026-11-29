import { randomBytes } from "node:crypto";
import { Router, type Response } from "express";
import { keccak256, parseUnits, recoverTypedDataAddress, toBytes, type Address, type Hash } from "viem";
import { pool } from "../db";
import { assertPaymentReadiness, getChainClient, getChainConfig, getEscrowGasStatus, getEscrowUsdcBalance, getPaymentConfig, paymentClaimTypes, verifyFundingReceipt } from "../services/chain";
import { executeRefundPayout } from "../services/settlements";
import { answerFollowUp, runJobAgents } from "../services/agents";
import { parseTableSpec } from "../services/table-mode";
import { JOB_REQUEST_SCHEMA, bazaarExtension, serviceResource } from "../services/discovery";
import { parseResponseLanguage } from "../services/response-language";
import { parsePerspectiveMode, perspectiveModeError } from "../services/perspectives";
import { FOLLOW_UP_LIMIT, FOLLOW_UP_LIFETIME_SECONDS, followUpDomain, followUpTypes, parseFollowUpSubmission } from "../services/followups";
import { HISTORY_PURPOSE, historyDomain, historyTypes, likePattern, parseHistoryRequest, parseWalletSettings } from "../services/history";

export const jobsRouter = Router();

const shares = new Set([5_000, 7_000, 10_000]);
const settlementTypes = {
  SettlementDecision: [
    { name: "jobId", type: "bytes32" },
    { name: "client", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "clientShareBps", type: "uint16" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;
const paymentClaimLifetimeSeconds = 10 * 60;

function paymentConfiguration(res: Response) {
  try {
    return getPaymentConfig();
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "payment_config_missing" });
    return undefined;
  }
}

jobsRouter.post("/", async (req, res) => {
  if (process.env.JOBS_PAUSED === "true") return res.status(503).json({ error: "jobs_paused" });
  const task = typeof req.body?.task === "string" ? req.body.task.trim() : "";
  const agentCount = req.body?.agentCount;
  const clientAddress = req.body?.clientAddress;
  const paymentMode = req.body?.paymentMode ?? "x402";
  const responseLanguage = parseResponseLanguage(req.body?.responseLanguage);
  if (!responseLanguage) return res.status(400).json({ error: "invalid_response_language", supported: ["en", "zh-CN"] });
  const perspectiveMode = parsePerspectiveMode(req.body?.perspectiveMode);
  if (perspectiveMode === undefined) return res.status(400).json({ error: "invalid_perspective_mode", supported: ["diverse"] });
  if (task.length < 3 || task.length > 12_000) return res.status(400).json({ error: "invalid_task" });
  if (!Number.isInteger(agentCount) || agentCount < 1 || agentCount > 247) {
    return res.status(400).json({ error: "agent_count_out_of_range", maximum: 247 });
  }
  if (perspectiveModeError(perspectiveMode, agentCount)) return res.status(400).json({ error: "perspectives_require_three_agents", minimum: 3 });
  let workItems: string[] | null = null;
  if (req.body?.items !== undefined) {
    if (!Array.isArray(req.body.items) || req.body.items.length !== agentCount) {
      return res.status(400).json({ error: "item_count_must_match_agent_count", expected: agentCount });
    }
    if (req.body.items.some((item: unknown) => typeof item !== "string" || item.trim().length === 0 || item.trim().length > 2_000)) {
      return res.status(400).json({ error: "invalid_work_items", itemMaxLength: 2_000 });
    }
    const parsedItems: string[] = (req.body.items as string[]).map((item) => item.trim());
    if (parsedItems.reduce((total, item) => total + item.length, 0) > 12_000) {
      return res.status(400).json({ error: "work_items_too_large", maximumCharacters: 12_000 });
    }
    workItems = parsedItems;
  }
  if (typeof clientAddress !== "string" || !/^0x[\da-fA-F]{40}$/.test(clientAddress)) {
    return res.status(400).json({ error: "invalid_client_address" });
  }
  if (paymentMode !== "x402" && paymentMode !== "direct") return res.status(400).json({ error: "invalid_payment_mode" });
  const table = parseTableSpec(req.body?.table);
  if (table && "error" in table) return res.status(400).json({ error: table.error, maxItems: 40, maxColumns: 8 });
  if (table && workItems) return res.status(400).json({ error: "items_and_table_are_mutually_exclusive" });
  const outputFormat = table ? { type: "table", ...table.spec } : null;

  const payment = paymentConfiguration(res);
  if (!payment) return;
  let readiness;
  try {
    readiness = await assertPaymentReadiness();
  } catch (error) {
    return res.status(503).json({ error: error instanceof Error ? error.message : "payment_not_ready" });
  }
  try {
    const gas = await getEscrowGasStatus();
    if (!gas.sufficient) return res.status(503).json({ error: "escrow_gas_low", payoutsAvailable: gas.payoutsAvailable.toString() });
  } catch (error) {
    return res.status(503).json({ error: error instanceof Error ? error.message : "escrow_gas_status_unavailable" });
  }
  const amount = payment.pricePerAgentBaseUnits * BigInt(agentCount);
  if (amount > (1n << 128n) - 1n) return res.status(400).json({ error: "quote_too_large" });
  const configuredCap = process.env.MAX_ESCROW_BALANCE_USDC ?? "500";
  let maximumBalance: bigint;
  try {
    maximumBalance = parseUnits(configuredCap, 6);
    if (maximumBalance <= 0n) throw new Error("invalid cap");
  } catch {
    return res.status(503).json({ error: "escrow_capacity_check_unavailable" });
  }
  const jobId = randomBytes(32).toString("hex");
  const quoteClient = await pool.connect();
  try {
    await quoteClient.query("BEGIN");
    const capLock = await quoteClient.query<{ acquired: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", ["jellyswarm:escrow-balance-cap"]);
    if (!capLock.rows[0]?.acquired) {
      await quoteClient.query("ROLLBACK");
      return res.status(503).json({ error: "quote_capacity_check_busy" });
    }
    const walletLock = await quoteClient.query<{ acquired: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [`quotes:${clientAddress.toLowerCase()}`]);
    if (!walletLock.rows[0]?.acquired) {
      await quoteClient.query("ROLLBACK");
      return res.status(409).json({ error: "quote_in_progress" });
    }
    let escrowBalance: bigint;
    try {
      escrowBalance = await getEscrowUsdcBalance();
    } catch {
      await quoteClient.query("ROLLBACK");
      return res.status(503).json({ error: "escrow_capacity_check_unavailable" });
    }
    const reservations = await quoteClient.query<{ reserved: string }>(
      `SELECT coalesce(sum(amount_base_units), 0)::text AS reserved FROM swarm_jobs
       WHERE status = 'payment_pending' AND created_at > now() - interval '10 minutes'`,
    );
    if (escrowBalance + BigInt(reservations.rows[0]?.reserved ?? "0") + amount > maximumBalance) {
      await quoteClient.query("ROLLBACK");
      return res.status(503).json({ error: "escrow_at_capacity" });
    }
    const outstandingQuotes = await quoteClient.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM swarm_jobs
       WHERE client_address = $1 AND status = 'payment_pending'
         AND created_at > now() - interval '10 minutes'`,
      [clientAddress.toLowerCase()],
    );
    if ((outstandingQuotes.rows[0]?.count ?? 0) >= 20) {
      await quoteClient.query("ROLLBACK");
      return res.status(429).json({ error: "unpaid_quote_limit_exceeded", maximum: 20, windowMinutes: 10 });
    }
    await quoteClient.query(
      `INSERT INTO swarm_jobs (id, client_address, task, agent_count, amount_base_units, status, work_items, output_format, response_language, perspective_mode)
       VALUES ($1, $2, $3, $4, $5, 'payment_pending', $6::jsonb, $7::jsonb, $8, $9)`,
      [jobId, clientAddress.toLowerCase(), task, agentCount, amount.toString(), workItems ? JSON.stringify(workItems) : null, outputFormat ? JSON.stringify(outputFormat) : null, responseLanguage, perspectiveMode],
    );
    await quoteClient.query("COMMIT");
  } catch (error) {
    await quoteClient.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    quoteClient.release();
  }

  const chain = readiness.chain;
  const requirements = {
    x402Version: 1,
    resource: serviceResource(),
    accepts: [{
      scheme: "exact-transfer",
      network: `eip155:${chain.id}`,
      asset: payment.usdc,
      amount: amount.toString(),
      payTo: payment.escrow,
      resource: `/jobs/${jobId}`,
      description: `JellySwarm job with ${agentCount} agents; synthesis included`,
      extra: {
        jobId: `0x${jobId}`,
        clientAddress: clientAddress.toLowerCase(),
        agentCount,
        itemCount: workItems?.length ?? null,
        maxAgents: 247,
        workMode: workItems ? "one_agent_per_item" : table ? "table" : "independent",
        responseLanguage,
        perspectiveMode,
        pricing: {
          pricePerAgentBaseUnits: payment.pricePerAgentBaseUnits.toString(),
          asset: payment.usdc,
          assetSymbol: "USDC",
          assetDecimals: 6,
          formula: "amount = pricePerAgentBaseUnits * agentCount",
        },
        requestSchema: JOB_REQUEST_SCHEMA,
        example: {
          request: {
            task: "Compare the three most-used bridges to Elysium and recommend one.",
            agentCount: 12,
            clientAddress: "0x2241D50BfE090BEb20a2521bdaf351C42446D73c",
            paymentMode: "x402",
          },
          endpoint: `POST ${serviceResource().url}`,
        },
      },
    }],
    extensions: { bazaar: bazaarExtension() },
  };
  const response = {
    jobId: `0x${jobId}`,
    agentCount,
    workMode: workItems ? "one_agent_per_item" : table ? "table" : "independent",
    responseLanguage,
    perspectiveMode,
    itemCount: workItems?.length ?? null,
    paymentMode,
    outputFormat,
    payment: requirements,
    paymentClaim: {
      domain: { name: "JellySwarmPaymentClaim", version: "1", chainId: chain.id, verifyingContract: payment.escrow },
      types: paymentClaimTypes,
      primaryType: "PaymentClaim",
      validForSeconds: paymentClaimLifetimeSeconds,
    },
    fundCall: { contract: payment.usdc, functionName: "transfer", args: [payment.escrow, amount.toString()] },
    gasToken: "HYPE",
  };
  if (paymentMode === "x402") {
    res.setHeader("PAYMENT-REQUIRED", Buffer.from(JSON.stringify(requirements)).toString("base64"));
    return res.status(402).json({ error: "payment_required", ...response });
  }
  return res.status(201).json(response);
});

/** Checks the wallet's signed read token (see services/history.ts). */
async function verifyHistoryAccess(query: { wallet: `0x${string}`; deadline: number; signature: `0x${string}` }) {
  const chain = getChainConfig();
  return getChainClient().verifyTypedData({
    address: query.wallet,
    domain: historyDomain(chain.id),
    types: historyTypes,
    primaryType: "HistoryAccess",
    message: { wallet: query.wallet, purpose: HISTORY_PURPOSE, deadline: BigInt(query.deadline) },
    signature: query.signature,
  }).catch(() => false);
}

/** Paying details for an unpaid quote, so it can be paid from another device the wallet signed in on. */
function quotePayment(amountBaseUnits: string) {
  const payment = getPaymentConfig();
  const chain = getChainConfig();
  return {
    asset: payment.usdc,
    payTo: payment.escrow,
    amount: amountBaseUnits,
    fundCall: { contract: payment.usdc, functionName: "transfer", args: [payment.escrow, amountBaseUnits] },
    paymentClaim: {
      domain: { name: "JellySwarmPaymentClaim", version: "1", chainId: chain.id, verifyingContract: payment.escrow },
      types: paymentClaimTypes,
      primaryType: "PaymentClaim",
      validForSeconds: paymentClaimLifetimeSeconds,
    },
  };
}

// Settings that follow a signed-in wallet. Send `settings` to save; leave it out to read.
jobsRouter.post("/settings", async (req, res) => {
  const query = parseHistoryRequest(req.body);
  if ("error" in query) return res.status(400).json({ error: query.error });
  let settings = null;
  if (req.body?.settings !== undefined) {
    settings = parseWalletSettings(req.body.settings);
    if (!settings) return res.status(400).json({ error: "invalid_settings" });
  }
  if (!(await verifyHistoryAccess(query))) return res.status(403).json({ error: "invalid_history_signature" });
  const wallet = query.wallet.toLowerCase();
  const result = settings
    ? await pool.query<{ settings: Record<string, unknown>; updated_at: Date }>(
      `INSERT INTO swarm_wallet_settings (wallet, settings, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (wallet) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()
       RETURNING settings, updated_at`,
      [wallet, JSON.stringify(settings)],
    )
    : await pool.query<{ settings: Record<string, unknown>; updated_at: Date }>(
      "SELECT settings, updated_at FROM swarm_wallet_settings WHERE wallet = $1",
      [wallet],
    );
  const row = result.rows[0];
  return res.json({ settings: row?.settings ?? null, updatedAt: row ? row.updated_at.toISOString() : null });
});

// Task history for one wallet, newest first. The wallet signs a gas-free read token (see services/history.ts).
jobsRouter.post("/history", async (req, res) => {
  const query = parseHistoryRequest(req.body);
  if ("error" in query) return res.status(400).json({ error: query.error });
  if (!(await verifyHistoryAccess(query))) return res.status(403).json({ error: "invalid_history_signature" });

  const params: unknown[] = [query.wallet.toLowerCase(), query.limit + 1];
  // Unpaid quotes expire after 10 minutes, so older ones are left out of the history.
  let where = "client_address = $1 AND (status <> 'payment_pending' OR created_at > now() - interval '10 minutes')";
  if (query.before) {
    params.push(query.before);
    where += ` AND created_at < $${params.length}`;
  }
  if (query.q) {
    params.push(likePattern(query.q));
    const n = params.length;
    where += ` AND (task ILIKE $${n} OR result->>'answer' ILIKE $${n} OR id ILIKE $${n})`;
  }
  const result = await pool.query<{
    id: string;
    task: string;
    agent_count: number;
    response_language: string;
    perspective_mode: string | null;
    amount_base_units: string;
    status: string;
    created_at: Date;
    output_format: { type?: string } | null;
    answer_preview: string | null;
  }>(
    `SELECT id, task, agent_count, amount_base_units, status, created_at, output_format, response_language, perspective_mode,
            left(result->>'answer', 280) AS answer_preview
     FROM swarm_jobs WHERE ${where} ORDER BY created_at DESC LIMIT $2`,
    params,
  );
  const rows = result.rows.slice(0, query.limit);
  return res.json({
    jobs: rows.map((job) => ({
      id: `0x${job.id.trim()}`,
      task: job.task,
      agentCount: job.agent_count,
      responseLanguage: job.response_language,
      perspectiveMode: job.perspective_mode,
      amountBaseUnits: String(job.amount_base_units),
      status: job.status,
      format: job.output_format?.type === "table" ? "table" : "answer",
      answerPreview: job.answer_preview,
      createdAt: job.created_at.toISOString(),
      ...(job.status === "payment_pending" ? { payment: quotePayment(String(job.amount_base_units)) } : {}),
    })),
    nextCursor: result.rows.length > query.limit ? rows[rows.length - 1].created_at.toISOString() : null,
  });
});

jobsRouter.post("/:id/payment", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const txHash = req.body?.transactionHash;
  if (typeof txHash !== "string" || !/^0x[\da-fA-F]{64}$/.test(txHash)) {
    return res.status(400).json({ error: "invalid_transaction_hash" });
  }
  const signature = req.body?.signature;
  const deadline = req.body?.deadline;
  if (typeof signature !== "string" || !/^0x(?:[\da-fA-F]{2}){1,2048}$/.test(signature) || !Number.isSafeInteger(deadline)) {
    return res.status(400).json({ error: "invalid_payment_claim" });
  }
  const found = await pool.query<{
    client_address: string;
    amount_base_units: string;
    status: string;
    payment_tx_hash: string | null;
    created_at: Date;
  }>("SELECT client_address, amount_base_units, status, payment_tx_hash, created_at FROM swarm_jobs WHERE id = $1", [id.toLowerCase()]);
  const job = found.rows[0];
  if (!job) return res.status(404).json({ error: "job_not_found" });
  if (job.status !== "payment_pending") {
    if (job.payment_tx_hash?.toLowerCase() === txHash.toLowerCase()) {
      return res.status(202).json({ jobId: `0x${id}`, status: job.status });
    }
    return res.status(409).json({ error: "job_not_awaiting_payment", status: job.status });
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Date.now() - job.created_at.getTime() > paymentClaimLifetimeSeconds * 1000) {
    return res.status(410).json({ error: "payment_quote_expired" });
  }
  if (deadline <= nowSeconds || deadline > nowSeconds + paymentClaimLifetimeSeconds) {
    return res.status(403).json({ error: "payment_claim_expired" });
  }

  const payment = paymentConfiguration(res);
  if (!payment) return;
  const chain = getChainConfig();
  const claimValid = await getChainClient().verifyTypedData({
    address: job.client_address as Address,
    domain: { name: "JellySwarmPaymentClaim", version: "1", chainId: chain.id, verifyingContract: payment.escrow },
    types: paymentClaimTypes,
    primaryType: "PaymentClaim",
    message: {
      jobId: `0x${id}` as Hash,
      transactionHash: txHash as Hash,
      payer: job.client_address as Address,
      deadline: BigInt(deadline),
    },
    signature: signature as Hash,
  }).catch(() => false);
  if (!claimValid) return res.status(403).json({ error: "invalid_payment_claim" });

  try {
    const valid = await verifyFundingReceipt({
      transactionHash: txHash as Hash,
      clientAddress: job.client_address as `0x${string}`,
      amountBaseUnits: BigInt(job.amount_base_units),
      quoteCreatedAt: job.created_at,
    });
    if (!valid) return res.status(409).json({ error: "payment_not_confirmed" });
  } catch {
    return res.status(502).json({ error: "payment_verification_unavailable" });
  }

  let updated;
  try {
    updated = await pool.query(
      `UPDATE swarm_jobs SET status = 'queued', payment_tx_hash = $2, updated_at = now()
       WHERE id = $1 AND status = 'payment_pending' RETURNING task, agent_count`,
      [id.toLowerCase(), txHash.toLowerCase()],
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return res.status(409).json({ error: "payment_already_used" });
    }
    throw error;
  }
  if (!updated.rows[0]) return res.status(409).json({ error: "job_payment_already_recorded" });
  void runJobAgents(id.toLowerCase()).catch(() => console.error(`Job worker will recover job ${id.toLowerCase()} after its lease expires.`));
  return res.status(202).json({ jobId: `0x${id}`, status: "queued" });
});

jobsRouter.get("/:id", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const result = await pool.query(
    `SELECT id, client_address AS "clientAddress", agent_count AS "agentCount",
            amount_base_units AS "amountBaseUnits", status, payment_tx_hash AS "paymentTransactionHash",
            task, work_items AS items, output_format AS "outputFormat", response_language AS "responseLanguage", perspective_mode AS "perspectiveMode", result, error_code AS "errorCode", settlement_share_bps AS "settlementShareBps",
            settlement_deadline AS "settlementDeadline", settlement_tx_hash AS "settlementTransactionHash",
            client_payout_tx_hash AS "clientPayoutTransactionHash",
            treasury_payout_tx_hash AS "treasuryPayoutTransactionHash",
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM swarm_jobs WHERE id = $1`,
    [id.toLowerCase()],
  );
  if (!result.rows[0]) return res.status(404).json({ error: "job_not_found" });
  return res.json({ ...result.rows[0], id: `0x${id}` });
});

jobsRouter.get("/:id/agents", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const result = await pool.query(
    `SELECT agent_number AS "agentNumber", assigned_item AS "assignedItem", perspective, status, output, confidence, error_code AS "errorCode",
            created_at AS "createdAt", updated_at AS "updatedAt"
     FROM swarm_job_agents WHERE job_id = $1 ORDER BY agent_number`,
    [id.toLowerCase()],
  );
  return res.json({ agents: result.rows });
});

jobsRouter.get("/:id/timeline", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const job = await pool.query("SELECT 1 FROM swarm_jobs WHERE id = $1", [id.toLowerCase()]);
  if (!job.rows[0]) return res.status(404).json({ error: "job_not_found" });
  const result = await pool.query(
    `SELECT id, agent_number AS "agentNumber", event_type AS type, attempt_count AS attempt,
            detail, created_at AS "createdAt"
     FROM swarm_agent_events WHERE job_id = $1 ORDER BY created_at, id LIMIT 2000`,
    [id.toLowerCase()],
  );
  return res.json({ events: result.rows, available: result.rows.length > 0 });
});

jobsRouter.get("/:id/followups", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const [jobResult, followUpsResult, countResult] = await Promise.all([
    pool.query<{ id: string }>("SELECT id FROM swarm_jobs WHERE id = $1", [id.toLowerCase()]),
    pool.query(
      `SELECT id, question, answer, created_at AS "createdAt"
       FROM swarm_job_followups WHERE job_id = $1 AND status = 'completed' ORDER BY created_at, id`,
      [id.toLowerCase()],
    ),
    pool.query<{ count: number }>("SELECT count(*)::int AS count FROM swarm_job_followups WHERE job_id = $1 AND (status = 'completed' OR (status = 'running' AND updated_at > now() - interval '10 minutes'))", [id.toLowerCase()]),
  ]);
  if (!jobResult.rows[0]) return res.status(404).json({ error: "job_not_found" });
  return res.json({ followups: followUpsResult.rows, maximum: FOLLOW_UP_LIMIT, remaining: Math.max(0, FOLLOW_UP_LIMIT - (countResult.rows[0]?.count ?? 0)) });
});

jobsRouter.post("/:id/followups", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const submission = parseFollowUpSubmission(req.body);
  if ("error" in submission) return res.status(400).json({ error: submission.error });
  const now = Math.floor(Date.now() / 1000);
  if (submission.deadline <= now || submission.deadline > now + FOLLOW_UP_LIFETIME_SECONDS) {
    return res.status(403).json({ error: "follow_up_signature_expired" });
  }

  const found = await pool.query<{
    client_address: string;
    status: string;
    result: { answer?: string; agentFindings?: unknown[]; agentConfidences?: unknown[] } | null;
    response_language: "en" | "zh-CN";
  }>("SELECT client_address, status, result, response_language FROM swarm_jobs WHERE id = $1", [id.toLowerCase()]);
  const job = found.rows[0];
  if (!job) return res.status(404).json({ error: "job_not_found" });
  if (job.status !== "payout_pending" && job.status !== "settled") return res.status(409).json({ error: "job_not_ready_for_follow_up" });
  const originalAnswer = job.result?.answer;
  if (typeof originalAnswer !== "string" || !originalAnswer) return res.status(409).json({ error: "job_result_unavailable" });
  if (job.client_address.toLowerCase() !== submission.client.toLowerCase()) return res.status(403).json({ error: "follow_up_wallet_mismatch" });

  let recovered: string;
  try {
    recovered = await recoverTypedDataAddress({
      domain: followUpDomain(getChainConfig().id),
      types: followUpTypes,
      primaryType: "FollowUpQuestion",
      message: {
        jobId: `0x${id}` as Hash,
        client: submission.client as Address,
        questionHash: keccak256(toBytes(submission.question)),
        nonce: submission.nonce as Hash,
        deadline: BigInt(submission.deadline),
      },
      signature: submission.signature as Hash,
    });
  } catch {
    return res.status(400).json({ error: "invalid_follow_up_signature" });
  }
  if (recovered.toLowerCase() !== job.client_address.toLowerCase()) return res.status(403).json({ error: "invalid_follow_up_signature" });

  const nonce = submission.nonce.slice(2).toLowerCase();
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    await connection.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`jellyswarm:followups:${id.toLowerCase()}`]);
    await connection.query(
      `UPDATE swarm_job_followups SET status = 'failed', updated_at = now()
       WHERE job_id = $1 AND status = 'running' AND updated_at < now() - interval '10 minutes'`,
      [id.toLowerCase()],
    );
    const count = await connection.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM swarm_job_followups WHERE job_id = $1 AND status IN ('running', 'completed')",
      [id.toLowerCase()],
    );
    if ((count.rows[0]?.count ?? 0) >= FOLLOW_UP_LIMIT) {
      await connection.query("ROLLBACK");
      return res.status(429).json({ error: "follow_up_limit_reached", maximum: FOLLOW_UP_LIMIT });
    }
    await connection.query(
      `INSERT INTO swarm_job_followups (job_id, nonce, client_address, question, status)
       VALUES ($1, $2, $3, $4, 'running')`,
      [id.toLowerCase(), nonce, submission.client.toLowerCase(), submission.question],
    );
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {});
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return res.status(409).json({ error: "follow_up_nonce_already_used" });
    }
    throw error;
  } finally {
    connection.release();
  }

  const previous = await pool.query<{ question: string; answer: string }>(
    `SELECT question, answer FROM swarm_job_followups
     WHERE job_id = $1 AND status = 'completed' ORDER BY created_at, id`,
    [id.toLowerCase()],
  );
  let answer: string;
  try {
    const result = job.result ?? {};
    answer = await answerFollowUp({
      question: submission.question,
      language: job.response_language,
      originalAnswer,
      agentFindings: Array.isArray(result.agentFindings) ? result.agentFindings.map((value) => typeof value === "string" ? value : null) : [],
      agentConfidences: Array.isArray(result.agentConfidences) ? result.agentConfidences.map((value) => value === "high" || value === "medium" || value === "low" ? value : null) : [],
      priorFollowUps: previous.rows,
    });
  } catch {
    await pool.query("UPDATE swarm_job_followups SET status = 'failed', updated_at = now() WHERE job_id = $1 AND nonce = $2", [id.toLowerCase(), nonce]);
    return res.status(502).json({ error: "follow_up_generation_failed" });
  }
  const stored = await pool.query<{ id: number; created_at: Date }>(
    `UPDATE swarm_job_followups SET answer = $3, status = 'completed', updated_at = now()
     WHERE job_id = $1 AND nonce = $2 RETURNING id, created_at`,
    [id.toLowerCase(), nonce, answer.slice(0, 20_000)],
  );
  const updatedCount = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM swarm_job_followups WHERE job_id = $1 AND status IN ('running', 'completed')",
    [id.toLowerCase()],
  );
  return res.status(201).json({ followup: { id: stored.rows[0].id, question: submission.question, answer: answer.slice(0, 20_000), createdAt: stored.rows[0].created_at }, remaining: Math.max(0, FOLLOW_UP_LIMIT - (updatedCount.rows[0]?.count ?? 0)) });
});

jobsRouter.get("/:id/settlement/typed-data", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  const clientShareBps = Number(req.query.clientShareBps);
  const deadline = Number(req.query.deadline);
  if (!/^[\da-f]{64}$/i.test(id) || !shares.has(clientShareBps) || !Number.isSafeInteger(deadline)) {
    return res.status(400).json({ error: "invalid_settlement_decision" });
  }
  if (deadline <= Math.floor(Date.now() / 1000)) return res.status(400).json({ error: "settlement_decision_expired" });
  const payment = paymentConfiguration(res);
  if (!payment) return;
  const result = await pool.query<{ status: string; client_address: string; amount_base_units: string }>(
    "SELECT status, client_address, amount_base_units FROM swarm_jobs WHERE id = $1",
    [id.toLowerCase()],
  );
  if (!result.rows[0]) return res.status(404).json({ error: "job_not_found" });
  if (result.rows[0].status !== "failed" && result.rows[0].status !== "settlement_pending") {
    return res.status(409).json({ error: "job_not_ready_for_settlement" });
  }
  const chain = getChainConfig();
  return res.json({
    domain: { name: "JellySwarmEscrowWallet", version: "1", chainId: chain.id, verifyingContract: payment.escrow },
    types: settlementTypes,
    primaryType: "SettlementDecision",
    message: {
      jobId: `0x${id}`,
      client: result.rows[0].client_address,
      amount: result.rows[0].amount_base_units,
      clientShareBps,
      nonce: "0",
      deadline: String(deadline),
    },
  });
});

jobsRouter.post("/:id/settlement", async (req, res) => {
  const id = req.params.id.replace(/^0x/, "");
  if (!/^[\da-f]{64}$/i.test(id)) return res.status(400).json({ error: "invalid_job_id" });
  const clientShareBps = req.body?.clientShareBps;
  const deadline = req.body?.deadline;
  const signature = req.body?.signature;
  if (!shares.has(clientShareBps) || !Number.isSafeInteger(deadline) || typeof signature !== "string" || !/^0x[\da-fA-F]{130}$/.test(signature)) {
    return res.status(400).json({ error: "invalid_settlement_decision" });
  }

  const payment = paymentConfiguration(res);
  if (!payment) return;
  const treasury = process.env.TREASURY_PUBLIC_KEY;
  if (!treasury || !/^0x[\da-fA-F]{40}$/.test(treasury)) return res.status(503).json({ error: "treasury_signer_not_configured" });

  const result = await pool.query<{ status: string; client_address: string; amount_base_units: string }>(
    "SELECT status, client_address, amount_base_units FROM swarm_jobs WHERE id = $1",
    [id.toLowerCase()],
  );
  const job = result.rows[0];
  if (!job) return res.status(404).json({ error: "job_not_found" });
  if (job.status !== "failed" && job.status !== "settlement_pending") return res.status(409).json({ error: "job_not_ready_for_refund_decision" });
  if (job.status === "failed" && deadline <= Math.floor(Date.now() / 1000)) {
    return res.status(400).json({ error: "settlement_decision_expired" });
  }

  const chain = getChainConfig();
  let recovered: string;
  try {
    recovered = await recoverTypedDataAddress({
      domain: { name: "JellySwarmEscrowWallet", version: "1", chainId: chain.id, verifyingContract: payment.escrow },
      types: settlementTypes,
      primaryType: "SettlementDecision",
      message: {
        jobId: `0x${id}`,
        client: result.rows[0].client_address as `0x${string}`,
        amount: BigInt(result.rows[0].amount_base_units),
        clientShareBps,
        nonce: 0n,
        deadline: BigInt(deadline),
      },
      signature: signature as Hash,
    });
  } catch {
    return res.status(400).json({ error: "invalid_settlement_signature" });
  }
  if (recovered.toLowerCase() !== treasury.toLowerCase()) return res.status(403).json({ error: "unauthorized_treasury_signature" });

  const stored = await pool.query(
    `UPDATE swarm_jobs SET status = 'settlement_pending', settlement_share_bps = $2,
            settlement_deadline = $3, settlement_signature = $4, updated_at = now()
     WHERE id = $1 AND status = 'failed' RETURNING id`,
    [id.toLowerCase(), clientShareBps, deadline, signature],
  );
  if (!stored.rows[0]) {
    const existing = await pool.query<{ settlement_signature: string | null; settlement_share_bps: number | null }>(
      "SELECT settlement_signature, settlement_share_bps FROM swarm_jobs WHERE id = $1 AND status = 'settlement_pending'",
      [id.toLowerCase()],
    );
    if (existing.rows[0]?.settlement_signature !== signature || existing.rows[0]?.settlement_share_bps !== clientShareBps) {
      return res.status(409).json({ error: "settlement_already_recorded" });
    }
  }
  try {
    const payout = await executeRefundPayout(id.toLowerCase());
    return res.json({ jobId: `0x${id}`, status: payout.status, payouts: payout.transactions });
  } catch {
    return res.status(503).json({ error: "payout_pending_retry_required", status: "settlement_pending" });
  }
});
