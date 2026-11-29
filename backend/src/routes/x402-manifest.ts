import { Router } from "express";
import { getChainConfig, getPaymentConfig } from "../services/chain";
import { JOB_REQUEST_SCHEMA, SERVICE_DESCRIPTION, bazaarExtension, publicAppUrl, serviceResource } from "../services/discovery";

export const x402ManifestRouter = Router();

// Public, unauthenticated discovery manifest for x402-aware crawlers and agents (e.g. the x402 Bazaar).
// Lets another agent find JellySwarm, see the price, and pay itself without reading any docs first.
x402ManifestRouter.get("/", (_req, res) => {
  let payment;
  try {
    payment = getPaymentConfig();
  } catch {
    return res.status(503).json({ error: "payment_config_missing" });
  }
  const chain = getChainConfig();
  const base = publicAppUrl();
  res.setHeader("cache-control", "public, max-age=300");
  res.json({
    x402Version: 1,
    name: "JellySwarm",
    description: SERVICE_DESCRIPTION,
    resources: [
      {
        resource: serviceResource().url,
        method: "POST",
        metadata: serviceResource(),
        scheme: "exact-transfer",
        network: `eip155:${chain.id}`,
        asset: payment.usdc,
        assetSymbol: "USDC",
        assetDecimals: 6,
        payTo: payment.escrow,
        pricing: {
          pricePerAgentBaseUnits: payment.pricePerAgentBaseUnits.toString(),
          minAgents: 1,
          maxAgents: 247,
          formula: "amount = pricePerAgentBaseUnits * agentCount",
        },
        requestSchema: JOB_REQUEST_SCHEMA,
        extensions: { bazaar: bazaarExtension() },
        flow: [
          `POST ${base}/api/jobs returns 402 with the exact amount, payTo and an EIP-712 PaymentClaim to sign.`,
          "Send that USDC amount to payTo on Elysium (gas in HYPE).",
          `POST ${base}/api/jobs/{jobId}/payment with { transactionHash, signature, deadline }.`,
          `GET ${base}/api/jobs/{jobId} until status is payout_pending, settled or failed; the answer is result.answer.`,
        ],
      },
    ],
    docs: `${base}/docs`,
    sdk: `${base}/sdk`,
  });
});
