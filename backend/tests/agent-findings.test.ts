import { describe, expect, test } from "bun:test";
import { parseAgentFinding } from "../src/services/agent-findings";

describe("agent confidence findings", () => {
  test("parses a structured finding and confidence", () => {
    expect(parseAgentFinding('{"confidence":"high","finding":"Supported by several sources."}')).toEqual({
      confidence: "high",
      finding: "Supported by several sources.",
    });
  });

  test("accepts fenced JSON and normalizes confidence casing", () => {
    expect(parseAgentFinding('```json\n{"confidence":"MEDIUM","finding":"Some uncertainty."}\n```')).toEqual({
      confidence: "medium",
      finding: "Some uncertainty.",
    });
  });

  test("flags missing or invalid confidence conservatively", () => {
    expect(parseAgentFinding("A plain-text answer.")).toEqual({ confidence: "low", finding: "A plain-text answer." });
    expect(parseAgentFinding('{"confidence":"certain","finding":"A claim."}')).toEqual({ confidence: "low", finding: '{"confidence":"certain","finding":"A claim."}' });
  });
});
