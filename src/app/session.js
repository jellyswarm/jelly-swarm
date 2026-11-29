// Wallet sign-in: one free signature lets this app read the wallet's jobs and settings for 7 days,
// so job history, unpaid quotes and spending caps follow the wallet to any device.
import { useSyncExternalStore } from "react";
import { signTypedData } from "wagmi/actions";
import {
  ApiError,
  HISTORY_PURPOSE,
  HISTORY_TYPES,
  api,
  fetchHistory,
  historyAuth,
  historyDomain,
  loadJobs,
  mergeJobs,
  removeJobs,
  saveHistoryAuth,
} from "./lib.js";
import { config, elysium } from "./wallet.js";
import { getCaps, setCaps } from "./spendingCaps.js";

const SIGN_LIFETIME = 7 * 24 * 60 * 60 - 300;
const MAX_PAGES = 4; // 200 jobs, the most this browser keeps

let state = { address: null, status: "idle", count: 0, syncedAt: null, error: "" }; // status: idle | syncing | synced | error
const listeners = new Set();
function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function useSession() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}

export const isSignedIn = (address) => Boolean(address && historyAuth(address));

/** Asks the wallet for the free sign-in signature. */
export async function signIn(address) {
  const deadline = Math.floor(Date.now() / 1000) + SIGN_LIFETIME;
  let signature;
  try {
    signature = await signTypedData(config, {
      account: address,
      domain: historyDomain(elysium.id),
      types: HISTORY_TYPES,
      primaryType: "HistoryAccess",
      message: { wallet: address, purpose: HISTORY_PURPOSE, deadline: BigInt(deadline) },
    });
  } catch (e) {
    if (e?.name === "UserRejectedRequestError" || /reject|denied/i.test(e?.shortMessage || e?.message || "")) {
      throw new Error("You declined the signature. Nothing was shared.");
    }
    throw new Error("Your wallet couldn't sign. Please try again.");
  }
  saveHistoryAuth(address, { deadline, signature });
  return sync(address);
}

/** Forgets the sign-in on this browser. With `forget`, also removes that wallet's jobs from this browser. */
export function signOut(address, { forget = false } = {}) {
  saveHistoryAuth(address, null);
  if (forget) removeJobs((j) => j.clientAddress?.toLowerCase() === address.toLowerCase());
  set({ address, status: "idle", count: 0, syncedAt: null, error: "" });
}

async function settingsCall(address, auth, settings) {
  const res = await api("/jobs/settings", {
    method: "POST",
    body: { wallet: address, deadline: auth.deadline, signature: auth.signature, ...(settings ? { settings } : {}) },
  });
  if (!res.ok) throw new ApiError(res.status, res.data);
  return res.data.settings;
}

/** Saves spending caps to the wallet when signed in. Returns false when not signed in. */
export async function pushCaps(address, caps) {
  const auth = historyAuth(address);
  if (!auth) return false;
  await settingsCall(address, auth, caps);
  return true;
}

let running = null;
/** Pulls the wallet's jobs and settings into this browser. Safe to call often; overlapping calls share one run. */
export function sync(address) {
  const auth = historyAuth(address);
  if (!auth) {
    set({ address, status: "idle", count: 0, syncedAt: null, error: "" });
    return Promise.resolve(null);
  }
  if (running?.address === address) return running.promise;
  set({ address, status: "syncing", error: "" });
  const promise = (async () => {
    try {
      let before = null;
      let count = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await fetchHistory(address, auth, { before });
        mergeJobs(res.jobs);
        count += res.jobs.length;
        if (!res.nextCursor) break;
        before = res.nextCursor;
      }
      // Settings: the wallet's saved caps win; on the first sign-in, this browser's caps are uploaded.
      try {
        const saved = await settingsCall(address, auth);
        const local = getCaps();
        if (saved) setCaps({ perJobCapUsdc: saved.perJobCapUsdc ?? null, dailyBudgetUsdc: saved.dailyBudgetUsdc ?? null });
        else if (local.perJobCapUsdc || local.dailyBudgetUsdc) await settingsCall(address, auth, local);
      } catch {
        /* jobs still synced; settings try again next time */
      }
      set({ address, status: "synced", count, syncedAt: Date.now(), error: "" });
      return count;
    } catch (e) {
      if (e.code === "invalid_history_signature" || e.code === "history_signature_expired") saveHistoryAuth(address, null);
      set({ address, status: "error", error: e.message });
      throw e;
    } finally {
      running = null;
    }
  })();
  running = { address, promise };
  return promise;
}

/** How many jobs in this browser belong to the wallet. */
export const walletJobCount = (address) =>
  address ? loadJobs().filter((j) => j.clientAddress?.toLowerCase() === address.toLowerCase()).length : 0;
