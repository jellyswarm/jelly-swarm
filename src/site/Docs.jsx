import React from "react";
import { Link } from "react-router-dom";
import { CtaBand, SectionHead, SitePage } from "./Layout.jsx";
import { CodeBlock } from "./Sdk.jsx";

const BASE = "https://www.jellyswarm.app/api";

const ENDPOINTS = [
  {
    id: "create-job",
    method: "POST",
    path: "/jobs",
    title: "Create a job and get a quote",
    body: "Sends the task and swarm size. Returns the job ID, the exact USDC amount, the escrow address and the payment claim to sign. Nothing runs until the job is paid. Quotes expire after 10 minutes.",
    fields: [
      ["task", "string", "Required", "What the swarm should work on. 3 to 12,000 characters."],
      ["agentCount", "integer", "Required", "1 to 247. Each agent costs 0.30 USDC; synthesis is included."],
      ["clientAddress", "address", "Required", "The wallet that will pay and sign the payment claim."],
      ["paymentMode", "string", "Optional", '"x402" (default) answers 402 Payment Required with a PAYMENT-REQUIRED header. "direct" answers 201.'],
      ["responseLanguage", "string", "Optional", '"en" (default) or "zh-CN" for answers in Simplified Chinese.'],
      ["perspectiveMode", "string", "Optional", '"diverse" rotates agents through investor, skeptic, and user perspectives; requires at least 3 agents.'],
      ["table", "object", "Optional", "{ items: string[], columns: string[] }: 1–40 rows and 1–8 columns. Returns one merged table instead of prose."],
      ["items", "string[]", "Optional", "Exactly agentCount entries: each agent works on one item instead of the whole task. Up to 2,000 characters each, 12,000 in total. Can't be combined with table."],
    ],
    response: `HTTP/1.1 402 Payment Required
{
  "error": "payment_required",
  "jobId": "0x3f…c2",
  "agentCount": 12,
  "paymentMode": "x402",
  "payment": {
    "x402Version": 1,
    "accepts": [{
      "scheme": "exact-transfer",
      "network": "eip155:99901",
      "asset": "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65",
      "amount": "3600000",
      "payTo": "0x9392cc8C422B1e29C1648e0B535c4670B822FabD",
      "resource": "/jobs/3f…c2"
    }]
  },
  "paymentClaim": { "domain": { … }, "types": { … }, "primaryType": "PaymentClaim", "validForSeconds": 600 },
  "fundCall": { "contract": "0xb47c…0B65", "functionName": "transfer", "args": ["0x9392…FabD", "3600000"] },
  "gasToken": "HYPE"
}`,
    errors: ["invalid_task", "agent_count_out_of_range", "invalid_perspective_mode", "perspectives_require_three_agents", "invalid_client_address", "invalid_table_items", "item_count_must_match_agent_count", "quote_in_progress", "unpaid_quote_limit_exceeded", "escrow_at_capacity", "jobs_paused"],
  },
  {
    id: "submit-payment",
    method: "POST",
    path: "/jobs/:id/payment",
    title: "Submit the payment",
    body: "After your USDC transfer to payTo confirms, sign the EIP-712 PaymentClaim from the quote ({ jobId, transactionHash, payer, deadline }) and send it here. JellySwarm waits for two confirmations, then checks the token, sender, recipient and exact amount before the agents start.",
    fields: [
      ["transactionHash", "hash", "Required", "Your USDC transfer transaction."],
      ["signature", "hex", "Required", "The PaymentClaim signature from the paying wallet."],
      ["deadline", "integer", "Required", "Unix seconds, at most validForSeconds from now."],
    ],
    response: `HTTP/1.1 202 Accepted
{ "jobId": "0x3f…c2", "status": "queued" }`,
    errors: ["payment_not_confirmed (retry every few seconds)", "invalid_payment_claim", "payment_claim_expired", "payment_quote_expired", "payment_already_used", "job_not_awaiting_payment"],
  },
  {
    id: "read-job",
    method: "GET",
    path: "/jobs/:id",
    title: "Read a job and its answer",
    body: "Poll every few seconds until status is payout_pending, settled or failed. The answer is in result.answer; table jobs also return result.table.",
    response: `HTTP/1.1 200 OK
{
  "id": "0x3f…c2",
  "status": "settled",
  "agentCount": 12,
  "amountBaseUnits": "3600000",
  "task": "Compare the three most-used bridges…",
  "outputFormat": null,
  "result": {
    "answer": "## Recommendation …",
    "table": null,
    "responseLanguage": "en",
    "successfulAgentCount": 12,
    "failedAgentCount": 0,
    "automaticRefundBaseUnits": "0",
    "agentFindings": ["…", "…"],
    "agentConfidences": ["high", "medium", …],
    "agentPerspectives": ["investor", "skeptic", "user", …]
  },
  "errorCode": null,
  "paymentTransactionHash": "0x…",
  "treasuryPayoutTransactionHash": "0x…",
  "clientPayoutTransactionHash": null
}`,
    errors: ["invalid_job_id", "job_not_found"],
  },
  {
    id: "read-agents",
    method: "GET",
    path: "/jobs/:id/agents",
    title: "Watch each agent",
    body: "Live progress while a job runs: one row per agent with its status (queued, running, completed or failed), assigned perspective when enabled, and output.",
    response: `HTTP/1.1 200 OK
{ "agents": [{ "agentNumber": 1, "perspective": "investor", "status": "completed", "output": "…", "errorCode": null }, …] }`,
    errors: ["invalid_job_id"],
  },
  {
    id: "history",
    method: "POST",
    path: "/jobs/history",
    title: "List a wallet's jobs",
    body: 'Newest first, 50 per page. The wallet signs a gas-free EIP-712 HistoryAccess message on domain { name: "JellySwarmHistory", version: "1", chainId: 99901 } with purpose "Read my JellySwarm task history". The signature is a read token for up to 7 days.',
    fields: [
      ["wallet", "address", "Required", "The wallet whose jobs to list."],
      ["deadline", "integer", "Required", "Unix seconds, at most 7 days from now."],
      ["signature", "hex", "Required", "HistoryAccess { wallet, purpose, deadline } signed by that wallet."],
      ["q", "string", "Optional", "Search task text, answers and job IDs."],
      ["before", "ISO date", "Optional", "nextCursor from the previous page."],
    ],
    response: `HTTP/1.1 200 OK
{
  "jobs": [{ "id": "0x3f…c2", "task": "…", "agentCount": 12, "amountBaseUnits": "3600000",
             "status": "settled", "format": "answer", "answerPreview": "…", "createdAt": "2026-11-29T01:20:00.000Z" }],
  "nextCursor": null
}`,
    errors: ["invalid_history_signature", "history_signature_expired"],
  },
  {
    id: "stats",
    method: "GET",
    path: "/stats",
    title: "Public stats",
    body: "Totals across every paid job, cached for a minute.",
    response: `HTTP/1.1 200 OK
{ "jobsRun": 10, "agentsRun": 28, "successRate": 1, "totalPaidBaseUnits": "8400000" }`,
  },
];

