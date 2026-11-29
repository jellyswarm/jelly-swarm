// Discovery metadata in the x402 Bazaar extension format (coinbase/x402 specs/extensions/bazaar.md).
// It goes into every 402 quote and the /.well-known/x402 manifest, so x402 crawlers and agents can see
// what JellySwarm does, what to send and what comes back, without reading the docs first.
//
// Note: the Coinbase Bazaar catalogs a service when a payment settles through its facilitator. JellySwarm
// settles its own direct USDC transfer on Elysium, so this makes us ready and readable, not auto-listed.

export const publicAppUrl = () => (process.env.PUBLIC_APP_URL ?? "https://www.jellyswarm.app").replace(/\/+$/, "");

export const SERVICE_DESCRIPTION =
  "Give one task to up to 247 independent AI agents; a synthesis step returns one answer. Paid once in USDC on Elysium, 0.30 USDC per agent.";

export function serviceResource() {
  const base = publicAppUrl();
  return {
    url: `${base}/api/jobs`,
    description: SERVICE_DESCRIPTION,
    mimeType: "application/json",
    serviceName: "JellySwarm",
    tags: ["ai-agents", "research", "multi-agent", "synthesis", "elysium"],
    iconUrl: `${base}/media/brand-pfp.png`,
  };
}

export const JOB_REQUEST_SCHEMA = {
  type: "object",
  required: ["task", "agentCount", "clientAddress"],
  properties: {
    task: { type: "string", minLength: 3, maxLength: 12_000, description: "The question or job for the swarm." },
    agentCount: { type: "integer", minimum: 1, maximum: 247, description: "How many independent agents. 0.30 USDC each." },
    clientAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "The wallet that will pay and sign the payment claim." },
    paymentMode: { type: "string", enum: ["x402", "direct"], default: "x402" },
    responseLanguage: { type: "string", enum: ["en", "zh-CN"], default: "en" },
    perspectiveMode: { type: "string", enum: ["diverse"], description: "Optional: rotates agents through investor, skeptic, and user analysis perspectives. Requires at least 3 agents." },
    items: {
      type: "array",
      items: { type: "string", maxLength: 2_000 },
      description: "Optional: exactly agentCount rows, one agent per row instead of independent duplicates.",
    },
    table: {
      type: "object",
      description: "Optional: ask for a table instead of a written answer.",
      properties: {
        items: { type: "array", items: { type: "string", maxLength: 200 }, minItems: 1, maxItems: 40 },
        columns: { type: "array", items: { type: "string", maxLength: 60 }, minItems: 1, maxItems: 8 },
      },
      required: ["items", "columns"],
    },
  },
} as const;

export const EXAMPLE_REQUEST = {
  task: "Compare the three most-used bridges to Elysium and recommend one.",
  agentCount: 12,
  clientAddress: "0x2241D50BfE090BEb20a2521bdaf351C42446D73c",
  paymentMode: "x402",
};

const EXAMPLE_RESULT = {
  id: "0x3f…c2",
  status: "settled",
  agentCount: 12,
  result: {
    answer: "Recommendation: Bridge B, for lower fees and faster finality. Three agents flagged its shorter track record.",
    successfulAgentCount: 12,
    failedAgentCount: 0,
    agentFindings: ["…"],
    agentConfidences: ["high"],
  },
};

/** The `bazaar` extension: `info` describes the call, `schema` validates `info` (JSON Schema 2020-12, no external refs). */
export function bazaarExtension() {
  return {
    info: {
      input: { type: "http", method: "POST", bodyType: "json", body: EXAMPLE_REQUEST },
      output: { type: "json", example: EXAMPLE_RESULT },
    },
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        input: {
          type: "object",
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", enum: ["POST"] },
            bodyType: { type: "string", enum: ["json"] },
            body: JOB_REQUEST_SCHEMA,
          },
          required: ["type", "method", "bodyType", "body"],
          additionalProperties: false,
        },
        output: {
          type: "object",
          properties: { type: { type: "string" }, example: { type: "object" } },
          required: ["type"],
        },
      },
      required: ["input"],
    },
  };
}
