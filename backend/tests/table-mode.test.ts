import { describe, expect, test } from "bun:test";
import { parseTableResult, parseTableSpec, tableToMarkdown } from "../src/services/table-mode";

const spec = { items: ["Arbitrum", "Base"], columns: ["TVL", "Launch year"] };

describe("table mode", () => {
  test("no table field means a written answer", () => {
    expect(parseTableSpec(undefined)).toBeNull();
  });

  test("validates items and columns", () => {
    expect(parseTableSpec({ items: [" Arbitrum ", "Base"], columns: ["TVL", "Launch year"] })).toEqual({ spec });
    expect(parseTableSpec({ items: [], columns: ["TVL"] })).toEqual({ error: "invalid_table_items" });
    expect(parseTableSpec({ items: ["a", "A"], columns: ["TVL"] })).toEqual({ error: "invalid_table_items" });
    expect(parseTableSpec({ items: ["a", ""], columns: ["TVL"] })).toEqual({ error: "invalid_table_items" });
    expect(parseTableSpec({ items: Array.from({ length: 41 }, (_, i) => `i${i}`), columns: ["x"] })).toEqual({ error: "invalid_table_items" });
    expect(parseTableSpec({ items: ["a"], columns: Array.from({ length: 9 }, (_, i) => `c${i}`) })).toEqual({ error: "invalid_table_columns" });
    expect(parseTableSpec({ items: "a", columns: ["x"] })).toEqual({ error: "invalid_table" });
  });

  test("parses synthesis JSON into the requested shape", () => {
    const reply = '```json\n{"rows":[{"item":"base","cells":["$3B",2023,"extra"]},{"item":"Arbitrum","cells":["$2B"]}],"notes":"TVL varies by source."}\n```';
    const table = parseTableResult(reply, spec);
    expect(table).toEqual({
      columns: ["TVL", "Launch year"],
      rows: [
        { item: "Arbitrum", cells: ["$2B", "unknown"] },
        { item: "Base", cells: ["$3B", "2023"] },
      ],
      notes: "TVL varies by source.",
    });
    expect(tableToMarkdown(table!)).toBe(
      "| Item | TVL | Launch year |\n| --- | --- | --- |\n| Arbitrum | $2B | unknown |\n| Base | $3B | 2023 |\n\nTVL varies by source.",
    );
  });

  test("rejects replies that are not a table", () => {
    expect(parseTableResult("Sorry, I can't.", spec)).toBeNull();
    expect(parseTableResult('{"rows":[]}', spec)).toBeNull();
    expect(parseTableResult('{"rows":[{"item":"Solana","cells":["x"]}]}', spec)).toBeNull();
  });
});
