import { expect, test } from "bun:test";

// The export helpers on the job page: Markdown tables to CSV, and the downloadable Markdown report.
const { markdownTables, reportMarkdown } = await import("./Job.jsx");

test("finds every Markdown table in an answer", () => {
  const answer = "Intro\n\n| Rank | Venue |\n|---:|---|\n| 1 | A \\| B |\n| 2 | C |\n\nMiddle\n\n| X |\n| --- |\n| y |";
  expect(markdownTables(answer)).toEqual([
    { head: ["Rank", "Venue"], rows: [["1", "A | B"], ["2", "C"]] },
    { head: ["X"], rows: [["y"]] },
  ]);
  expect(markdownTables("no tables here")).toEqual([]);
});

test("builds a Markdown report with the answer and findings", () => {
  const md = reportMarkdown({
    id: "0xabc",
    task: "Compare bridges",
    agentCount: 2,
    amountBaseUnits: "600000",
    createdAt: "2026-11-29T10:00:00.000Z",
    result: { answer: "Use B.", successfulAgentCount: 2, agentFindings: ["B is cheaper", "B is faster"], agentConfidences: ["high", "low"] },
  });
  expect(md).toContain("**Task:** Compare bridges");
  expect(md).toContain("- Paid: 0.60 USDC on Elysium");
  expect(md).toContain("## Answer\n\nUse B.");
  expect(md).toContain("### Agent 2 (low confidence)\n\nB is faster");
  expect(md).toContain("https://www.jellyswarm.app/app/job/0xabc");
});
