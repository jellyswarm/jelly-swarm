# JellySwarm public proof

This page links to observable production and Elysium evidence. It distinguishes recorded evidence from current product limits.

## Public endpoints and addresses

- [Production API health](https://api.jellyswarm.app/health) is public and reports the deployed build SHA.
- Network: Elysium, chain ID `99901`.
- USDC: [`0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65`](https://elysium.kinetiq.xyz/address/0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65).
- EOA escrow wallet: [`0x9392cc8C422B1e29C1648e0B535c4670B822FabD`](https://elysium.kinetiq.xyz/address/0x9392cc8C422B1e29C1648e0B535c4670B822FabD).
- Treasury wallet: [`0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a`](https://elysium.kinetiq.xyz/address/0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a).

## Recorded production run

The [27 November 2026 live-run record](live-run-0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340.yaml) records a one-agent job paid with `0.30 USDC`, the agent result, and a successful payout to the treasury.

- [USDC deposit transaction](https://elysium.kinetiq.xyz/tx/0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340)
- [Treasury payout transaction](https://elysium.kinetiq.xyz/tx/0x77f5b48d75c69785be5bb858731b602c31a9ef36eb10939ee8824730a4278a1e)

That run predates the payout safety changes in the current source. It proves the recorded flow on its named build; it does not prove the current deployment or 247-agent performance. Check `/health` for the current API build SHA and compare it with the public repository.

## What the system claims

- The API accepts jobs from 1 to 247 agents. The published production run demonstrates one agent, not performance at the maximum.
- Payment uses an x402-format 402 quote with a custom direct USDC transfer and signed payment claim. It is not standard facilitator-based x402 settlement.
- The escrow is an EOA wallet controlled by the backend signing key, not a smart contract. This is custodial wallet escrow.
- AI findings and synthesis can be wrong; the product does not independently verify every claim against external sources.

## Security review and operating notes

See [SECURITY.md](SECURITY.md) for the responsible disclosure process. A fresh production run on the current deployed build and an independent third-party security review have not been published here.
