import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const pages = [
  {
    file: "index.html", title: "JellySwarm — Little agents. Big teamwork.", description: "Give one task to a swarm of independent AI agents and receive a synthesized answer.", heading: "One task. Independent AI work. One synthesized answer.", body: "JellySwarm coordinates independent AI agents around a task, then synthesizes their findings into one answer. Jobs run on Elysium and are paid upfront in USDC.", link: ["/whitepaper", "Read the whitepaper"],
  },
  {
    file: "swarm.html", title: "The Swarm — JellySwarm", description: "How JellySwarm divides one task among independent AI agents.", heading: "A swarm works on one task.", body: "Each agent explores the same request independently. Their findings are gathered and synthesized into one result. The API accepts job sizes from 1 to 247 agents; the public live-run record currently demonstrates a one-agent job, not a 247-agent run.", link: ["/how-it-works", "How a job works"],
  },
  {
    file: "how-it-works.html", title: "How It Works — JellySwarm", description: "The JellySwarm job, payment, agent, and settlement flow.", heading: "From a task to a result.", body: "Create a quote, pay the quoted USDC amount on Elysium, let the agents work, and review the synthesized result. Your wallet pays HYPE gas for your USDC transfer. The escrow wallet pays gas for payout transactions.", link: ["/system", "See the system"],
  },
  {
    file: "system.html", title: "The System — JellySwarm", description: "JellySwarm payment, execution, and settlement details.", heading: "Payment and settlement, in plain language.", body: "USDC is sent to JellySwarm's EOA escrow wallet. Successful jobs are paid to the configured treasury. Failed jobs require an operator decision signed by the treasury wallet. This is custodial wallet escrow, not contract escrow.", link: ["/proof", "Check public proof"],
  },
  {
    file: "roadmap.html", title: "Roadmap — JellySwarm", description: "Planned JellySwarm product and swarm improvements.", heading: "What we are working toward.", body: "The roadmap covers measured model routing, more efficient swarm coordination, improved progress visibility, and stronger review of synthesized answers. Planned work is not a delivery guarantee.", link: ["/whitepaper", "Read the thesis"],
  },
  {
    file: "whitepaper.html", title: "Whitepaper — JellySwarm", description: "JellySwarm's thesis for coordinating many AI agents around one task.", heading: "Many takes. One answer.", body: "JellySwarm's thesis is that independent perspectives can reveal alternatives and missed details that a single response may overlook. The system gathers worker outputs and synthesizes them into a result for a person to review. Outputs are AI-generated and should be checked before consequential use.", link: ["/proof", "Verify the live run"],
  },
  {
    file: "proof.html", title: "Public Proof — JellySwarm", description: "Public addresses, production API health, and a recorded JellySwarm live run.", heading: "Check the evidence yourself.", body: "A recorded one-agent production run documents a 0.30 USDC payment to escrow, agent execution, and a treasury settlement on Elysium. The run predates the current payout hardening; it is evidence of that recorded flow, not a test of the latest build or of large swarms.", link: ["https://api.jellyswarm.app/health", "Check API health"],
  },
];

pages.push({
  file: "docs.html", title: "API docs — JellySwarm", description: "JellySwarm API reference: create a job, pay in USDC on Elysium, read the answer, list a wallet's history.", heading: "Every endpoint, in one place.", body: "Base URL https://www.jellyswarm.app/api. POST /jobs creates a job and returns a USDC quote. POST /jobs/:id/payment submits the paid transaction and a signed claim. GET /jobs/:id returns the status and answer. GET /jobs/:id/agents shows each agent. POST /jobs/history lists a wallet's jobs with a signed read token. GET /stats returns public totals. Discovery manifest: https://api.jellyswarm.app/.well-known/x402.", link: ["/sdk", "SDK snippets"],
});

const output = "dist";
const template = await readFile(join(output, "index.html"), "utf8");
for (const page of pages) {
  const canonicalPath = page.file === "index.html" ? "/" : `/${page.file.replace(/\.html$/, "")}`;
  const links = `<p><a href="${page.link[0]}">${page.link[1]}</a></p>`;
  const content = `<main class="prerender-fallback"><header><a href="/">JellySwarm</a></header><h1>${page.heading}</h1><p>${page.body}</p>${page.file === "proof.html" ? `<dl><dt>Network</dt><dd>Elysium · chain 99901</dd><dt>USDC</dt><dd><a href="https://elysium.kinetiq.xyz/address/0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65">0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65</a></dd><dt>Escrow wallet</dt><dd><a href="https://elysium.kinetiq.xyz/address/0x9392cc8C422B1e29C1648e0B535c4670B822FabD">0x9392cc8C422B1e29C1648e0B535c4670B822FabD</a></dd><dt>Treasury wallet</dt><dd><a href="https://elysium.kinetiq.xyz/address/0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a">0xd6E61184696D4A8c08aB0bbFEACfE38b32517d2a</a></dd><dt>Recorded payment</dt><dd><a href="https://elysium.kinetiq.xyz/tx/0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340">Elysium transaction</a></dd><dt>Recorded treasury settlement</dt><dd><a href="https://elysium.kinetiq.xyz/tx/0x77f5b48d75c69785be5bb858731b602c31a9ef36eb10939ee8824730a4278a1e">Elysium transaction</a></dd><dt>Live-run record</dt><dd><a href="https://github.com/jellyswarm/jelly-swarm/blob/main/live-run-0xaab237d9a65760c1a254c83a5d0a03bb01ae832b5eef40806b7769d462025340.yaml">YAML record and API responses</a></dd></dl>` : ""}${links}</main>`;
  const html = template
    .replace(/<title>[^<]*<\/title>/, `<title>${page.title}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${page.description}">`)
    .replace("<body>", `<body><script>document.documentElement.classList.add('js')</script><style>.js .prerender-fallback{display:none}.prerender-fallback{max-width:56rem;margin:3rem auto;padding:1.5rem;font:18px/1.6 system-ui,sans-serif;color:#dff8f3;background:#06191f}.prerender-fallback a{color:#7de3cf}</style>`)
    .replace('<div id="root"></div>', `<div id="root">${content}</div>`);
  await writeFile(join(output, page.file), html);
}

await mkdir(join(output, ".well-known"), { recursive: true });
console.info(`Generated ${pages.length} crawler-readable pages.`);
