export const PERSPECTIVES = ["investor", "skeptic", "user"] as const;
export type Perspective = (typeof PERSPECTIVES)[number];
export type PerspectiveMode = "diverse" | null;

const instructions: Record<Perspective, string> = {
  investor: "Analyze the project's adoption, incentives, economic sustainability, value drivers, and downside risks. Avoid price predictions and distinguish evidence from assumptions.",
  skeptic: "Stress-test the main claims. Look for counter-evidence, weak assumptions, failure modes, and missing information. Be fair: do not dismiss a claim without reason.",
  user: "Assess the project from a practical user's point of view: usability, onboarding, reliability, usefulness, costs, and likely sources of friction.",
};

/** Missing means the default independent-agent mode; other values must be recognized explicitly. */
export function parsePerspectiveMode(value: unknown): PerspectiveMode | undefined {
  if (value === undefined || value === null) return null;
  return value === "diverse" ? "diverse" : undefined;
}

export function perspectiveForAgent(mode: PerspectiveMode, agentNumber: number): Perspective | null {
  if (mode !== "diverse" || !Number.isInteger(agentNumber) || agentNumber < 1) return null;
  return PERSPECTIVES[(agentNumber - 1) % PERSPECTIVES.length];
}

export function perspectiveModeError(mode: PerspectiveMode, agentCount: number): "perspectives_require_three_agents" | null {
  return mode === "diverse" && agentCount < PERSPECTIVES.length ? "perspectives_require_three_agents" : null;
}

export function perspectiveInstruction(perspective: Perspective | null): string {
  return perspective ? `Your assigned analysis perspective is ${perspective}. ${instructions[perspective]}` : "";
}
