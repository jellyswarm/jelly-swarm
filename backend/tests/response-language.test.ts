import { describe, expect, test } from "bun:test";
import { parseResponseLanguage, responseLanguageInstruction } from "../src/services/response-language";

describe("job response language", () => {
  test("keeps English as the default and accepts Simplified Chinese", () => {
    expect(parseResponseLanguage(undefined)).toBe("en");
    expect(parseResponseLanguage("zh-CN")).toBe("zh-CN");
  });

  test("rejects unsupported languages", () => {
    expect(parseResponseLanguage("fr")).toBeNull();
    expect(parseResponseLanguage(5)).toBeNull();
  });

  test("instructs agents to use Simplified Chinese while preserving labels and JSON keys", () => {
    const instruction = responseLanguageInstruction("zh-CN");
    expect(instruction).toContain("Simplified Chinese characters");
    expect(instruction).toContain("JSON keys and enum values in English");
  });
});
