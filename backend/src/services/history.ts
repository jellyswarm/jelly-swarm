// Task history: a wallet proves it owns an address with a gas-free signature, then reads its own jobs.
// The signature is a short-lived read token (up to 7 days); it cannot move funds or change jobs.

export const HISTORY_MAX_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
export const HISTORY_PURPOSE = "Read my JellySwarm task history";
export const historyTypes = {
  HistoryAccess: [
    { name: "wallet", type: "address" },
    { name: "purpose", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const historyDomain = (chainId: number) => ({ name: "JellySwarmHistory", version: "1", chainId });

export type HistoryQuery = {
  wallet: `0x${string}`;
  deadline: number;
  signature: `0x${string}`;
  q: string;
  before: Date | null;
  limit: number;
};

/** Validates the body of POST /jobs/history. */
export function parseHistoryRequest(body: unknown, nowSeconds = Math.floor(Date.now() / 1000)): HistoryQuery | { error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const { wallet, deadline, signature } = input;
  if (typeof wallet !== "string" || !/^0x[\da-fA-F]{40}$/.test(wallet)) return { error: "invalid_client_address" };
  if (typeof signature !== "string" || !/^0x(?:[\da-fA-F]{2}){1,2048}$/.test(signature) || !Number.isSafeInteger(deadline)) {
    return { error: "invalid_history_signature" };
  }
  const expiry = deadline as number;
  if (expiry <= nowSeconds || expiry > nowSeconds + HISTORY_MAX_LIFETIME_SECONDS) return { error: "history_signature_expired" };
  const q = typeof input.q === "string" ? input.q.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  let before: Date | null = null;
  if (input.before !== undefined && input.before !== null) {
    before = new Date(String(input.before));
    if (Number.isNaN(before.getTime())) return { error: "invalid_history_cursor" };
  }
  const limit = Number.isInteger(input.limit) ? Math.min(Math.max(input.limit as number, 1), 50) : 50;
  return { wallet: wallet as `0x${string}`, deadline: expiry, signature: signature as `0x${string}`, q, before, limit };
}

export type WalletSettings = { perJobCapUsdc: number | null; dailyBudgetUsdc: number | null };

const MAX_CAP_USDC = 1_000_000;
const cap = (value: unknown): number | null | undefined => {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.01 || value > MAX_CAP_USDC) return undefined;
  return Math.round(value * 100) / 100;
};

/** Validates the settings a signed-in wallet saves. Returns null when they are invalid. */
export function parseWalletSettings(input: unknown): WalletSettings | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { perJobCapUsdc, dailyBudgetUsdc } = input as Record<string, unknown>;
  const perJob = cap(perJobCapUsdc ?? null);
  const daily = cap(dailyBudgetUsdc ?? null);
  if (perJob === undefined || daily === undefined) return null;
  return { perJobCapUsdc: perJob, dailyBudgetUsdc: daily };
}

/** Escapes a search term for ILIKE so `%`, `_` and `\` match literally. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
