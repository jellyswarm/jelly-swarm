import React from "react";
import { SectionHead, SitePage } from "./Layout.jsx";

const links = [
  ["USDC contract", "https://elysium.kinetiq.xyz/address/0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65"],
  ["Escrow wallet", "https://elysium.kinetiq.xyz/address/0x9392cc8C422B1e29C1648e0B535c4670B822FabD"],
  ["Treasury wallet", "https://elysium.kinetiq.xyz/address/0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a"],
  ["Recorded USDC payment", "https://elysium.kinetiq.xyz/tx/0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340"],
  ["Recorded treasury payout", "https://elysium.kinetiq.xyz/tx/0x77f5b48d75c69785be5bb858731b602c31a9ef36eb10939ee8824730a4278a1e"],
  ["Production API health", "https://api.jellyswarm.app/health"],
  ["Live-run record", "https://github.com/jellyswarm/jelly-swarm/blob/main/live-run-0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340.yaml"],
];

export default function Proof() {
  return <SitePage title="Public proof"><section className="section"><div className="wrap">
    <SectionHead eyebrow="Public proof" title={<>Check the <em>evidence.</em></>}>
      The published production record shows a one-agent job paid in USDC on Elysium and a successful transfer to the treasury. It predates current payout hardening and does not demonstrate performance at the configured 247-agent maximum.
    </SectionHead>
    <div className="feature-grid">{links.map(([label, href]) => <article className="feature" key={label}><h3>{label}</h3><p><a href={href} target="_blank" rel="noreferrer">Open public record ↗</a></p></article>)}</div>
    <p>Payments are held by a JellySwarm-controlled EOA escrow wallet, not a smart contract. The custom x402-format quote uses a direct USDC transfer and signed claim; it is not standard facilitator-based x402. AI output may be wrong and should be reviewed.</p>
  </div></section></SitePage>;
}
