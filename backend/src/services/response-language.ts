export const RESPONSE_LANGUAGES = ["en", "zh-CN"] as const;
export type ResponseLanguage = (typeof RESPONSE_LANGUAGES)[number];

export function parseResponseLanguage(input: unknown): ResponseLanguage | null {
  if (input === undefined || input === null) return "en";
  return RESPONSE_LANGUAGES.includes(input as ResponseLanguage) ? input as ResponseLanguage : null;
}

export function responseLanguageInstruction(language: ResponseLanguage): string {
  if (language === "zh-CN") {
    return "Write all user-facing findings and answer prose in Mandarin Chinese using Simplified Chinese characters. Preserve proper nouns, code, URLs, and user-provided item names and table column labels as entered. Keep required JSON keys and enum values in English.";
  }
  return "Write all user-facing findings and answer prose in English. Preserve proper nouns, code, URLs, and user-provided labels as entered.";
}
