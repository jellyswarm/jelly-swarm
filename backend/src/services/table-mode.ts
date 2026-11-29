// Structured table mode: the client sends a list of items and the columns it wants filled in.
// Agents research the items independently; synthesis merges their work into one row per item.

export type TableSpec = { items: string[]; columns: string[] };
export type TableResult = { columns: string[]; rows: Array<{ item: string; cells: string[] }>; notes: string };

export const TABLE_LIMITS = { maxItems: 40, maxColumns: 8, maxItemLength: 200, maxColumnLength: 60, maxCellLength: 400 };

const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** Validates the optional `table` field of POST /jobs. Returns null when table mode is not requested. */
export function parseTableSpec(input: unknown): { spec: TableSpec } | { error: string } | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== "object" || Array.isArray(input)) return { error: "invalid_table" };
  const { items, columns } = input as { items?: unknown; columns?: unknown };
  if (!Array.isArray(items) || !Array.isArray(columns)) return { error: "invalid_table" };

  const cleanItems = items.map(clean).filter(Boolean);
  const cleanColumns = columns.map(clean).filter(Boolean);
  const unique = (list: string[]) => new Set(list.map((value) => value.toLowerCase())).size === list.length;

  if (
    cleanItems.length < 1 || cleanItems.length > TABLE_LIMITS.maxItems || cleanItems.length !== items.length ||
    cleanItems.some((item) => item.length > TABLE_LIMITS.maxItemLength) || !unique(cleanItems)
  ) {
    return { error: "invalid_table_items" };
  }
  if (
    cleanColumns.length < 1 || cleanColumns.length > TABLE_LIMITS.maxColumns || cleanColumns.length !== columns.length ||
    cleanColumns.some((column) => column.length > TABLE_LIMITS.maxColumnLength) || !unique(cleanColumns)
  ) {
    return { error: "invalid_table_columns" };
  }
  return { spec: { items: cleanItems, columns: cleanColumns } };
}

export function agentTablePrompt(spec: TableSpec): string {
  return [
    "This job is in table mode. Fill in the table below for the user's task.",
    `Rows (keep this order): ${JSON.stringify(spec.items)}`,
    `Columns: ${JSON.stringify(spec.columns)}`,
    `Put a Markdown table whose first column is "Item" followed by those columns, one row per item, in the finding field of the required confidence JSON response.`,
    `Keep each cell short. Write "unknown" when you are not confident. After the table, add at most three short notes on uncertainty.`,
  ].join("\n");
}

export function synthesisTablePrompt(spec: TableSpec, includesPerspectives = false): string {
  return [
    "Merge the independent agents' tables into one table.",
    ...(includesPerspectives ? ["Some input records include a perspective label. Consider how those lenses affect the findings and preserve meaningful differences in the notes."] : []),
    `Rows, in this exact order: ${JSON.stringify(spec.items)}`,
    `Columns, in this exact order: ${JSON.stringify(spec.columns)}`,
    "For each cell, use the view most agents support. When agents clearly disagree, give the main view and the alternative briefly.",
    `Write "unknown" when no agent supports a value. Do not add unsupported claims.`,
    `Reply with JSON only, no prose and no code fences: {"rows":[{"item":"<row>","cells":["<one string per column>"]}],"notes":"<at most three sentences on disagreements or uncertainty>"}`,
  ].join("\n");
}

/** Parses the synthesis reply into a table that exactly matches the requested rows and columns. */
export function parseTableResult(text: string, spec: TableSpec): TableResult | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const rawRows = (parsed as { rows?: unknown })?.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0) return null;

  const byItem = new Map<string, unknown[]>();
  rawRows.forEach((row) => {
    const item = clean((row as { item?: unknown })?.item).toLowerCase();
    const cells = (row as { cells?: unknown })?.cells;
    if (item && Array.isArray(cells) && !byItem.has(item)) byItem.set(item, cells);
  });
  const cell = (value: unknown) => {
    const text = typeof value === "number" || typeof value === "boolean" ? String(value) : clean(value);
    return (text || "unknown").slice(0, TABLE_LIMITS.maxCellLength);
  };
  let matched = 0;
  const rows = spec.items.map((item, index) => {
    let cells = byItem.get(item.toLowerCase());
    if (cells) matched++;
    // Fall back to position when the model rewrote the row label slightly.
    if (!cells && rawRows.length === spec.items.length) {
      const positional = (rawRows[index] as { cells?: unknown })?.cells;
      if (Array.isArray(positional)) {
        cells = positional;
        matched++;
      }
    }
    return { item, cells: spec.columns.map((_, column) => cell(cells?.[column])) };
  });
  if (matched === 0) return null;
  return { columns: spec.columns, rows, notes: clean((parsed as { notes?: unknown })?.notes).slice(0, 1_000) };
}

const escapeCell = (value: string) => value.replace(/\|/g, "\\|");

/** A Markdown version of the table, stored as the job's `answer` so every existing reader still works. */
export function tableToMarkdown(table: TableResult): string {
  const header = `| Item | ${table.columns.map(escapeCell).join(" | ")} |`;
  const divider = `|${" --- |".repeat(table.columns.length + 1)}`;
  const body = table.rows.map((row) => `| ${escapeCell(row.item)} | ${row.cells.map(escapeCell).join(" | ")} |`);
  return [header, divider, ...body, ...(table.notes ? ["", table.notes] : [])].join("\n");
}
