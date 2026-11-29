# JellySwarm backend

Standalone Bun + Express + PostgreSQL service.

```sh
cp .env.example .env
bun install
bun run dev
```

Startup applies sorted SQL migrations transactionally. `GET /health/` is public and reports status, timestamp, application version, and `buildSha` (set with the Docker build argument `APP_COMMIT_SHA`). Every other request requires `x-api-key: $MASTER_API_KEY` and fails closed if the key is not configured. Keep this key on trusted servers; a browser frontend must not embed it.

`POST /jobs` creates a quote and returns a 402 challenge for the custom `exact-transfer` x402-format flow, or a direct USDC quote. This is not the standard facilitator-based x402 exact scheme. The user sends the exact USDC amount to `ESCROW_PUBLIC_KEY` and posts the transaction hash to `POST /jobs/:id/payment`. The API verifies the USDC `Transfer` event and waits for two additional blocks before starting the agents. Quotes expire after 10 minutes. `PRICE_PER_AGENT_USDC` is the product's charge per requested agent; the total is that price multiplied by agent count, with synthesis included. It is currently set to `0.3` USDC per agent, or `74.1` USDC for the configured maximum of 247 agents. The public production record demonstrates one agent; the maximum has not been publicly demonstrated at scale. Jobs support 1–247 agents, with up to 20 model calls in flight at once. `OPENROUTER_MODEL` selects the model; requests are routed price-first.

**Table mode.** `POST /jobs` also accepts an optional `table: { items: string[], columns: string[] }` (1–40 distinct rows, 1–8 distinct columns). Every agent fills in the whole table independently; synthesis merges them into one row per item and returns `result.table` (`{ columns, rows: [{ item, cells }], notes }`) plus a Markdown copy in `result.answer`. Cells with no support read `unknown`. Price is unchanged: 0.30 USDC per agent.

**Task history.** `POST /jobs/history` returns a wallet's jobs, newest first: `{ jobs: [{ id, task, agentCount, amountBaseUnits, status, format, answerPreview, createdAt }], nextCursor }`. The body is `{ wallet, deadline, signature, q?, before?, limit? }`, where `signature` is an EIP-712 `HistoryAccess { wallet, purpose: "Read my JellySwarm task history", deadline }` signed by that wallet on domain `JellySwarmHistory` v1 for the Elysium chain ID. It is a gas-free read token valid for up to 7 days; it cannot move funds or change jobs. `q` searches task text, answers and job IDs; pass `nextCursor` as `before` for the next page (up to 50 per page). Unpaid quotes older than 10 minutes are left out. Rate limit: 60 requests per minute per client.

To assign one agent to each item instead of sending every agent the same prompt, include top-level `items` in the `POST /jobs` JSON body. It must contain exactly `agentCount` non-empty strings (up to 2,000 characters each and 12,000 characters total). Keep shared instructions in `task`; each worker receives those instructions plus only its assigned item. The quote response reports `workMode: "one_agent_per_item"`, and the job and agent endpoints expose the saved assignments. Do not combine top-level `items` with `table`; use one mode per job. If top-level `items` is omitted, the existing independent-worker behavior is unchanged. Example: `{ "task": "Research each item and report key facts.", "items": ["Elysium", "Arbitrum", "Optimism"], "agentCount": 3, "clientAddress": "0x..." }`.

Each agent finding includes a model-estimated `confidence` of `high`, `medium`, or `low`. `GET /jobs/:id/agents` exposes confidence as agents finish, and completed job results include an `agentConfidences` array aligned with `result.agentFindings`. Unparseable confidence output is conservatively marked low. Confidence is an estimate, not independent verification; the app flags low-confidence findings for review.

Jobs may optionally set `responseLanguage` to `"en"` (default) or `"zh-CN"` for Mandarin Chinese in Simplified Chinese characters. The chosen language is saved with the job and applied to each agent finding, synthesis, and table content. Proper nouns, code, and user-provided item names and table column labels are preserved as entered.

Jobs may set `perspectiveMode: "diverse"` to rotate agents evenly through investor, skeptic, and user perspectives. The mode requires at least three agents and works with written, one-agent-per-item, and table jobs. Each agent gets a fixed analysis lens in its system instructions; the synthesis compares useful differences without treating a lens as authoritative. `GET /jobs/:id` and `GET /jobs/:id/agents` expose the mode and each agent's assigned perspective, and completed results include an `agentPerspectives` array aligned with findings. It does not change per-agent pricing. Omit the field for the existing independent-agent behavior.

Completed jobs support up to 10 wallet-authorized follow-up questions. The paying wallet signs each question with EIP-712 (`JellySwarmFollowUp`); `POST /jobs/:id/followups` checks the signer, job owner, five-minute signature deadline, and one-time nonce. Answers use only the saved synthesis, agent findings, and earlier follow-ups in the selected response language; no agents are rerun and no additional user payment is requested. JellySwarm still incurs the model-call cost. `GET /jobs/:id/followups` returns the saved thread.

**Run replay.** `GET /jobs/:id/timeline` returns the per-agent event stream in chronological order: `queued`, `started`, `retrying`, `completed`, and `failed`, with each event's timestamp, attempt number, and a provider error code when relevant. Events are persisted as the agent runner changes state; older runs started before this feature have no replay history. The frontend polls this read endpoint while a run is queued or running.

On successful work, the backend transfers the USDC proceeds from the escrow wallet to `TREASURY_PUBLIC_KEY`. Failed jobs wait for an operator refund decision. The API accepts only a treasury-signed EIP-712 decision, with a 100%, 70%, or 50% client share; the remainder goes to treasury. Reverted or externally consumed payout nonces are parked for a treasury-signed admin retry. The escrow wallet's HYPE balance pays for its payout transactions. New quotes pause when gas falls below `MIN_ESCROW_PAYOUTS_OF_GAS` (default 10 transfers) or escrow exposure exceeds `MAX_ESCROW_BALANCE_USDC` (default 500 USDC). Users pay their own HYPE gas for their USDC payment.

Payout recovery is limited by `MAX_CONCURRENT_PAYOUTS` (default 2); scans handle at most five jobs at a time. The Postgres pool defaults to 20 connections, a 5-second connection timeout, and a 30-second idle timeout. `JOBS_PAUSED=true` immediately disables new quotes. The backend scans outgoing escrow USDC transfers and logs any transaction without a recorded payout intent. These logs should be connected to the hosting provider's alerting.

For an operator refund, request the typed data from `GET /jobs/:id/settlement/typed-data?clientShareBps=7000&deadline=<unix-seconds>`, have the treasury wallet sign it, then send the signature to `POST /jobs/:id/settlement`. Use `5000`, `7000`, or `10000` for 50/50, 70/30, or full client refund. The backend checks the signature against `TREASURY_PUBLIC_KEY` before moving escrow funds.

For a failed payout, the authenticated admin requests `GET /admin/jobs/:id/payout/retry/typed-data?kind=client|treasury&deadline=<unix-seconds>`, signs the returned EIP-712 data with the treasury wallet, and posts `kind`, `transactionHash`, `deadline`, and `signature` to `POST /admin/jobs/:id/payout/retry`. The backend records the old hash and retries with a fresh nonce.

```sh
bun test
bun run check
```
