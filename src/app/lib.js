// Shared helpers for the app: formatting, the same-origin API client and the local job history.
import { useSyncExternalStore } from "react";

export const MAX_AGENTS = 247;
export const PRICE_PER_AGENT = 300_000n; // 0.30 USDC, display estimate only: the API quote is authoritative.
export const JOB_ID = /^0x[0-9a-fA-F]{64}$/;
export const LIVE = new Set(["queued", "running", "payout_pending", "settlement_pending", "payout_failed"]);
export const ACTIVE = new Set(["payment_pending", "queued", "running", "payout_pending", "settlement_pending", "payout_failed"]);
export const JELLIES = ["jelly-mint.png", "jelly-cube.png", "jelly-sky.png", "jelly-a.png", "jelly-c.png"];

export const STATUS = {
  payment_pending: { label: "Waiting for payment", tone: "warn" },
  queued: { label: "Queued", tone: "live" },
  running: { label: "Swarm working", tone: "live" },
  payout_pending: { label: "Answer ready", tone: "good" },
  settled: { label: "Settled", tone: "good" },
  failed: { label: "Failed · under review", tone: "bad" },
  settlement_pending: { label: "Refund being paid", tone: "warn" },
  payout_failed: { label: "Payout needs operator review", tone: "bad" },
};

