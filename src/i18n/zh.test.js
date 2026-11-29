import { expect, test } from "bun:test";
import zh from "./zh.js";

test("every English string in the site and app has a Chinese entry", () => {
  const run = Bun.spawnSync(["bun", "tools/i18n-extract.mjs", "--missing"], { cwd: `${import.meta.dir}/../..` });
  expect(run.stdout.toString()).toBe("");
  expect(run.exitCode).toBe(0);
});

test("patterns translate text with numbers in it", () => {
  const apply = (s) => {
    for (const [re, out] of zh.patterns) {
      const m = s.match(re);
      if (m) return typeof out === "function" ? out(m, (x) => zh.text[x] ?? x) : s.replace(re, out);
    }
    return s;
  };
  expect(apply("Your price is 3.60 USDC. Review it and pay when you're ready.")).toBe("你的报价为 3.60 USDC。确认无误后即可付款。");
  expect(apply("New job — JellySwarm")).toBe("新任务 — JellySwarm");
  expect(apply("Agent 3: completed")).toBe("智能体 3：已完成");
  expect(apply("Your refund of 70% has been approved and is being sent to your wallet.")).toBe("你 70% 的退款已批准，正在发送到你的钱包。");
});
