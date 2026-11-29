import { describe, expect, test } from "bun:test";
import { TASK_TEMPLATES } from "./taskTemplates.js";

describe("job task templates", () => {
  test("includes the requested starter tasks", () => {
    expect(TASK_TEMPLATES.map((template) => template.id)).toEqual([
      "token-research",
      "compare-options",
      "fact-check",
      "topic-research",
      "comparison-table",
    ]);
  });

  test("comparison templates provide valid assignment or table inputs", () => {
    for (const template of TASK_TEMPLATES) {
      expect(template.task.length).toBeGreaterThan(3);
      if (template.format === "items") expect(template.workItems.length).toBeGreaterThan(1);
      if (template.format === "table") {
        expect(template.tableItems.length).toBeGreaterThan(0);
        expect(template.columns.length).toBeGreaterThan(0);
      }
    }
  });
});
