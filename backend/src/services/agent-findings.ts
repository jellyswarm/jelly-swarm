export const AGENT_CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export type AgentConfidence = (typeof AGENT_CONFIDENCE_LEVELS)[number];

export type AgentFinding = {
  finding: string;
  confidence: AgentConfidence;
};

/** Parse the agent's structured finding. Unparseable output is conservatively flagged low. */
export function parseAgentFinding(reply: string): AgentFinding {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(reply.slice(start, end + 1)) as { finding?: unknown; confidence?: unknown };
      const finding = typeof parsed.finding === "string" ? parsed.finding.trim() : "";
      const confidence = typeof parsed.confidence === "string" ? parsed.confidence.trim().toLowerCase() : "";
      if (finding && AGENT_CONFIDENCE_LEVELS.includes(confidence as AgentConfidence)) {
        return { finding, confidence: confidence as AgentConfidence };
      }
    } catch {
      // Fall through to the conservative fallback below.
    }
  }
  return { finding: reply.trim(), confidence: "low" };
}
