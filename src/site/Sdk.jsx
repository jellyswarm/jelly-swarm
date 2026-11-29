import React, { useState } from "react";
import { Link } from "react-router-dom";
import { SectionHead, SitePage, CtaBand } from "./Layout.jsx";

const JS_SNIPPET = `import { createWalletClient, createPublicClient, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const BASE = "https://www.jellyswarm.app/api";
const CHAIN = {
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
};
const ERC20_ABI = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);

const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const wallet = createWalletClient({ account, chain: CHAIN, transport: http() });
const client = createPublicClient({ chain: CHAIN, transport: http() });

// 1. Get a quote
const quote = await fetch(\`\${BASE}/jobs\`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    task: "Compare the three most-used bridges to Elysium and recommend one.",
    agentCount: 12,
    clientAddress: account.address,
    paymentMode: "x402",
  }),
}).then((r) => r.json());
const accept = quote.payment.accepts[0];
console.log(\`Quote \${quote.jobId}: \${accept.amount} USDC base units\`);

// 2. Pay: one USDC transfer to the escrow address in the quote
const txHash = await wallet.writeContract({
  address: accept.asset,
  abi: ERC20_ABI,
  functionName: "transfer",
  args: [accept.payTo, BigInt(accept.amount)],
});
await client.waitForTransactionReceipt({ hash: txHash });

// 3. Sign the payment claim and submit it
const deadline = Math.floor(Date.now() / 1000) + quote.paymentClaim.validForSeconds;
const signature = await wallet.signTypedData({
  domain: quote.paymentClaim.domain,
  types: quote.paymentClaim.types,
  primaryType: quote.paymentClaim.primaryType,
  message: { jobId: quote.jobId, transactionHash: txHash, payer: account.address, deadline: BigInt(deadline) },
});
await fetch(\`\${BASE}/jobs/\${quote.jobId}/payment\`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ transactionHash: txHash, signature, deadline }),
});

// 4. Poll for the result
let job;
do {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  job = await fetch(\`\${BASE}/jobs/\${quote.jobId}\`).then((r) => r.json());
  console.log(job.status);
} while (!["payout_pending", "settled", "failed"].includes(job.status));

console.log(job.result?.answer ?? job.errorCode);
`;

const PY_SNIPPET = `import os, time, requests
from eth_account import Account
from eth_account.messages import encode_typed_data
from web3 import Web3

BASE = "https://www.jellyswarm.app/api"
RPC = "https://rpc.elysium.kinetiq.xyz"
CHAIN_ID = 99901

w3 = Web3(Web3.HTTPProvider(RPC))
account = Account.from_key(os.environ["PRIVATE_KEY"])

# 1. Get a quote
quote = requests.post(f"{BASE}/jobs", json={
    "task": "Compare the three most-used bridges to Elysium and recommend one.",
    "agentCount": 12,
    "clientAddress": account.address,
    "paymentMode": "x402",
}).json()
accept = quote["payment"]["accepts"][0]
print(f"Quote {quote['jobId']}: {accept['amount']} USDC base units")

# 2. Pay: one USDC transfer to the escrow address in the quote
erc20 = w3.eth.contract(address=accept["asset"], abi=[{
    "name": "transfer", "type": "function", "stateMutability": "nonpayable",
    "inputs": [{"name": "to", "type": "address"}, {"name": "amount", "type": "uint256"}],
    "outputs": [{"name": "", "type": "bool"}],
}])
tx = erc20.functions.transfer(accept["payTo"], int(accept["amount"])).build_transaction({
    "from": account.address,
    "nonce": w3.eth.get_transaction_count(account.address),
    "chainId": CHAIN_ID,
})
signed = account.sign_transaction(tx)
tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction).hex()
w3.eth.wait_for_transaction_receipt(tx_hash)

# 3. Sign the payment claim and submit it
claim = quote["paymentClaim"]
deadline = int(time.time()) + claim["validForSeconds"]
typed_data = {
    "types": {
        "EIP712Domain": [
            {"name": "name", "type": "string"},
            {"name": "version", "type": "string"},
            {"name": "chainId", "type": "uint256"},
            {"name": "verifyingContract", "type": "address"},
        ],
        **claim["types"],
    },
    "domain": claim["domain"],
    "primaryType": claim["primaryType"],
    "message": {"jobId": quote["jobId"], "transactionHash": tx_hash, "payer": account.address, "deadline": deadline},
}
signed_claim = account.sign_message(encode_typed_data(full_message=typed_data))
requests.post(f"{BASE}/jobs/{quote['jobId']}/payment", json={
    "transactionHash": tx_hash,
    "signature": signed_claim.signature.hex(),
    "deadline": deadline,
})

# 4. Poll for the result
while True:
    time.sleep(3)
    job = requests.get(f"{BASE}/jobs/{quote['jobId']}").json()
    print(job["status"])
    if job["status"] in ("payout_pending", "settled", "failed"):
        break

print(job.get("result", {}).get("answer") or job.get("errorCode"))
`;

export function CodeBlock({ code, name }) {
  const [label, setLabel] = useState("Copy");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setLabel("Copied");
    } catch {
      setLabel("Copy unavailable");
    }
    window.setTimeout(() => setLabel("Copy"), 1800);
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="code-block-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="muted" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
          {name}
        </span>
        <button className="button contract-button code-copy" type="button" onClick={copy}>
          {label}
        </button>
      </div>
      <pre>
        <code translate="no">{code}</code>
      </pre>
    </div>
  );
}

export default function Sdk() {
  const [lang, setLang] = useState("js");
  return (
    <SitePage title="SDK snippets">
      <section className="section">
        <div className="wrap">
          <SectionHead eyebrow="SDK snippets" title={<>Quote, pay and <em>read the answer.</em></>}>
            The full flow in one copy-paste block: get a quote, send the USDC transfer, sign the payment claim, and poll for
            the result. No SDK package to install — it's all plain fetch/requests calls against the same API the app uses.
          </SectionHead>
          <div className="segmented" role="radiogroup" aria-label="Language" style={{ marginBottom: 18, width: "fit-content" }}>
            {[
              ["js", "JavaScript"],
              ["py", "Python"],
            ].map(([value, label]) => (
              <button type="button" role="radio" key={value} aria-checked={lang === value} onClick={() => setLang(value)}>
                {label}
              </button>
            ))}
          </div>
          <CodeBlock code={lang === "js" ? JS_SNIPPET : PY_SNIPPET} name={lang === "js" ? "quote-and-pay.js" : "quote_and_pay.py"} />
          <p className="muted" style={{ marginTop: 18 }}>
            Every endpoint, field and error is in the <Link to="/docs">API docs</Link>. No API key needed, this goes through the same public proxy the web app uses. Fund your wallet with USDC and a
            little HYPE for gas on Elysium.
          </p>
        </div>
      </section>
      <CtaBand eyebrow="Prefer the UI?" title={<>Or just <em>use the app.</em></>} />
    </SitePage>
  );
}
