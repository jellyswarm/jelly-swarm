import { describe, expect, test } from "bun:test";
import { PERSPECTIVES, parsePerspectiveMode, perspectiveForAgent, perspectiveInstruction, perspectiveModeError } from "../src/services/perspectives";

describe("agent perspectives", () => {
  test("keeps the default mode when the option is omitted and rejects unknown modes", () => {
    expect(parsePerspectiveMode(undefined)).toBeNull();
    expect(parsePerspectiveMode("diverse")).toBe("diverse");
    expect(parsePerspectiveMode("anything-goes")).toBeUndefined();
  });

  test("distributes all viewpoints evenly in a stable sequence", () => {
    expect([1, 2, 3, 4, 5, 6].map((number) => perspectiveForAgent("diverse", number))).toEqual([
      "investor", "skeptic", "user", "investor", "skeptic", "user",
    ]);
    expect(PERSPECTIVES).toHaveLength(3);
    expect(perspectiveForAgent(null, 1)).toBeNull();
    expect(perspectiveForAgent("diverse", 0)).toBeNull();
  });

  test("provides bounded instructions for each built-in viewpoint", () => {
    for (const perspective of PERSPECTIVES) {
      expect(perspectiveInstruction(perspective).length).toBeGreaterThan(30);
    }
    expect(perspectiveInstruction(null)).toBe("");
  });

  test("requires enough agents to represent all configured perspectives", () => {
    expect(perspectiveModeError("diverse", 2)).toBe("perspectives_require_three_agents");
    expect(perspectiveModeError("diverse", 3)).toBeNull();
    expect(perspectiveModeError(null, 1)).toBeNull();
  });
});
