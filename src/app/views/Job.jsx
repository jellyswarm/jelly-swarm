import React, { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { getAccount, getBalance, readContract, signTypedData, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { erc20Abi, keccak256, toBytes } from "viem";
import { ApiError, ERRORS, JOB_ID, LIVE, STATUS, api, clip, formatUsdc, saveJob, short, sleep, storedJob, useJobs } from "../lib.js";
import { EXPLORER, USDC, config, elysium } from "../wallet.js";
import { t as tr } from "../../i18n.js";
import { useToast } from "../Toasts.jsx";
import { useEnsureWallet } from "../WalletGate.jsx";
import { BusyButton, EmptyState, StatePill } from "./parts.jsx";

const POLL_MS = 2500;
const FOLLOW_UP_TYPES = {
  FollowUpQuestion: [
    { name: "jobId", type: "bytes32" },
    { name: "client", type: "address" },
    { name: "questionHash", type: "bytes32" },
    { name: "nonce", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
};
const STAGES = ["Quote", "Payment", "Agents", "Answer", "Settled"];
// d = done, n = now, b = failed, "" = not reached.
const RAIL = {
  payment_pending: "dn___",
  queued: "ddn__",
  running: "ddn__",
  payout_pending: "ddddn",
  settled: "ddddd",
  failed: "ddb__",
  settlement_pending: "ddb_n",
  payout_failed: "dddb_",
};
const RAIL_STATE = { d: "done", n: "now", b: "bad", _: "" };

function Timeline({ status }) {
  const rail = RAIL[status] || "d____";
  return (
    <ol className="timeline" aria-label="Job progress">
      {STAGES.map((name, i) => (
        <li key={name} data-s={RAIL_STATE[rail[i]]}>
          {name}
        </li>
      ))}
    </ol>
  );
}

function TxLink({ hash }) {
  if (!hash) return "—";
  return (
    <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener">
      {short(hash, 10, 8)}
    </a>
  );
}

const splitRow = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
const isDivider = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

/** CSV for spreadsheets: every cell quoted, quotes doubled. */
export function toCsv(head, rows) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [head, ...rows].map((r) => r.map(q).join(",")).join("\r\n");
}

function download(name, text, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Every GitHub-style table in a Markdown answer, as { head, rows }. */
export function markdownTables(text) {
  const lines = String(text || "").split(/\r?\n/);
  const tables = [];
  for (let n = 0; n < lines.length; n++) {
    if (!lines[n].includes("|") || !isDivider(lines[n + 1] || "")) continue;
    const head = splitRow(lines[n]);
    const rows = [];
    let k = n + 2;
    while (k < lines.length && lines[k].includes("|") && lines[k].trim()) rows.push(splitRow(lines[k++]));
    tables.push({ head, rows });
    n = k - 1;
  }
  return tables;
}

/** A Markdown report of the job: task, details, the answer and every agent's finding. */
export function reportMarkdown(job) {
  const r = job.result || {};
  const findings = Array.isArray(r.agentFindings) ? r.agentFindings : [];
  const confidences = Array.isArray(r.agentConfidences) ? r.agentConfidences : [];
  const items = Array.isArray(r.items) ? r.items : [];
  const created = job.createdAt ? new Date(job.createdAt).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
  const out = [
    "# JellySwarm answer",
    "",
    `**Task:** ${String(job.task || "").trim()}`,
    "",
    `- Job: ${job.id}`,
    `- Agents: ${job.agentCount}${r.successfulAgentCount != null ? ` (${r.successfulAgentCount} finished)` : ""}`,
    job.amountBaseUnits ? `- Paid: ${formatUsdc(job.amountBaseUnits)} USDC on Elysium` : null,
    created ? `- Created: ${created}` : null,
    `- Link: https://www.jellyswarm.app/app/job/${job.id}`,
    "",
    "## Answer",
    "",
    String(r.answer || "").trim() || "_No answer text was returned._",
  ].filter((line) => line !== null);
  if (findings.length) {
    out.push("", "## What each agent found");
    findings.forEach((f, i) => {
      const label = [items[i] ? `· ${items[i]}` : "", confidences[i] ? `(${confidences[i]} confidence)` : ""].filter(Boolean).join(" ");
      out.push("", `### Agent ${i + 1}${label ? ` ${label}` : ""}`, "", String(f || "No output.").trim());
    });
  }
  out.push("", "---", "", "Made with JellySwarm, a swarm of independent AI agents. AI output can be wrong; check anything important.", "");
  return out.join("\n");
}

/** Prints only the job's answer and findings (the browser's "Save as PDF"), with every finding opened. */
function printReport() {
  const closed = [...document.querySelectorAll(".print-area details:not([open])")];
  closed.forEach((d) => (d.open = true));
  const restore = () => {
    closed.forEach((d) => (d.open = false));
    document.documentElement.classList.remove("printing-report");
    removeEventListener("afterprint", restore);
  };
  document.documentElement.classList.add("printing-report");
  addEventListener("afterprint", restore);
  window.print();
}

function DataTable({ head, rows, inline }) {
  return (
    <div className="data-table" tabIndex={0} role="region" aria-label="Answer table" translate="no">
      <table>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {inline ? inline(h, `h${i}`) : h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {head.map((_, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {inline ? inline(r[j] ?? "", `${i}-${j}`) : r[j]}
                  </th>
                ) : (
                  <td key={j} data-unknown={/^unknown$/i.test(String(r[j] ?? "").trim()) || undefined}>
                    {inline ? inline(r[j] ?? "", `${i}-${j}`) : r[j]}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A small, safe markdown subset for answers: headings, lists, tables, bold and code. */
function Markdown({ text }) {
  const inline = (s, key) => {
    const parts = String(s).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((p, i) =>
      p.startsWith("**") && p.endsWith("**") ? (
        <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong>
      ) : p.startsWith("`") && p.endsWith("`") && p.length > 1 ? (
        <code key={`${key}-${i}`}>{p.slice(1, -1)}</code>
      ) : (
        <Fragment key={`${key}-${i}`}>{p}</Fragment>
      ),
    );
  };
  const blocks = [];
  let list = null;
  const flush = () => {
    if (list) blocks.push(list);
    list = null;
  };
  const all = String(text || "").split(/\r?\n/);
  let skip = -1;
  all.forEach((raw, n) => {
      if (n <= skip) return;
      const line = raw.trimEnd();
      let m;
      if (line.includes("|") && isDivider(all[n + 1] || "")) {
        // GitHub-style table: header row, divider row, then body rows.
        flush();
        const head = splitRow(line);
        const rows = [];
        let k = n + 2;
        while (k < all.length && all[k].includes("|") && all[k].trim()) rows.push(splitRow(all[k++]));
        skip = k - 1;
        blocks.push(<DataTable key={n} head={head} rows={rows} inline={inline} />);
      } else if (!line.trim()) flush();
      else if ((m = line.match(/^#{1,6}\s+(.*)$/))) {
        flush();
        blocks.push(<h3 key={n}>{inline(m[1], n)}</h3>);
      } else if ((m = line.match(/^\s*[-*•]\s+(.*)$/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        const type = /^\s*\d/.test(line) ? "ol" : "ul";
        if (!list || list.type !== type) {
          flush();
          list = { type, key: n, items: [] };
        }
        list.items.push(<li key={n}>{inline(m[1], n)}</li>);
      } else {
        flush();
        blocks.push(<p key={n}>{inline(line, n)}</p>);
      }
    });
  flush();
  if (!blocks.length) return <p>No answer text was returned.</p>;
  return blocks.map((b) => (b.items ? React.createElement(b.type, { key: `l${b.key}` }, b.items) : b));
}

export default function Job() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const ensureWallet = useEnsureWallet();
  useJobs(); // re-render when the saved quote or transaction changes
  const saved = storedJob(id) || {};
  const [job, setJob] = useState(null);
  const [agents, setAgents] = useState([]);
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const failures = useRef(0);
  const alive = useRef(true);

  const valid = JOB_ID.test(id || "");

  const refresh = useCallback(async () => {
    const res = await api(`/jobs/${id}`);
    if (!res.ok) throw new ApiError(res.status, res.data);
    if (!alive.current) return res.data;
    setJob(res.data);
    if (["queued", "running"].includes(res.data.status)) {
      const a = await api(`/jobs/${id}/agents`);
      if (a.ok && alive.current) setAgents(Array.isArray(a.data.agents) ? a.data.agents : []);
    }
    saveJob({
      jobId: id,
      status: res.data.status,
      agentCount: res.data.agentCount,
      amount: res.data.amountBaseUnits != null ? String(res.data.amountBaseUnits) : undefined,
      task: storedJob(id)?.task ? undefined : res.data.task ? String(res.data.task).slice(0, 280) : undefined,
    });
    return res.data;
  }, [id]);

  // First load.
  useEffect(() => {
    alive.current = true;
    setJob(null);
    setAgents([]);
    setError("");
    if (!valid) return;
    refresh().catch((e) => {
      if (!alive.current) return;
      setError(e.message);
      toast(e.message, "error");
    });
    return () => {
      alive.current = false;
    };
  }, [id, valid, refresh, toast]);

  // Poll while the job is live, backing off on network errors.
  useEffect(() => {
    if (!job || !LIVE.has(job.status)) return;
    let timer;
    const tick = async () => {
      try {
        await refresh();
        failures.current = 0;
      } catch (e) {
        failures.current++;
        if (failures.current === 2) toast(`${e.message} We'll keep trying.`, "warn");
        timer = setTimeout(tick, Math.min(30000, POLL_MS * 2 ** failures.current));
      }
    };
    timer = setTimeout(tick, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [job, refresh, toast]);

  const verify = useCallback(async () => {
    const quote = storedJob(id);
    const tx = quote?.txHash;
    if (!tx) return toast("No payment found for this job on this device.", "warn");
    if (!quote?.paymentClaim) return toast("This quote predates payment verification. Create a new quote before submitting payment.", "warn");
    setChecking(true);
    const progress = toast("Confirming your payment with JellySwarm…", "progress");
    try {
      const address = await ensureWallet();
      if (address.toLowerCase() !== quote.clientAddress.toLowerCase()) throw new Error(`Switch to the wallet that created this quote (${short(quote.clientAddress)}).`);
      const deadline = Math.floor(Date.now() / 1000) + quote.paymentClaim.validForSeconds;
      const signature = await signTypedData(config, {
        account: address,
        domain: quote.paymentClaim.domain,
        types: quote.paymentClaim.types,
        primaryType: quote.paymentClaim.primaryType,
        message: { jobId: id, transactionHash: tx, payer: address, deadline: BigInt(deadline) },
      });
      for (let attempt = 0; attempt < 40; attempt++) {
        const res = await api(`/jobs/${id}/payment`, { method: "POST", body: { transactionHash: tx, signature, deadline } });
        if (res.status === 202) {
          progress.update("Payment confirmed. Your swarm is on it.", "success");
          await refresh();
          return;
        }
        if (res.status === 409 && res.data?.error === "payment_not_confirmed") {
          progress.update("Waiting for two confirmations on Elysium…", "progress");
          await sleep(3000);
          continue;
        }
        if (res.status === 409 && res.data?.error === "job_not_awaiting_payment") {
          progress.dismiss();
          await refresh();
          return;
        }
        throw new ApiError(res.status, res.data);
      }
      progress.update("Your payment is taking a while to confirm. It's saved, so check again shortly. Don't pay again.", "warn");
    } catch (e) {
      progress.update(e.message || "Couldn't confirm your payment yet.", "error");
    } finally {
      setChecking(false);
    }
  }, [ensureWallet, id, refresh, toast]);

  async function pay() {
    const q = storedJob(id);
    if (!q?.payTo || !q.fundCall) return toast("This quote isn't on this device. Create a new quote.", "warn");
    const fc = q.fundCall;
    // The API is authoritative, but never send a transfer whose details disagree with the quote itself.
    if (
      String(fc.contract).toLowerCase() !== USDC.toLowerCase() ||
      String(fc.args?.[0]).toLowerCase() !== String(q.payTo).toLowerCase() ||
      String(fc.args?.[1]) !== String(q.amount)
    ) {
      return toast("The payment details don't match the quote. Please create a new quote.", "error");
    }
    setPaying(true);
    const progress = toast("Check your wallet to approve the payment…", "progress");
    try {
      const address = await ensureWallet();
      if (address.toLowerCase() !== q.clientAddress.toLowerCase()) {
        throw new Error(`Switch to the wallet that created this quote (${short(q.clientAddress)}).`);
      }
      const amount = BigInt(q.amount);
      const [usdc, hype] = await Promise.all([
        readContract(config, { chainId: elysium.id, address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [address] }).catch(() => null),
        getBalance(config, { chainId: elysium.id, address }).then((b) => b.value).catch(() => null),
      ]);
      if (usdc !== null && usdc < amount) {
        throw new Error(`You need ${formatUsdc(amount)} USDC on Elysium. Your wallet has ${formatUsdc(usdc)} USDC.`);
      }
      if (hype === 0n) throw new Error("Your wallet needs a little HYPE on Elysium to pay for gas.");

      let hash;
      try {
        hash = await writeContract(config, {
          chainId: elysium.id,
          account: getAccount(config).address,
          address: USDC,
          abi: erc20Abi,
          functionName: "transfer",
          args: [fc.args[0], amount],
        });
      } catch (e) {
        if (e?.name === "UserRejectedRequestError" || /reject|denied/i.test(e?.shortMessage || e?.message || "")) {
          throw new Error("You declined the payment. Nothing was sent.");
        }
        throw new Error(e?.shortMessage || "Your wallet could not send the payment.");
      }
      saveJob({ jobId: id, txHash: hash });
      progress.update("Payment sent. Waiting for it to confirm on Elysium…", "progress");

      let status = null;
      try {
        status = (await waitForTransactionReceipt(config, { chainId: elysium.id, hash, timeout: 180_000 })).status;
      } catch {
        status = null;
      }
      if (status === null) {
        progress.update("Your payment is still pending. We saved it, so check this job again in a minute. Don't pay again.", "warn");
        return;
      }
      if (status !== "success") {
        saveJob({ jobId: id, txHash: "" });
        progress.update("The payment transaction failed on chain, so no USDC moved. You can try again.", "error");
        return;
      }
      progress.dismiss();
      await verify();
    } catch (e) {
      progress.update(e.message || "The payment didn't go through.", "error");
    } finally {
      setPaying(false);
    }
  }

  const copy = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg, "success");
    } catch {
      toast("Couldn't copy. Select the text and copy it instead.", "warn");
    }
  };

  if (!valid) {
    return (
      <div className="panel job">
        <EmptyState title="That isn't a job ID" body={ERRORS.invalid_job_id} cta={false} />
      </div>
    );
  }

  let body;
  if (!job) {
    body = error ? (
      <EmptyState title="We couldn't load this job" body={error} cta={false} />
    ) : (
      <div className="running-jelly">
        <img src="/media/jelly-sky.png" alt="" />
        <p>Loading your job…</p>
      </div>
    );
  } else {
    const n = Number(job.agentCount || saved.agentCount || 0);
    const amount = job.amountBaseUnits || saved.amount;
    const responseLanguage = job.responseLanguage || saved.responseLanguage || "en";
    const st = STATUS[job.status] || { label: job.status };
    // Same task, swarm size, format and language; the form opens pre-filled so anything can be changed first.
    const rerun = () =>
      navigate("/app/new", {
        state: {
          rerunOf: id,
          prefill: job.task || saved.task || "",
          agentCount: n || undefined,
          paymentMode: saved.paymentMode,
          responseLanguage,
          ...(job.outputFormat?.type === "table"
            ? { table: { items: job.outputFormat.items || [], columns: job.outputFormat.columns || [] } }
            : Array.isArray(job.items) && job.items.length
              ? { workItems: job.items }
              : {}),
        },
      });
    body = (
      <>
        <div className="job-top">
          <div>
            <span className="eyebrow">
              {n ? `${n} of 247 agents` : "Job"}
              {amount ? ` · ${formatUsdc(amount)} USDC` : ""}
            </span>
            <h2>{st.label}</h2>
            <span className="job-id" translate="no">
              {short(id, 10, 8)}
              <button className="copy-btn" type="button" onClick={() => copy(id, "Job ID copied.")}>
                Copy ID
              </button>
            </span>
          </div>
          <StatePill status={job.status} raw />
        </div>
        <Timeline status={job.status} />
        <p className="fine">{tr("Response language")}: {responseLanguage === "zh-CN" ? tr("Mandarin Chinese") : tr("English")}</p>
        {(saved.task || job.task) && (
          <p className="muted" style={{ marginBottom: 18 }} translate="no">
            “{clip(saved.task || job.task, 220)}”
          </p>
        )}
        {Array.isArray(job.items) && job.items.length > 0 && (
          <p className="fine"><span>One agent per item</span> · {job.items.length} <span>assignments</span></p>
        )}
        {job.status === "payment_pending" && (
          <PaymentBox job={job} saved={saved} paying={paying} checking={checking} onPay={pay} onVerify={verify} />
        )}
        {(job.status === "queued" || job.status === "running") && <RunningBox job={job} n={n} agents={agents} />}
        {(job.status === "payout_pending" || job.status === "settled") && <><ResultBox job={job} onCopy={copy} onRerun={rerun} /><FollowUpBox job={job} jobId={id} /></>}
        {(job.status === "failed" || job.status === "settlement_pending" || job.status === "payout_failed") && <FailedBox job={job} id={id} onRerun={rerun} />}
        {["queued", "running", "completed", "payout_pending", "settlement_pending", "payout_failed", "settled", "failed"].includes(job.status) && <RunReplay jobId={id} live={["queued", "running"].includes(job.status)} />}
      </>
    );
  }

  return (
    <>
      <Link className="back-link" to="/app/jobs">
        <span aria-hidden="true">←</span> My jobs
      </Link>
      <div className="panel job" aria-live="polite">
        {body}
      </div>
    </>
  );
}

function PaymentBox({ job, saved, paying, checking, onPay, onVerify }) {
  const amount = saved.amount || job.amountBaseUnits;
  if (!saved.payTo || !saved.fundCall) {
    return (
      <div className="pay-box">
        <div className="pay-amount">
          {amount ? formatUsdc(amount) : "—"} <small>USDC</small>
        </div>
        <div className="notice info">This job is waiting for payment. Pay from the browser that created the quote, or create a new quote here.</div>
        {saved.txHash && (
          <div className="actions">
            <BusyButton className="button" type="button" busy={checking} busyLabel="Checking…" onClick={onVerify}>
              Check my payment
            </BusyButton>
          </div>
        )}
      </div>
    );
  }
  const paid = Boolean(saved.txHash);
  return (
    <div className="pay-box">
      <span className="eyebrow">Your quote</span>
      <div className="pay-amount">
        {formatUsdc(saved.amount)} <small>USDC</small>
      </div>
      <dl className="kv">
        <div>
          <dt>Pay to (escrow)</dt>
          <dd>{saved.payTo}</dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>Elysium · chain 99901</dd>
        </div>
        <div>
          <dt>Token</dt>
          <dd>USDC</dd>
        </div>
        <div>
          <dt>Gas</dt>
          <dd>HYPE, paid by you</dd>
        </div>
        <div>
          <dt>From wallet</dt>
          <dd>{short(saved.clientAddress, 8, 6)}</dd>
        </div>
        {paid && (
          <div>
            <dt>Your transaction</dt>
            <dd>
              <TxLink hash={saved.txHash} />
            </dd>
          </div>
        )}
      </dl>
      {paid ? (
        <>
          <div className="notice info">Payment sent. We're waiting for two confirmations on Elysium, then the swarm starts. Don't pay again.</div>
          <div className="actions">
            <BusyButton className="button primary" type="button" busy={checking} busyLabel="Checking…" onClick={onVerify}>
              Check payment now
            </BusyButton>
          </div>
        </>
      ) : (
        <>
          <div className="actions">
            <BusyButton className="button primary wide" type="button" busy={paying} busyLabel="Check your wallet…" onClick={onPay}>
              Pay {formatUsdc(saved.amount)} USDC <span aria-hidden="true">→</span>
            </BusyButton>
          </div>
          <p className="fine">Your wallet will ask you to approve one USDC transfer to the escrow address above.</p>
        </>
      )}
    </div>
  );
}

function RunningBox({ job, n, agents }) {
  const byNumber = new Map(agents.map((a) => [Number(a.agentNumber), a]));
  const done = agents.filter((a) => a.status === "completed").length;
  const failed = agents.filter((a) => a.status === "failed").length;
  const allDone = n > 0 && done + failed >= n;
  return (
    <>
      <div className="running-jelly">
        <img src="/media/jelly-mint.png" alt="" />
        <p>
          {job.status === "queued"
            ? "Payment confirmed. Your swarm is getting ready…"
            : allDone
              ? "Every agent is done. Writing your answer now…"
              : "Your agents are working. You can leave this page and come back."}
        </p>
      </div>
      <div className="agents-box">
        <div className="agents-head">
          <span>
            <strong>{done}</strong>of {n} agents done{failed ? ` · ${failed} failed` : ""}
          </span>
          <span>Live</span>
        </div>
        <div className="agent-tiles">
          {Array.from({ length: n }, (_, k) => {
            const agent = byNumber.get(k + 1);
            const s = agent?.status || "pending";
            const assignment = agent?.assignedItem ? ` · ${agent.assignedItem}` : "";
            return <i className="tile" key={k} data-s={s} title={`Agent ${k + 1}: ${s}${assignment}`} />;
          })}
        </div>
        {agents.some((agent) => agent.assignedItem) && (
          <div className="running-assignments" aria-label="Agent item assignments">
            {agents.filter((agent) => agent.assignedItem).map((agent) => (
              <p key={agent.agentNumber}>
                <b>Agent {agent.agentNumber}:</b> <span translate="no">{agent.assignedItem}</span>
                {agent.confidence && <ConfidenceBadge confidence={agent.confidence} />}
              </p>
            ))}
          </div>
        )}
      </div>
      <dl className="kv" style={{ marginTop: 18 }}>
        <div>
          <dt>Payment</dt>
          <dd>
            <TxLink hash={job.paymentTransactionHash} />
          </dd>
        </div>
      </dl>
    </>
  );
}

function ResultBox({ job, onCopy, onRerun }) {
  const r = job.result || {};
  const findings = Array.isArray(r.agentFindings) ? r.agentFindings : [];
  const confidences = Array.isArray(r.agentConfidences) ? r.agentConfidences : [];
  const assignedItems = Array.isArray(r.items) ? r.items : [];
  const t = r.table && Array.isArray(r.table.columns) && Array.isArray(r.table.rows) ? r.table : null;
  const head = t ? [tr("Item"), ...t.columns] : [];
  const rows = t ? t.rows.map((row) => [row.item, ...(row.cells || [])]) : [];
  const unknown = rows.reduce((sum, row) => sum + row.slice(1).filter((c) => /^unknown$/i.test(String(c).trim())).length, 0);
  const answerTables = t ? [] : markdownTables(r.answer);
  const fileBase = `jellyswarm-${job.id.slice(2, 10)}`;
  const downloadTables = () =>
    download(`${fileBase}-tables.csv`, answerTables.map((x) => toCsv(x.head, x.rows)).join("\r\n\r\n"));
  return (
    <div className="print-area">
      <header className="print-head" aria-hidden="true">
        <img src="/media/brand-pfp.png" alt="" />
        <div>
          <strong>JellySwarm</strong>
          <span translate="no">
            {job.agentCount} agents · {job.id}
          </span>
        </div>
      </header>
      <p className="print-task" translate="no">
        {job.task}
      </p>
      {job.status !== "settled" && (
        <div className="notice info" style={{ marginBottom: 14 }}>
          Your answer is ready. The payment is still moving from escrow to the treasury, so this job isn't fully settled yet.
        </div>
      )}
      {t ? (
        <div className="answer table-answer" translate="no">
          <div className="table-meta" translate="yes">
            <span className="tag">Table</span>
            <span>
              {rows.length} rows × {t.columns.length} columns
              {unknown ? ` · ${unknown} cell${unknown === 1 ? "" : "s"} unknown` : ""}
            </span>
          </div>
          <DataTable head={head} rows={rows} />
          {t.notes && <p className="table-notes">{t.notes}</p>}
        </div>
      ) : (
        <div className="answer" translate="no">
          <Markdown text={r.answer} />
        </div>
      )}
      <div className="actions" style={{ marginTop: 12 }}>
        {t && (
          <>
            <button className="button small primary" type="button" onClick={() => download(`jellyswarm-${job.id.slice(2, 10)}.csv`, toCsv(head, rows))}>
              Download CSV
            </button>
            <button className="button small" type="button" onClick={() => onCopy(toCsv(head, rows).replace(/\r\n/g, "\n"), "Table copied as CSV.")}>
              Copy as CSV
            </button>
          </>
        )}
        <button className="button small" type="button" onClick={() => onCopy(r.answer || "", t ? "Table copied as Markdown." : "Answer copied.")}>
          {t ? "Copy as Markdown" : "Copy answer"}
        </button>
        <button className="button small rerun-btn" type="button" id="rerun-job" onClick={onRerun}>
          <span aria-hidden="true">↻</span> Run again
        </button>
      </div>
      <div className="export-row" role="group" aria-label="Export">
        <span>Export</span>
        <button className="button small" type="button" onClick={() => download(`${fileBase}.md`, reportMarkdown(job), "text/markdown;charset=utf-8")}>
          Report (.md)
        </button>
        <button className="button small" type="button" onClick={printReport}>
          Save as PDF
        </button>
        {answerTables.length > 0 && (
          <button className="button small" type="button" onClick={downloadTables}>
            {answerTables.length === 1 ? "Table (.csv)" : `${answerTables.length} tables (.csv)`}
          </button>
        )}
      </div>
      {findings.length > 0 && (
        <div className="findings">
          <h3>What each agent found</h3>
          <p className="field-note">Confidence is model-estimated; review low-confidence findings.</p>
          {findings.map((f, i) => (
            <details key={i}>
              <summary>
                Agent {i + 1}
                {assignedItems[i] && <span className="finding-assignment" title={assignedItems[i]} translate="no">· {assignedItems[i]}</span>}
                {confidences[i] && <ConfidenceBadge confidence={confidences[i]} />}
                <span>{String(f || "").length.toLocaleString()} chars</span>
              </summary>
              <p translate="no">{f || tr("No output.")}</p>
            </details>
          ))}
        </div>
      )}
      <dl className="kv" style={{ marginTop: 18 }}>
        <div>
          <dt>Payment</dt>
          <dd>
            <TxLink hash={job.paymentTransactionHash} />
          </dd>
        </div>
        {job.treasuryPayoutTransactionHash && (
          <div>
            <dt>Payout</dt>
            <dd>
              <TxLink hash={job.treasuryPayoutTransactionHash} />
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function ConfidenceBadge({ confidence }) {
  if (!["high", "medium", "low"].includes(confidence)) return null;
  const label = {
    high: tr("High confidence"),
    medium: tr("Medium confidence"),
    low: tr("Low confidence · review"),
  }[confidence];
  return <span className={`confidence-badge confidence-${confidence}`} aria-label={label}>{label}</span>;
}

function RunReplay({ jobId, live }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let timer;
    setLoading(true);
    setEvents([]);
    setUnavailable(false);
    const load = async () => {
      try {
        const res = await api(`/jobs/${jobId}/timeline`);
        if (!active) return;
        if (res.ok) {
          setEvents(Array.isArray(res.data.events) ? res.data.events : []);
          setUnavailable(!res.data.available);
        } else setUnavailable(true);
      } catch {
        if (active) setUnavailable(true);
      } finally {
        if (active) setLoading(false);
        if (active && live) timer = setTimeout(load, POLL_MS);
      }
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [jobId, live]);

  const eventLabel = (event) => {
    const label = {
      queued: tr("Queued"),
      started: tr("Started"),
      retrying: tr("Retrying"),
      completed: tr("Completed"),
      failed: tr("Failed"),
    }[event.type] || event.type;
    return event.attempt > 0 ? `${label} · ${tr(`Attempt ${event.attempt}`)}` : label;
  };

  return (
    <details className="run-replay">
      <summary>{tr("Run timeline")} <span>{events.length ? tr(`${events.length} events`) : ""}</span></summary>
      {loading ? <p className="fine">{tr("Loading agent activity…")}</p> : unavailable && events.length === 0 ? (
        <p className="fine">{tr("Detailed replay is available for runs started after this feature was released.")}</p>
      ) : events.length === 0 ? (
        <p className="fine">{tr("No agent activity has been recorded yet.")}</p>
      ) : (
        <ol className="run-replay-events">
          {events.map((event) => (
            <li key={event.id} data-event={event.type}>
              <span className="run-replay-agent">{tr("Agent")} {event.agentNumber}</span>
              <span className="run-replay-action">{eventLabel(event)}{event.detail && <small translate="no"> · {event.detail}</small>}</span>
              <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

function FollowUpBox({ job, jobId }) {
  const toast = useToast();
  const ensureWallet = useEnsureWallet();
  const [question, setQuestion] = useState("");
  const [followups, setFollowups] = useState([]);
  const [remaining, setRemaining] = useState(10);
  const [busy, setBusy] = useState(false);
  const clientAddress = job.clientAddress;

  useEffect(() => {
    let alive = true;
    api(`/jobs/${jobId}/followups`).then((res) => {
      if (!alive || !res.ok) return;
      setFollowups(Array.isArray(res.data.followups) ? res.data.followups : []);
      setRemaining(Number.isInteger(res.data.remaining) ? res.data.remaining : 10);
    }).catch(() => {});
    return () => { alive = false; };
  }, [jobId]);

  async function submit(event) {
    event.preventDefault();
    const ask = question.replace(/\s+/g, " ").trim();
    if (!ask || ask.length > 2_000) return toast("Enter a follow-up question under 2,000 characters.", "warn");
    if (remaining <= 0) return toast("This job has used its 10 follow-up questions.", "warn");
    if (!clientAddress) return toast("The original job wallet could not be identified.", "error");

    setBusy(true);
    const progress = toast("Sign a gas-free request with the wallet that paid for this job…", "progress");
    try {
      const wallet = await ensureWallet();
      if (wallet.toLowerCase() !== clientAddress.toLowerCase()) throw new Error(tr(`Switch to the wallet that paid for this job (${short(clientAddress)}).`));
      const nonce = `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const deadline = Math.floor(Date.now() / 1000) + 300;
      progress.update("Sign your follow-up request…", "progress");
      const signature = await signTypedData(config, {
        account: wallet,
        domain: { name: "JellySwarmFollowUp", version: "1", chainId: elysium.id },
        types: FOLLOW_UP_TYPES,
        primaryType: "FollowUpQuestion",
        message: {
          jobId,
          client: wallet,
          questionHash: keccak256(toBytes(ask)),
          nonce,
          deadline: BigInt(deadline),
        },
      });
      progress.update("Asking about the saved swarm findings…", "progress");
      const res = await api(`/jobs/${jobId}/followups`, {
        method: "POST",
        body: { client: wallet, question: ask, nonce, deadline, signature },
      });
      if (!res.ok) {
        const messages = {
          follow_up_limit_reached: "This job has used its 10 follow-up questions.",
          follow_up_generation_failed: "Couldn't generate a follow-up answer. Try again with a new question.",
          follow_up_wallet_mismatch: "Connect the wallet that paid for this job.",
        };
        throw new Error(messages[res.data?.error] || "Couldn't submit your follow-up question.");
      }
      setFollowups((current) => [...current, res.data.followup]);
      setRemaining(Number.isInteger(res.data.remaining) ? res.data.remaining : Math.max(0, remaining - 1));
      setQuestion("");
      progress.update("Follow-up answer ready.", "success");
    } catch (error) {
      progress.update(error.message || "Couldn't submit your follow-up question.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="followup-box" aria-labelledby="followup-title">
      <div className="followup-heading">
        <div>
          <h3 id="followup-title">Ask about this swarm</h3>
          <p>Follow-ups use the saved answer and findings. No agents are rerun; no new job payment is needed. Up to 10 per job.</p>
        </div>
        <span>{remaining} {tr("left")}</span>
      </div>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor="job-follow-up">Your question</label>
        <textarea id="job-follow-up" rows={3} maxLength={2_000} value={question} disabled={busy || remaining <= 0} onChange={(event) => setQuestion(event.target.value)} placeholder="Can you explain the low-confidence finding?" />
        <div className="field-hint"><span>Answers use this job's original response language.</span><span>{question.length.toLocaleString()} / 2,000</span></div>
        <BusyButton className="button primary" type="submit" busy={busy} busyLabel="Answering…" disabled={!question.trim() || remaining <= 0}>
          Ask follow-up <span aria-hidden="true">→</span>
        </BusyButton>
      </form>
      {followups.length > 0 && (
        <div className="followup-thread">
          {followups.map((turn) => (
            <article key={turn.id}>
              <h4>{turn.question}</h4>
              <div className="answer" translate="no"><Markdown text={turn.answer} /></div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function FailedBox({ job, id, onRerun }) {
  const share = Number(job.settlementShareBps || 0);
  const refunding = job.status === "settlement_pending";
  const payoutFailed = job.status === "payout_failed";
  return (
    <div className="pay-box">
      <div className="notice">
        {payoutFailed
          ? "The payout needs operator review. The JellySwarm team has been notified; your payment is not settled yet."
          : refunding
          ? `Your refund${share ? ` of ${share / 100}%` : ""} has been approved and is being sent to your wallet.`
          : "The agents couldn't finish this job. The JellySwarm team reviews every failed job and returns 50%, 70% or 100% of your payment to your wallet."}
      </div>
      <dl className="kv">
        {job.errorCode && (
          <div>
            <dt>Reason</dt>
            <dd>{job.errorCode}</dd>
          </div>
        )}
        <div>
          <dt>Payment</dt>
          <dd>
            <TxLink hash={job.paymentTransactionHash} />
          </dd>
        </div>
        {job.clientPayoutTransactionHash && (
          <div>
            <dt>Refund</dt>
            <dd>
              <TxLink hash={job.clientPayoutTransactionHash} />
            </dd>
          </div>
        )}
      </dl>
      <div className="actions">
        <button className="button small rerun-btn" type="button" id="rerun-job" onClick={onRerun}>
          <span aria-hidden="true">↻</span> Try again with a new job
        </button>
      </div>
      <p className="fine left">Keep this job ID if you contact the team: {id}</p>
    </div>
  );
}