export const short = (s, a = 6, b = 4) => (s && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s || "");
export const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function formatUsdc(base) {
  const v = BigInt(base || 0);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}.${frac.length < 2 ? frac.padEnd(2, "0") : frac}`;
}

// ───────────────────────── API (same-origin /api proxy) ─────────────────────────

export const ERRORS = {
  invalid_task: "Your task needs between 3 and 12,000 characters.",
  agent_count_out_of_range: "Pick between 1 and 247 agents.",
  invalid_client_address: "Connect a valid wallet first.",
  invalid_payment_mode: "Choose x402 or Direct.",
  invalid_response_language: "Choose English or Mandarin Chinese.",
  invalid_table: "Set up your table with rows and columns.",
  invalid_table_items: "Use 1 to 40 different rows, each under 200 characters.",
  invalid_table_columns: "Use 1 to 8 different columns, each under 60 characters.",
  item_count_must_match_agent_count: "Add exactly one item for each agent.",
  invalid_work_items: "Each assigned item must be between 1 and 2,000 characters.",
  work_items_too_large: "Keep the full item list under 12,000 characters.",
  items_and_table_are_mutually_exclusive: "Choose either one agent per item or table mode.",
  invalid_job_id: "That doesn't look like a job ID. It starts with 0x and has 64 characters after it.",
  invalid_transaction_hash: "That payment transaction hash isn't valid.",
  job_not_found: "We couldn't find that job. Check the ID and try again.",
  payment_not_confirmed: "Your payment isn't confirmed yet. We'll keep checking.",
  payment_verification_unavailable: "We can't check payments right now. Your job and transaction are saved, so try again in a moment.",
  job_not_awaiting_payment: "This job isn't waiting for a payment anymore.",
  job_payment_already_recorded: "A payment is already recorded for this job.",
  quote_too_large: "That quote is too large. Try fewer agents.",
  escrow_gas_low: "New jobs are paused until the escrow wallet has enough HYPE to pay out completed jobs.",
  escrow_at_capacity: "New jobs are temporarily paused while the escrow balance is at its safety limit.",
  quote_capacity_check_busy: "The escrow safety check is busy. Please wait a moment and request your quote again.",
  quote_in_progress: "A quote for this wallet is already being prepared. Please wait and try again.",
  jobs_paused: "New jobs are temporarily paused. Please try again later.",
  payment_quote_expired: "This quote expired. Create a new quote before paying.",
  invalid_history_signature: "Your history sign-in didn't check out. Sign again to load your history.",
  history_signature_expired: "Your history sign-in expired. Sign again to load your history.",
  rate_limit_exceeded: "Too many requests. Please wait a minute and try again.",
  backend_unavailable: "JellySwarm is unreachable right now. Please try again shortly.",
  backend_proxy_not_configured: "The app isn't connected to JellySwarm yet. Please contact the team.",
  unauthorized: "The app isn't connected to JellySwarm correctly. Please contact the team.",
};

const errorText = (code, status) =>
  ERRORS[code] ||
  (status === 401 ? ERRORS.unauthorized : status >= 500 ? ERRORS.backend_unavailable : "Something went wrong. Please try again.");

export class ApiError extends Error {
  constructor(status, body) {
    super(errorText(body?.error, status));
    this.status = status;
    this.code = body?.error || `http_${status}`;
  }
}

/** Calls the same-origin proxy. Never throws on an HTTP status; throws ApiError only if unreachable. */
export async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json", accept: "application/json" } : { accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, { error: "backend_unavailable" });
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

// ───────────────────────── local job history ─────────────────────────

const STORE_KEY = "jellyswarm-jobs-v2";
const listeners = new Set();
let cache = null;

function read() {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
    cache = Array.isArray(v) ? v : [];
  } catch {
    cache = [];
  }
  return cache;
}

export const loadJobs = () => read();
export const storedJob = (id) => read().find((j) => j.jobId.toLowerCase() === String(id).toLowerCase());

export function saveJob(input) {
  // Drop undefined fields so a partial update never erases what was saved with the quote.
  const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const jobs = [...read()];
  const i = jobs.findIndex((j) => j.jobId === patch.jobId);
  if (i >= 0) jobs[i] = { ...jobs[i], ...patch };
  else jobs.unshift({ createdAt: Date.now(), ...patch });
  write(jobs);
}

const MAX_STORED = 200;
function write(jobs) {
  cache = jobs.slice(0, MAX_STORED);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(cache));
  } catch {
    /* storage blocked: the job still works for this session */
  }
  listeners.forEach((fn) => fn());
}

/** Merges jobs loaded from the wallet's history into this browser's list, newest first. */
export function mergeJobs(list) {
  const jobs = [...read()];
  for (const input of list) {
    const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null));
    const i = jobs.findIndex((j) => j.jobId.toLowerCase() === patch.jobId.toLowerCase());
    if (i >= 0) jobs[i] = { ...jobs[i], ...patch };
    else jobs.push(patch);
  }
  jobs.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
  write(jobs);
}

/** Removes jobs from this browser's list. */
export function removeJobs(match) {
  write(read().filter((j) => !match(j)));
}

// ───────────────────────── wallet task history ─────────────────────────
// The wallet signs a gas-free read token once; it lets this app read that wallet's jobs for 7 days.

export const HISTORY_PURPOSE = "Read my JellySwarm task history";
export const HISTORY_TYPES = {
  HistoryAccess: [
    { name: "wallet", type: "address" },
    { name: "purpose", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
};
export const historyDomain = (chainId) => ({ name: "JellySwarmHistory", version: "1", chainId });
const AUTH_KEY = "jellyswarm-history-auth";

function readAuth() {
  try {
    const v = JSON.parse(localStorage.getItem(AUTH_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** The saved read token for this wallet, if it is still valid for at least a minute. */
export function historyAuth(address) {
  const auth = address && readAuth()[address.toLowerCase()];
  return auth && auth.deadline > Date.now() / 1000 + 60 ? auth : null;
}

export function saveHistoryAuth(address, auth) {
  const all = readAuth();
  if (auth) all[address.toLowerCase()] = auth;
  else delete all[address.toLowerCase()];
  try {
    localStorage.setItem(AUTH_KEY, JSON.stringify(all));
  } catch {}
}

/** One page of a wallet's history from the API, shaped like the local job list. */
export async function fetchHistory(address, auth, { q = "", before = null } = {}) {
  const res = await api("/jobs/history", {
    method: "POST",
    body: { wallet: address, deadline: auth.deadline, signature: auth.signature, q, before, limit: 50 },
  });
  if (!res.ok) throw new ApiError(res.status, res.data);
  const jobs = (res.data.jobs || []).map((j) => ({
    jobId: j.id,
    task: String(j.task || "").slice(0, 280),
    agentCount: j.agentCount,
    amount: j.amountBaseUnits,
    status: j.status,
    format: j.format === "table" ? "table" : undefined,
    answerPreview: j.answerPreview || undefined,
    clientAddress: address.toLowerCase(),
    createdAt: Date.parse(j.createdAt) || undefined,
    // Unpaid quotes come with their paying details, so they can be paid on this device too.
    ...(j.payment
      ? { payTo: j.payment.payTo, asset: j.payment.asset, fundCall: j.payment.fundCall, paymentClaim: j.payment.paymentClaim }
      : {}),
  }));
  return { jobs, nextCursor: res.data.nextCursor || null };
}

addEventListener("storage", (e) => {
  if (e.key !== STORE_KEY) return;
  cache = null;
  listeners.forEach((fn) => fn());
});

export function useJobs() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read,
  );
}
