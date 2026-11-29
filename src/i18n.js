// Language support. English is written in the components; Chinese comes from src/i18n/zh.js.
// In Chinese mode a small translator swaps English text and labels for their Chinese entries as React
// renders them, so copy edits stay in one place. People's own content (tasks, answers, findings, IDs)
// is marked translate="no" and never touched.
import zh from "./i18n/zh.js";

const KEY = "jellyswarm-lang";
export const LANGS = { en: "English", zh: "中文" };

function initialLang() {
  try {
    const fromUrl = new URLSearchParams(location.search).get("lang");
    if (fromUrl in LANGS) {
      localStorage.setItem(KEY, fromUrl);
      return fromUrl;
    }
  } catch {}
  try {
    const saved = localStorage.getItem(KEY);
    if (saved in LANGS) return saved;
  } catch {}
  return /^zh\b/i.test(navigator.language || "") ? "zh" : "en";
}

export const lang = typeof window === "undefined" ? "en" : initialLang();
export const isZh = lang === "zh";

const norm = (s) => s.replace(/\s+/g, " ").trim();

/** Translates one piece of English. Returns it unchanged when there is no entry. */
export function t(english) {
  if (!isZh || typeof english !== "string") return english;
  const key = norm(english);
  if (!key) return english;
  const hit = zh.text[key];
  if (hit !== undefined) return hit;
  for (const [re, out] of zh.patterns) {
    const m = key.match(re);
    if (m) return typeof out === "function" ? out(m, t) : key.replace(re, out);
  }
  return english;
}

/** Switches language. A reload keeps every screen, toast and wallet modal consistent. */
export function setLang(next) {
  if (!(next in LANGS) || next === lang) return;
  try {
    localStorage.setItem(KEY, next);
  } catch {}
  const url = new URL(location.href);
  url.searchParams.delete("lang");
  location.replace(url);
}

// ───────────────────────── DOM translator (Chinese only) ─────────────────────────

const ATTRS = ["placeholder", "aria-label", "title", "alt"];
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE", "SVG", "NOSCRIPT"]);
// The nearest translate="…" wins, so translate="yes" can reopen a part of a translate="no" block.
// (RainbowKit wraps the whole app, so its own modal is translated by its locale setting instead.)
const optedOut = (el) => el.closest?.("[translate]")?.getAttribute("translate") === "no";
const skipped = (el) => !el || SKIP_TAGS.has(el.tagName) || optedOut(el);

function translateText(node) {
  const value = node.nodeValue;
  if (!value || !/[A-Za-z]/.test(value) || skipped(node.parentElement)) return;
  const out = t(value);
  if (out === value) return;
  // Keep the spacing React put around the text so neighbouring numbers and icons stay in place.
  const lead = value.match(/^\s*/)[0];
  const trail = value.match(/\s*$/)[0];
  node.nodeValue = lead + out + trail;
}

function translateAttrs(el) {
  if (optedOut(el)) return;
  for (const name of ATTRS) {
    const value = el.getAttribute(name);
    if (value && /[A-Za-z]/.test(value)) {
      const out = t(value);
      if (out !== value) el.setAttribute(name, out);
    }
  }
}

function translateTree(root) {
  if (root.nodeType === Node.TEXT_NODE) return translateText(root);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  translateAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n);
    else translateAttrs(n);
  }
}

/** Starts translating the page into Chinese. Does nothing in English. */
export function installTranslator() {
  document.documentElement.lang = isZh ? "zh-CN" : "en";
  if (!isZh) return;
  translateTree(document.body);
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") translateText(r.target);
      else if (r.type === "attributes") translateAttrs(r.target);
      else r.addedNodes.forEach(translateTree);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  // The tab title is set from code, so translate it whenever it changes.
  const title = () => {
    const out = t(document.title);
    if (out !== document.title) document.title = out;
  };
  title();
  new MutationObserver(title).observe(document.head, { subtree: true, childList: true, characterData: true });
}
