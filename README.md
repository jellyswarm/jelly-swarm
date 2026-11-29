<p align="center">
  <img src="public/media/brand-header.png" alt="JellySwarm" width="100%" />
</p>

<h1 align="center">JellySwarm</h1>

<p align="center">
  One task. A swarm of independent AI agents. One synthesized result.
</p>

<p align="center">
  <a href="https://github.com/jellyswarm/jelly-swarm/actions/workflows/backend.yml"><img src="https://github.com/jellyswarm/jelly-swarm/actions/workflows/backend.yml/badge.svg" alt="Backend CI" /></a>
  <img src="https://img.shields.io/badge/status-live-2ea44f" alt="Live" />
  <img src="https://img.shields.io/badge/network-Elysium-6554c0" alt="Elysium" />
  <img src="https://img.shields.io/badge/payment-USDC-2775ca?logo=circle" alt="USDC" />
  <img src="https://img.shields.io/badge/API%20limit-247%20agents-13a89e" alt="API accepts up to 247 agents" />
  <img src="https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=000" alt="Bun" />
  <img src="https://img.shields.io/badge/frontend-Vite-646cff?logo=vite&logoColor=fff" alt="Vite" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-yellow.svg" alt="MIT License" /></a>
</p>

JellySwarm turns a complex request into parallel work. Give it one task and choose up to 247 AI agents. They explore the task independently; a final synthesis brings their findings together into one answer.

## Why a swarm?

Many useful tasks benefit from more than one perspective. A single answer can miss alternatives, edge cases, or useful disagreement. JellySwarm gives each agent the same goal, gathers their separate work, and produces one result for a person to review.

The product thesis is simple: make coordinated AI work available as one clear job, with a known price and a result you can inspect.

## What it is useful for

- Compare options, plans, products, or approaches from several angles.
- Gather and organize research before making a decision.
- Ask for independent reviews that surface risks and overlooked details.
- Explore a broad question, then get a concise synthesis of the findings.

JellySwarm is a research and analysis tool. Review important claims and sources before acting on them.

## Pay and run a job

Jobs run on Elysium and are paid upfront in USDC. The app offers a custom direct-transfer flow using an x402-format 402 quote, or a direct USDC quote. It is not standard facilitator-based x402 settlement. Your wallet needs HYPE for the payment gas; the escrow wallet pays gas for payouts. The current price is **0.30 USDC per agent**, including synthesis.

## Live service

- **App:** [jellyswarm.app](https://www.jellyswarm.app)
- **API health:** [api.jellyswarm.app/health](https://api.jellyswarm.app/health)
- **Network:** Elysium mainnet

### JellySwarm token

- **Contract address:** [`0xc7d44017bb55bc5cb7f73de68fac781244a4439c`](https://elysium.kinetiq.xyz/address/0xc7d44017bb55bc5cb7f73de68fac781244a4439c)
- **Dexscreener:** [Open token page](https://dexscreener.com/elysium/0xc00fc48308d843cc58cf8294739a0a40dbfd3bd8485d0a9ad06a9a53c521f45c)

### A real job, from quote to settlement

We ran a one-agent job against the production API and paid for it with 0.30 USDC on Elysium. The job completed, returned its result, and settled the full payment to the configured treasury. The [live-run record](https://github.com/jellyswarm/jelly-swarm/blob/main/live-run-0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340.yaml) includes the API requests and responses, transaction hashes, and what the run verified.

That record demonstrates one agent on the build it names. The API accepts requests up to 247 agents, but we have not published a production run at that size. See the [public proof page](https://www.jellyswarm.app/proof) for the addresses, transaction links, and limits of the evidence.

Commit identities in this repository are normalized to the JellySwarm project identity.

## Run the frontend locally

You need [Bun](https://bun.sh/). From this repository:

```sh
bun install
bun run dev
```

Open the local address printed by Vite. To build the frontend for production, run `bun run build`. Connecting the local app to the live or a local API requires development access; ask a JellySwarm maintainer for that setup. Keep private configuration out of Git.

## License

MIT. See [LICENSE](LICENSE).