const STATUSES = [
  ["payment_pending", "Quoted, waiting for your USDC payment."],
  ["queued", "Paid and confirmed. The agents are about to start."],
  ["running", "The agents are working; synthesis follows."],
  ["payout_pending", "The answer is ready. The payment is moving from escrow to the treasury."],
  ["settled", "Done and paid out. Failed agents' shares were refunded automatically."],
  ["failed", "The job couldn't finish. The team reviews it and refunds 50%, 70% or 100%."],
  ["settlement_pending", "A refund was approved and is being paid."],
  ["payout_failed", "The payout needs operator review."],
];

const LIMITS = [
  ["Quotes", "10 per minute per client"],
  ["Payment submissions", "30 per minute per client"],
  ["Job reads", "240 per minute per client"],
  ["History", "60 per minute per client"],
  ["Unpaid quotes", "20 per wallet in any 10 minutes"],
];

function Endpoint({ e }) {
  return (
    <article className="api-endpoint" id={e.id}>
      <header>
        <span className={`api-method ${e.method.toLowerCase()}`}>{e.method}</span>
        <code translate="no">{e.path}</code>
      </header>
      <h3>{e.title}</h3>
      <p>{e.body}</p>
      {e.fields && (
        <div className="api-fields" role="region" aria-label="Request body" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th />
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {e.fields.map(([name, type, need, desc]) => (
                <tr key={name}>
                  <td>
                    <code translate="no">{name}</code>
                  </td>
                  <td className="mono">{type}</td>
                  <td>
                    <span className={`api-need${need === "Required" ? " req" : ""}`}>{need}</span>
                  </td>
                  <td>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CodeBlock code={e.response} name="Response" />
      {e.errors && (
        <p className="api-errors">
          <span>Errors</span>
          {e.errors.map((code) => (
            <code key={code} translate="no">
              {code}
            </code>
          ))}
        </p>
      )}
    </article>
  );
}

export default function Docs() {
  return (
    <SitePage title="API docs">
      <section className="section">
        <div className="wrap docs-layout">
          <aside className="docs-toc" aria-label="On this page">
            <span className="eyebrow">On this page</span>
            <a href="#basics">Basics</a>
            {ENDPOINTS.map((e) => (
              <a key={e.id} href={`#${e.id}`}>
                <span className="mono">{e.method}</span> {e.path}
              </a>
            ))}
            <a href="#statuses">Job statuses</a>
            <a href="#limits">Limits</a>
            <a href="#discovery">Discovery</a>
          </aside>

          <div className="docs-main">
            <SectionHead eyebrow="API docs" title={<>Every endpoint, <em>in one place.</em></>}>
              The same API the app uses. Quote a job, pay in USDC on Elysium, then read the answer. For copy-paste code in
              JavaScript and Python, see the <Link to="/sdk">SDK snippets</Link>.
            </SectionHead>

            <div className="docs-basics" id="basics">
              <div>
                <span className="eyebrow">Base URL</span>
                <code translate="no">{BASE}</code>
              </div>
              <div>
                <span className="eyebrow">Auth</span>
                <p>None. Requests go through JellySwarm's server, which adds the service key. You prove ownership by signing with your wallet.</p>
              </div>
              <div>
                <span className="eyebrow">Payment</span>
                <p>One USDC transfer on Elysium (chain 99901). 0.30 USDC per agent; amounts are in USDC base units (6 decimals). Gas is paid in HYPE.</p>
              </div>
              <div>
                <span className="eyebrow">Format</span>
                <p>JSON in and out. Errors return {"{ \"error\": \"<code>\" }"} with a 4xx or 5xx status.</p>
              </div>
            </div>

            {ENDPOINTS.map((e) => (
              <Endpoint key={e.id} e={e} />
            ))}

            <article className="api-endpoint" id="statuses">
              <h3>Job statuses</h3>
              <div className="api-fields" role="region" aria-label="Job statuses" tabIndex={0}>
                <table>
                  <tbody>
                    {STATUSES.map(([code, desc]) => (
                      <tr key={code}>
                        <td>
                          <code translate="no">{code}</code>
                        </td>
                        <td>{desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="api-endpoint" id="limits">
              <h3>Limits</h3>
              <div className="api-fields" role="region" aria-label="Rate limits" tabIndex={0}>
                <table>
                  <tbody>
                    {LIMITS.map(([what, limit]) => (
                      <tr key={what}>
                        <td>{what}</td>
                        <td>{limit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Over a limit, you get <code translate="no">429 rate_limit_exceeded</code> with a <code translate="no">Retry-After</code> header.
              </p>
            </article>

            <article className="api-endpoint" id="discovery">
              <h3>Discovery for agents</h3>
              <p>
                x402-aware agents can find JellySwarm, its price and its request format without reading these docs, from the
                discovery manifest at <code translate="no">https://www.jellyswarm.app/.well-known/x402</code>. Every 402 quote also
                carries x402 Bazaar discovery metadata in <code translate="no">resource</code> and{" "}
                <code translate="no">extensions.bazaar</code>, plus the price formula, a request schema and an example in{" "}
                <code translate="no">accepts[0].extra</code>.
              </p>
            </article>
          </div>
        </div>
      </section>
      <CtaBand eyebrow="Prefer the UI?" title={<>Or just <em>use the app.</em></>} />
    </SitePage>
  );
}
