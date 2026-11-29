import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, MAX_AGENTS, PRICE_PER_AGENT, api, formatUsdc, saveJob, short } from "../lib.js";
import { getCaps, todaysSpendBaseUnits, usdcToBaseUnits } from "../spendingCaps.js";
import { useToast } from "../Toasts.jsx";
import { useEnsureWallet } from "../WalletGate.jsx";
import { BusyButton } from "./parts.jsx";
import { t } from "../../i18n.js";
import { TASK_TEMPLATES } from "../taskTemplates.js";

const DRAFT_KEY = "jelly-task";
const PRESETS = [5, 12, 50, 120, 247];
const clamp = (n) => Math.min(MAX_AGENTS, Math.max(1, Math.round(n) || 1));
const MAX_ITEMS = 40;
const MAX_COLUMNS = 8;
const MAX_WORK_ITEMS = 247;
const lines = (s) => s.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
const cols = (s) => s.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
const dupes = (list) => new Set(list.map((v) => v.toLowerCase())).size !== list.length;

/** Returns a problem with the table setup, or "" when it's fine. */
function tableProblem(items, columns) {
  if (!items.length) return "Add at least one row, one per line.";
  if (items.length > MAX_ITEMS) return `Use up to ${MAX_ITEMS} rows.`;
  if (items.some((v) => v.length > 200)) return "Keep each row under 200 characters.";
  if (dupes(items)) return "Each row needs to be different.";
  if (!columns.length) return "Add at least one column.";
  if (columns.length > MAX_COLUMNS) return `Use up to ${MAX_COLUMNS} columns.`;
  if (columns.some((v) => v.length > 60)) return "Keep each column name under 60 characters.";
  if (dupes(columns)) return "Each column needs a different name.";
  return "";
}

function workItemsProblem(items) {
  if (!items.length) return "Add at least one item, one per line.";
  if (items.length > MAX_WORK_ITEMS) return `Use up to ${MAX_WORK_ITEMS} items.`;
  if (items.some((item) => item.length > 2_000)) return "Keep each item under 2,000 characters.";
  if (items.reduce((total, item) => total + item.length, 0) > 12_000) return "Keep the full item list under 12,000 characters.";
  return "";
}

