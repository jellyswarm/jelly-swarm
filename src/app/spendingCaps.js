// Spending caps are a purely local, advisory guard: nothing here is sent to the backend or
// enforced on chain. They just warn before a quote would cross a limit you set yourself.
import { loadJobs } from "./lib.js";

const CAPS_KEY = "jellyswarm-spending-caps";

export function getCaps() {
  try {
    const v = JSON.parse(localStorage.getItem(CAPS_KEY) || "{}");
    return {
      perJobCapUsdc: Number.isFinite(v.perJobCapUsdc) && v.perJobCapUsdc > 0 ? v.perJobCapUsdc : null,
      dailyBudgetUsdc: Number.isFinite(v.dailyBudgetUsdc) && v.dailyBudgetUsdc > 0 ? v.dailyBudgetUsdc : null,
    };
  } catch {
    return { perJobCapUsdc: null, dailyBudgetUsdc: null };
  }
}

export const CAPS_EVENT = "jellyswarm-caps";

export function setCaps(caps) {
  try {
    localStorage.setItem(CAPS_KEY, JSON.stringify(caps));
  } catch {
    /* storage blocked: caps just won't persist across reloads */
  }
  window.dispatchEvent(new Event(CAPS_EVENT));
}

/** A decimal USDC string or number ("15.5") to base units (6 decimals), for comparing against on-chain amounts. */
export function usdcToBaseUnits(decimal) {
  const [whole, frac = ""] = String(decimal).split(".");
  return BigInt(whole || "0") * 1_000_000n + BigInt((frac + "000000").slice(0, 6) || "0");
}

/** Sum of paid jobs' amounts created today (local calendar day), in base units. */
export function todaysSpendBaseUnits() {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  return loadJobs()
    // Paid here (txHash) or paid on another device and synced (status past payment_pending).
    .filter((j) => (j.txHash || (j.status && j.status !== "payment_pending")) && j.amount && j.createdAt >= startOfDay.getTime())
    .reduce((sum, j) => sum + BigInt(j.amount), 0n);
}
