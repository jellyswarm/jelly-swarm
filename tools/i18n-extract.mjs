// Lists the user-facing English strings in the site and app, so the Chinese dictionary can be checked for gaps.
// Usage: bun tools/i18n-extract.mjs [--missing]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "../backend/node_modules/typescript/lib/typescript.js";

const ROOTS = ["src/site", "src/app", "src/main.jsx"];
const SKIP_ATTRS = new Set(["className", "style", "key", "to", "href", "src", "id", "type", "role", "htmlFor", "rel", "target", "inputMode", "autoComplete", "name", "data-s", "data-tour", "viewBox", "d", "fill", "stroke"]);
const files = [];
const walk = (p) => (statSync(p).isDirectory() ? readdirSync(p).forEach((f) => walk(join(p, f))) : /\.(jsx?|mjs)$/.test(p) && !/\.test\./.test(p) && files.push(p));
ROOTS.forEach(walk);

export const norm = (s) => s.replace(/\s+/g, " ").trim();
const looksLikeText = (s, jsx) =>
  /[A-Za-z]{2,}/.test(s) &&
  !/^(?:var\(|rgb|#|\.|\[|<|https?:|\/|import[\s{])/.test(s) &&
  (jsx || /^[A-Z][a-z]+(?: [A-Za-z]+)*[.?!…]?$/.test(s) || (/\s/.test(s) && !/^(?:[a-z-]+\s)*[a-z-]+$/.test(s)));

const found = new Map();
const add = (s, file, jsx = false) => {
  const v = norm(s);
  if (v && looksLikeText(v, jsx) && !found.has(v)) found.set(v, file);
};
for (const file of files) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxAttribute(node) && SKIP_ATTRS.has(node.name.getText())) return;
    if (ts.isCallExpression(node) && /^(?:document\.querySelector|querySelector|getElementById|localStorage|sessionStorage|console|matchMedia|addEventListener|removeEventListener|classList)/.test(node.expression.getText().replace(/^.*?\b(?=document|querySelector|getElementById|localStorage|sessionStorage|console|matchMedia|addEventListener|removeEventListener|classList)/, ""))) return;
    if (ts.isJsxText(node)) add(node.getText(), file, true);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node.text, file);
    else if (ts.isTemplateExpression(node)) {
      let s = node.head.text;
      node.templateSpans.forEach((span) => (s += "{}" + span.literal.text));
      add(s, file);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

let list = [...found.keys()];
if (process.argv.includes("--missing")) {
  const { default: zh } = await import("../src/i18n/zh.js");
  const keys = new Set(Object.keys(zh.text));
  list = list.filter((s) => !keys.has(s) && !zh.patterns.some(([re]) => re.test(s.replace(/\{\}/g, "1"))) && !zh.ignore.includes(s) && !(zh.ignorePatterns || []).some((re) => re.test(s)));
}
for (const s of list) console.log(`${found.get(s)}\t${s}`);
console.error(`${list.length} strings`);
if (process.argv.includes("--missing") && list.length) process.exit(1);