export default function NewJob() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const toast = useToast();
  const ensureWallet = useEnsureWallet();
  const taskRef = useRef(null);
  const [task, setTask] = useState(() => {
    if (state?.prefill) return state.prefill;
    try {
      return sessionStorage.getItem(DRAFT_KEY) || "";
    } catch {
      return "";
    }
  });
  const [countText, setCountText] = useState(() => String(clamp(Number(state?.agentCount) || 12)));
  const [mode, setMode] = useState(state?.paymentMode === "direct" ? "direct" : "x402");
  const [responseLanguage, setResponseLanguage] = useState(state?.responseLanguage || "en");
  const [format, setFormat] = useState(state?.table ? "table" : state?.workItems ? "items" : "answer");
  const [itemsText, setItemsText] = useState(() => (state?.table?.items || []).join("\n"));
  const [columnsText, setColumnsText] = useState(() => (state?.table?.columns || []).join(", "));
  const [workItemsText, setWorkItemsText] = useState(() => (state?.workItems || []).join("\n"));
  const items = lines(itemsText);
  const columns = cols(columnsText);
  const isTable = format === "table";
  const isItems = format === "items";
  const workItems = lines(workItemsText);
  const workItemsError = workItemsProblem(workItems);
  const [busy, setBusy] = useState(false);
  const [capAck, setCapAck] = useState(false);
  const agents = isItems ? workItems.length : clamp(Number(countText));
  const estimatedTotal = PRICE_PER_AGENT * BigInt(agents);
  const caps = getCaps();
  const overPerJob = caps.perJobCapUsdc != null && estimatedTotal > usdcToBaseUnits(caps.perJobCapUsdc);
  const overDaily = caps.dailyBudgetUsdc != null && todaysSpendBaseUnits() + estimatedTotal > usdcToBaseUnits(caps.dailyBudgetUsdc);
  const overCap = overPerJob || overDaily;

  useEffect(() => {
    setCapAck(false);
  }, [agents]);

  useEffect(() => {
    const el = taskRef.current;
    el?.focus({ preventScroll: true });
    if (state?.prefill) el?.setSelectionRange(el.value.length, el.value.length);
  }, [state]);

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, task);
    } catch {}
  }, [task]);

  const len = task.trim().length;
  const bad = task.length > 0 && (len < 3 || task.length > 12000);
  const setAgents = (n) => setCountText(String(clamp(n)));

  function applyTemplate(template) {
    setTask(template.task);
    setFormat(template.format);
    setAgents(template.agents || (template.format === "items" ? template.workItems.length : 5));
    if (template.workItems) setWorkItemsText(template.workItems.join("\n"));
    if (template.tableItems) setItemsText(template.tableItems.join("\n"));
    if (template.columns) setColumnsText(template.columns.join(", "));
  }

  async function submit(e) {
    e.preventDefault();
    const text = task.trim();
    if (text.length < 3 || text.length > 12000) {
      taskRef.current?.focus();
      return toast("Your task needs between 3 and 12,000 characters.", "warn");
    }
    const problem = isTable ? tableProblem(items, columns) : isItems ? workItemsProblem(workItems) : "";
    if (problem) return toast(problem, "warn");
    if (overCap && !capAck) return toast("Check the box to confirm you want to go over your spending cap.", "warn");
    if (!isItems) setAgents(agents);
    setBusy(true);
    const progress = toast("Choose a wallet to continue…", "progress");
    try {
      const address = await ensureWallet();
      progress.update("Pricing your swarm…", "progress");
      const res = await api("/jobs", { method: "POST", body: { task: text, agentCount: agents, clientAddress: address, paymentMode: mode, responseLanguage, ...(isTable ? { table: { items, columns } } : isItems ? { items: workItems } : {}) } });
      if (res.status !== 402 && res.status !== 201) throw new ApiError(res.status, res.data);
      const q = res.data;
      const accept = q.payment?.accepts?.[0];
      if (!q.jobId || !accept || !q.fundCall) throw new Error("The quote came back incomplete. Please try again.");
      saveJob({
        jobId: q.jobId,
        task: text.slice(0, 280),
        agentCount: q.agentCount ?? agents,
        amount: String(accept.amount),
        payTo: accept.payTo,
        asset: accept.asset,
        fundCall: q.fundCall,
        paymentClaim: q.paymentClaim,
        clientAddress: (accept.extra?.clientAddress || address).toLowerCase(),
        paymentMode: q.paymentMode || mode,
        responseLanguage: q.responseLanguage || responseLanguage,
        workMode: q.workMode,
        items: isItems ? workItems : undefined,
        format: isTable ? "table" : undefined,
        status: "payment_pending",
      });
      setTask("");
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {}
      progress.update(`Your price is ${formatUsdc(accept.amount)} USDC. Review it and pay when you're ready.`, "success");
      navigate(`/app/job/${q.jobId}`);
    } catch (err) {
      progress.update(err.message || "Couldn't get a quote.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="new-grid">
      <div className="panel composer">
        <form onSubmit={submit} noValidate>
          {state?.rerunOf && (
            <div className="notice info rerun-note">
              <strong>Running a past job again.</strong> The task and settings are filled in from{" "}
              <Link to={`/app/job/${state.rerunOf}`} translate="no">
                {short(state.rerunOf, 6, 4)}
              </Link>
              . Change anything you like, then get a new quote.
            </div>
          )}
          <span className="field-label" id="format-label">
            What you get back
          </span>
          <div className="segmented format-switch" role="radiogroup" aria-labelledby="format-label">
            {[
              ["answer", "Written answer"],
              ["items", "One per item"],
              ["table", "Table"],
            ].map(([value, label]) => (
              <button type="button" role="radio" key={value} aria-checked={format === value} onClick={() => setFormat(value)}>
                {label}
              </button>
            ))}
          </div>

          {!task.trim() && (
            <section className="task-templates" aria-labelledby="task-templates-title">
              <div className="task-templates-heading">
                <div>
                  <span className="template-kicker">{t("START WITH A TEMPLATE")}</span>
                  <h2 id="task-templates-title">{t("Pick a starting point")}</h2>
                </div>
                <p>{t("Choose a template to fill the form. Replace bracketed text and sample options before getting a quote.")}</p>
              </div>
              <div className="task-template-grid">
                {TASK_TEMPLATES.map((template) => (
                  <article className="task-template-card" key={template.id}>
                    <span className="task-template-mode">
                      {t(template.format === "items" ? "One per item" : template.format === "table" ? "Table" : "Written answer")}
                    </span>
                    <h3>{t(template.title)}</h3>
                    <p>{t(template.description)}</p>
                    <button type="button" onClick={() => applyTemplate(template)}>
                      {t("Use template")} <span aria-hidden="true">→</span>
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}

          <label className="field-label" htmlFor="task">
            {isTable ? "What should the agents look up?" : isItems ? "Shared instructions" : "Your task"}
          </label>
          <textarea
            id="task"
            ref={taskRef}
            maxLength={12000}
            required
            aria-invalid={bad}
            value={task}
            onChange={(e) => setTask(e.target.value)}
            rows={isTable || isItems ? 3 : 7}
            placeholder={
              isTable
                ? "Research these Layer 2 networks as of today."
                : isItems
                ? "Research each assigned item and report the key facts."
                : "Compare the three most-used bridges to Elysium and recommend one, with reasons."
            }
          />
          <div className="field-hint">
            <span className={bad ? "bad" : ""}>{bad ? "Use 3 to 12,000 characters." : "3 to 12,000 characters."}</span>
            <span>{task.length.toLocaleString()} / 12,000</span>
          </div>

          {isItems && (
            <div className="item-setup">
              <label className="field-label" htmlFor="work-items">
                Items <small>one per line · one agent each</small>
              </label>
              <textarea
                id="work-items"
                rows={6}
                maxLength={24_000}
                aria-invalid={workItemsText.trim().length > 0 && Boolean(workItemsError)}
                value={workItemsText}
                onChange={(e) => setWorkItemsText(e.target.value)}
                placeholder={"Elysium\nArbitrum\nOptimism"}
              />
              <div className="field-hint">
                <span className={workItems.length > 0 && workItemsError ? "bad" : ""}>
                  {workItems.length > 0 && workItemsError ? workItemsError : `Up to ${MAX_WORK_ITEMS} items, 2,000 characters each.`}
                </span>
                <span>{`${workItems.length} items · ${workItemsText.length.toLocaleString()} characters`}</span>
              </div>
              <p className="field-note">The agent count follows your list. Each agent sees the shared instructions and its own item.</p>
            </div>
          )}

          {isTable && (
            <div className="table-setup">
              <div>
                <label className="field-label" htmlFor="table-items">
                  Rows <small>one per line</small>
                </label>
                <textarea
                  id="table-items"
                  rows={6}
                  value={itemsText}
                  onChange={(e) => setItemsText(e.target.value)}
                  placeholder={"Arbitrum\nBase\nOptimism\nzkSync"}
                />
                <div className="field-hint">
                  <span className={items.length > MAX_ITEMS ? "bad" : ""}>Up to {MAX_ITEMS} rows.</span>
                  <span>{items.length} / {MAX_ITEMS}</span>
                </div>
              </div>
              <div>
                <label className="field-label" htmlFor="table-columns">
                  Columns <small>separated by commas</small>
                </label>
                <input
                  id="table-columns"
                  type="text"
                  value={columnsText}
                  onChange={(e) => setColumnsText(e.target.value)}
                  placeholder="Launch year, Token, Main risk"
                />
                <div className="field-hint">
                  <span className={columns.length > MAX_COLUMNS ? "bad" : ""}>Up to {MAX_COLUMNS} columns.</span>
                  <span>{columns.length} / {MAX_COLUMNS}</span>
                </div>
                {items.length > 0 && columns.length > 0 && (
                  <div className="table-preview" aria-label="Table preview">
                    <table translate="no">
                      <thead>
                        <tr>
                          <th>{t("Item")}</th>
                          {columns.slice(0, MAX_COLUMNS).map((c) => (
                            <th key={c}>{c}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {items.slice(0, 3).map((it) => (
                          <tr key={it}>
                            <td>{it}</td>
                            {columns.slice(0, MAX_COLUMNS).map((c) => (
                              <td key={c} aria-label="To be filled">…</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {items.length > 3 && <span className="fine left">+ {items.length - 3} more rows</span>}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="response-language-field">
            <label className="field-label" htmlFor="response-language">{t("Response language")}</label>
            <select id="response-language" value={responseLanguage} onChange={(e) => setResponseLanguage(e.target.value)}>
              <option value="en">{t("English")}</option>
              <option value="zh-CN">{t("Mandarin Chinese (Simplified Chinese)")}</option>
            </select>
            <p className="field-note">{t("Agents and the final answer will use this language. Names and labels stay as entered.")}</p>
          </div>

          <div className="field-row">
            <div>
              <label className="field-label" htmlFor="agent-count">
                Agents
              </label>
              {isItems ? (
                <output id="agent-count" className="assignment-count" aria-label="Agents">
                  <strong>{agents}</strong>
                  <span>One agent per item</span>
                </output>
              ) : (
                <>
                  <div className="stepper">
                    <button type="button" aria-label="Fewer agents" onClick={() => setAgents(agents - 1)}>
                      −
                    </button>
                    <input
                      id="agent-count"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="247"
                      value={countText}
                      onChange={(e) => setCountText(e.target.value)}
                      onBlur={() => setAgents(Number(countText))}
                    />
                    <button type="button" aria-label="More agents" onClick={() => setAgents(agents + 1)}>
                      +
                    </button>
                  </div>
                  <input className="range" type="range" min="1" max="247" value={agents} aria-label="Agents" onChange={(e) => setAgents(Number(e.target.value))} />
                  <div className="presets" role="group" aria-label="Swarm size presets">
                    {PRESETS.map((p) => (
                      <button type="button" key={p} aria-pressed={agents === p} onClick={() => setAgents(p)}>
                        {p}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div>
              <span className="field-label" id="mode-label">
                Payment request
              </span>
              <div className="segmented" role="radiogroup" aria-labelledby="mode-label">
                {[
                  ["x402", "x402"],
                  ["direct", "Direct"],
                ].map(([value, label]) => (
                  <button type="button" role="radio" key={value} aria-checked={mode === value} onClick={() => setMode(value)}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="field-note">Both send one USDC transfer from your wallet.</p>
            </div>
          </div>

          {overCap && (
            <div className="notice" style={{ marginBottom: 14 }}>
              <p style={{ margin: 0 }}>
                {overPerJob && overDaily
                  ? "This is over both your per-job cap and today's budget."
                  : overPerJob
                    ? "This job is over your per-job spending cap."
                    : "This would push you over today's spending budget."}
              </p>
              <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, fontWeight: "normal" }}>
                <input type="checkbox" checked={capAck} onChange={(e) => setCapAck(e.target.checked)} />
                Go over my cap anyway
              </label>
            </div>
          )}

          <BusyButton
            className="button primary wide"
            id="quote-button"
            type="submit"
            busy={busy}
            busyLabel="Getting your quote…"
            disabled={overCap && !capAck}
          >
            Get a quote <span aria-hidden="true">→</span>
          </BusyButton>
          <p className="fine">You'll see the exact amount before your wallet asks you to pay. Gas is paid in HYPE.</p>
        </form>
      </div>

      <aside className="panel summary" aria-live="polite">
        <img className="summary-jelly" src="/media/jelly-mint.png" alt="" />
        <span className="eyebrow">Your swarm</span>
        <div className="summary-count">
          <strong>{agents}</strong>
          <span>of 247 agents</span>
        </div>
        <dl className="kv">
          <div>
            <dt>Per agent</dt>
            <dd>0.30 USDC</dd>
          </div>
          <div>
            <dt>Synthesis</dt>
            <dd>Included</dd>
          </div>
          <div>
            <dt>Format</dt>
            <dd>{isTable ? `Table · ${items.length || 0} × ${columns.length || 0}` : isItems ? `One per item · ${workItems.length}` : "Written answer"}</dd>
          </div>
          <div>
            <dt>{t("Response language")}</dt>
            <dd>{responseLanguage === "zh-CN" ? t("Mandarin Chinese") : t("English")}</dd>
          </div>
          <div>
            <dt>Network</dt>
            <dd>Elysium</dd>
          </div>
          <div className="total">
            <dt>Estimated total</dt>
            <dd>{formatUsdc(PRICE_PER_AGENT * BigInt(agents))} USDC</dd>
          </div>
        </dl>
        <ol className="next-steps">
          <li>
            <b>Quote.</b> JellySwarm confirms the exact amount.
          </li>
          <li>
            <b>Pay.</b> Approve one USDC transfer in your wallet.
          </li>
          <li>
            <b>Watch.</b> Follow the agents as they finish.
          </li>
          <li>
            <b>Read.</b> Get one answer plus every finding.
          </li>
        </ol>
      </aside>
    </div>
  );
}
