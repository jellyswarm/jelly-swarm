import { Router } from "express";
import { getChainConfig, getPaymentConfig } from "../services/chain";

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
  res.json({
    x402Version: 1,
    name: "JellySwarm",
    description: "Give one task to up to 247 independent AI agents; a synthesis step returns one answer.",
    resources: [
      {
        resource: "/api/jobs",
        method: "POST",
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
        requestSchema: {
          type: "object",
          required: ["task", "agentCount", "clientAddress"],
          properties: {
            task: { type: "string", minLength: 3, maxLength: 12_000 },
            agentCount: { type: "integer", minimum: 1, maximum: 247 },
            clientAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
            paymentMode: { type: "string", enum: ["x402", "direct"], default: "x402" },
          },
        },
      },
    ],
    docs: "https://www.jellyswarm.app/sdk",
  });
});
