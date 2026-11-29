import React from "react";
import { LANGS, lang, setLang } from "./i18n.js";

/** One button that flips between English and Chinese. */
export default function LangToggle({ className = "" }) {
  const next = lang === "zh" ? "en" : "zh";
  return (
    <button
      type="button"
      className={`lang-toggle ${className}`.trim()}
      lang={next === "zh" ? "zh-CN" : "en"}
      aria-label={next === "zh" ? "切换到中文" : "Switch to English"}
      title={next === "zh" ? "切换到中文" : "Switch to English"}
      translate="no"
      onClick={() => setLang(next)}
    >
      <span aria-hidden="true" className="lang-globe">文</span>
      {next === "zh" ? LANGS.zh : "EN"}
    </button>
  );
}
