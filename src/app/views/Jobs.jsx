import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAccount } from "wagmi";
import { signTypedData } from "wagmi/actions";
import {
  ACTIVE,
  ERRORS,
  HISTORY_PURPOSE,
  HISTORY_TYPES,
  JOB_ID,
  fetchHistory,
  historyAuth,
  historyDomain,
  mergeJobs,
  saveHistoryAuth,
  short,
  useJobs,
} from "../lib.js";
import { config, elysium } from "../wallet.js";
import { useToast } from "../Toasts.jsx";
import { useEnsureWallet } from "../WalletGate.jsx";
import { BusyButton, EmptyState, JobRows } from "./parts.jsx";

const FILTERS = [
  ["all", "All"],
  ["active", "Active"],
  ["done", "Done"],
];
const MAX_PAGES = 4; // 200 jobs, the most this browser keeps
const SIGN_LIFETIME = 7 * 24 * 60 * 60 - 300;

const matches = (job, q) =>
  !q || [job.task, job.answerPreview, job.jobId].some((v) => String(v || "").toLowerCase().includes(q));

export default function Jobs() {
  const all = useJobs();
  const navigate = useNavigate();
  const toast = useToast();
  const ensureWallet = useEnsureWallet();
  const { address } = useAccount();
  const [filter, setFilter] = useState("all");
  const [lookup, setLookup] = useState("");
  const [query, setQuery] = useState("");
  const [sync, setSync] = useState({ state: "idle", address: null, count: 0 });
  const [serverHits, setServerHits] = useState(null); // job IDs the API matched for the current search
  const loadId = useRef(0);

  const q = query.trim().toLowerCase();
  const jobs = all.filter(
    (j) =>
      (filter === "all" || (filter === "active" ? ACTIVE.has(j.status) : !ACTIVE.has(j.status))) &&
      (matches(j, q) || serverHits?.has(j.jobId.toLowerCase())),
  );

  /** Loads every page of the wallet's history into this browser's list. */
  const pull = useCallback(async (wallet, auth, quiet) => {
    const id = ++loadId.current;
    setSync({ state: "loading", address: wallet, count: 0 });
    try {
      let before = null;
      let count = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await fetchHistory(wallet, auth, { before });
        if (id !== loadId.current) return;
        mergeJobs(res.jobs);
        count += res.jobs.length;
        if (!res.nextCursor) break;
        before = res.nextCursor;
      }
      setSync({ state: "done", address: wallet, count });
      if (!quiet) toast(count ? `Loaded ${count} jobs from your wallet.` : "Your wallet has no jobs yet.", "success");
    } catch (e) {
      if (id !== loadId.current) return;
      if (e.code === "invalid_history_signature" || e.code === "history_signature_expired") saveHistoryAuth(wallet, null);
      setSync({ state: "error", address: wallet, count: 0 });
      if (!quiet) toast(e.message, "error");
    }
  }, [toast]);

  // A wallet that already signed in on this browser syncs on its own.
  useEffect(() => {
    const auth = historyAuth(address);
    if (address && auth) pull(address, auth, true);
    else setSync({ state: "idle", address: null, count: 0 });
  }, [address, pull]);

  // Search the whole history too, so older jobs and answer text are found.
  const synced = sync.state === "done" && sync.address;
  useEffect(() => {
    setServerHits(null);
    const auth = synced && historyAuth(sync.address);
    if (!auth || q.length < 2) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchHistory(sync.address, auth, { q });
        if (stale) return;
        mergeJobs(res.jobs);
        setServerHits(new Set(res.jobs.map((j) => j.jobId.toLowerCase())));
      } catch {
        /* the local filter still works */
      }
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q, synced, sync.address]);

  async function loadHistory() {
    try {
      const wallet = await ensureWallet();
      let auth = historyAuth(wallet);
      if (!auth) {
        const deadline = Math.floor(Date.now() / 1000) + SIGN_LIFETIME;
        let signature;
        try {
          signature = await signTypedData(config, {
            account: wallet,
            domain: historyDomain(elysium.id),
            types: HISTORY_TYPES,
            primaryType: "HistoryAccess",
            message: { wallet, purpose: HISTORY_PURPOSE, deadline: BigInt(deadline) },
          });
        } catch (e) {
          if (e?.name === "UserRejectedRequestError" || /reject|denied/i.test(e?.shortMessage || e?.message || "")) {
            throw new Error("You declined the signature. Nothing was shared.");
          }
          throw new Error("Your wallet couldn't sign. Please try again.");
        }
        auth = { deadline, signature };
        saveHistoryAuth(wallet, auth);
      }
      await pull(wallet, auth, false);
    } catch (e) {
      toast(e.message || "Couldn't load your history.", "error");
    }
  }

  const open = (e) => {
    e.preventDefault();
    const raw = lookup.trim();
    const id = raw.startsWith("0x") ? raw : `0x${raw}`;
    if (!JOB_ID.test(id)) return toast(ERRORS.invalid_job_id, "warn");
    navigate(`/app/job/${id}`);
  };

  const loading = sync.state === "loading";
  return (
    <>
      <section className={`history-card${synced ? " synced" : ""}`} aria-live="polite">
        <img src="/media/jelly-sky.png" alt="" />
        <div>
          {synced ? (
            <>
              <strong>Your task history is synced</strong>
              <p>
                <span translate="no">{short(sync.address, 6, 4)}</span> · {`${sync.count} jobs from your wallet`}
              </p>
            </>
          ) : (
            <>
              <strong>Your full task history, on any device</strong>
              <p>
                Sign once with your wallet to load every job it has paid for. It's a free signature, not a transaction,
                and it only lets this app read your jobs for 7 days.
              </p>
            </>
          )}
        </div>
        <BusyButton
          className={`button small${synced ? "" : " primary"}`}
          type="button"
          id="history-sync"
          busy={loading}
          busyLabel="Loading your history…"
          onClick={loadHistory}
        >
          {synced ? "Refresh" : "Load my history"}
        </BusyButton>
      </section>

      <div className="jobs-toolbar">
        <div className="segmented tabs" role="tablist" aria-label="Filter jobs">
          {FILTERS.map(([value, label]) => (
            <button type="button" role="tab" key={value} aria-selected={filter === value} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <form className="lookup" onSubmit={open}>
          <label className="sr-only" htmlFor="lookup-id">
            Job ID
          </label>
          <input
            id="lookup-id"
            placeholder="Open a job by ID (0x…)"
            autoComplete="off"
            spellCheck="false"
            value={lookup}
            onChange={(e) => setLookup(e.target.value)}
          />
          <button className="button" type="submit">
            Open
          </button>
        </form>
      </div>

      <div className="search-row">
        <label className="sr-only" htmlFor="job-search">
          Search your jobs
        </label>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </svg>
        <input
          id="job-search"
          type="search"
          placeholder="Search tasks and answers"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="job-rows">
        {jobs.length ? (
          <JobRows jobs={jobs} />
        ) : q && all.length ? (
          <EmptyState
            title="No jobs match your search"
            body={synced ? "Try other words." : "Try other words, or load your history to search every job your wallet has run."}
            cta={false}
          />
        ) : all.length ? (
          <EmptyState title={filter === "active" ? "Nothing running" : "Nothing finished yet"} body="Try another filter, or start a new job." />
        ) : (
          <EmptyState title="No jobs yet" body="Your quotes and jobs from this browser will show up here." />
        )}
      </div>
      <p className="fine left">
        {synced
          ? "Jobs from your wallet and this browser, newest first."
          : "Jobs are remembered in this browser. Load your history to see every job your wallet has paid for."}
      </p>
    </>
  );
}
