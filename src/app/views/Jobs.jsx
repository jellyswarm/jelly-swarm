import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAccount } from "wagmi";
import { ACTIVE, ERRORS, JOB_ID, fetchHistory, historyAuth, mergeJobs, short, useJobs } from "../lib.js";
import { isSignedIn, signIn, sync, useSession } from "../session.js";
import { useToast } from "../Toasts.jsx";
import { useEnsureWallet } from "../WalletGate.jsx";
import { BusyButton, EmptyState, JobRows } from "./parts.jsx";

const FILTERS = [
  ["all", "All"],
  ["active", "Active"],
  ["done", "Done"],
];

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
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [serverHits, setServerHits] = useState(null); // job IDs the API matched for the current search

  const q = query.trim().toLowerCase();
  const jobs = all.filter(
    (j) =>
      (filter === "all" || (filter === "active" ? ACTIVE.has(j.status) : !ACTIVE.has(j.status))) &&
      (matches(j, q) || serverHits?.has(j.jobId.toLowerCase())),
  );

  // Search the whole history too, so older jobs and answer text are found.
  const signedIn = isSignedIn(address);
  const synced = signedIn && session.address?.toLowerCase() === address?.toLowerCase() && session.status === "synced" ? address : null;
  useEffect(() => {
    setServerHits(null);
    const auth = synced && historyAuth(synced);
    if (!auth || q.length < 2) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchHistory(synced, auth, { q });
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
  }, [q, synced]);

  async function loadHistory() {
    setBusy(true);
    try {
      const wallet = await ensureWallet();
      const count = isSignedIn(wallet) ? await sync(wallet) : await signIn(wallet);
      toast(count ? `Loaded ${count} jobs from your wallet.` : "Your wallet has no jobs yet.", "success");
    } catch (e) {
      toast(e.message || "Couldn't load your history.", "error");
    } finally {
      setBusy(false);
    }
  }

  const open = (e) => {
    e.preventDefault();
    const raw = lookup.trim();
    const id = raw.startsWith("0x") ? raw : `0x${raw}`;
    if (!JOB_ID.test(id)) return toast(ERRORS.invalid_job_id, "warn");
    navigate(`/app/job/${id}`);
  };

  const loading = busy || session.status === "syncing";
  return (
    <>
      <section className={`history-card${synced ? " synced" : ""}`} aria-live="polite">
        <img src="/media/jelly-sky.png" alt="" />
        <div>
          {synced ? (
            <>
              <strong>Your task history is synced</strong>
              <p>
                <span translate="no">{short(synced, 6, 4)}</span> · {`${session.count} jobs from your wallet`}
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
