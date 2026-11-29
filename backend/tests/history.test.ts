import { describe, expect, test } from "bun:test";
import { verifyTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { HISTORY_PURPOSE, historyDomain, historyTypes, likePattern, parseHistoryRequest, parseWalletSettings } from "../src/services/history";

const now = 1_800_000_000;
const wallet = "0x9392cc8C422B1e29C1648e0B535c4670B822FabD";
const signature: `0x${string}` = `0x${"ab".repeat(65)}`;

describe("task history requests", () => {
  test("accepts a signed request and clamps its options", () => {
    const parsed = parseHistoryRequest({ wallet, deadline: now + 3600, signature, q: "  perps   venues ", limit: 500 }, now);
    expect(parsed).toEqual({ wallet, deadline: now + 3600, signature, q: "perps venues", before: null, limit: 50 });
  });

  test("rejects bad wallets, signatures, expiry and cursors", () => {
    expect(parseHistoryRequest({ wallet: "0x12", deadline: now + 60, signature }, now)).toEqual({ error: "invalid_client_address" });
    expect(parseHistoryRequest({ wallet, deadline: now + 60, signature: "nope" }, now)).toEqual({ error: "invalid_history_signature" });
    expect(parseHistoryRequest({ wallet, deadline: now - 1, signature }, now)).toEqual({ error: "history_signature_expired" });
    expect(parseHistoryRequest({ wallet, deadline: now + 8 * 86_400, signature }, now)).toEqual({ error: "history_signature_expired" });
    expect(parseHistoryRequest({ wallet, deadline: now + 60, signature, before: "not a date" }, now)).toEqual({ error: "invalid_history_cursor" });
  });

  test("escapes search wildcards", () => {
    expect(likePattern("100%_done\\")).toBe("%100\\%\\_done\\\\%");
  });

  test("a signature only unlocks the wallet that made it", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const deadline = BigInt(now + 3600);
    const message = { wallet: owner.address, purpose: HISTORY_PURPOSE, deadline };
    const signed = await owner.signTypedData({ domain: historyDomain(99_901), types: historyTypes, primaryType: "HistoryAccess", message });
    const check = (address: `0x${string}`, chainId = 99_901) =>
      verifyTypedData({ address, domain: historyDomain(chainId), types: historyTypes, primaryType: "HistoryAccess", message: { ...message, wallet: address }, signature: signed });
    expect(await check(owner.address)).toBe(true);
    expect(await check(other.address)).toBe(false);
    expect(await check(owner.address, 1)).toBe(false);
  });
});

describe("wallet settings", () => {
  test("accepts caps or nulls and rounds to cents", () => {
    expect(parseWalletSettings({ perJobCapUsdc: 5.555, dailyBudgetUsdc: null })).toEqual({ perJobCapUsdc: 5.56, dailyBudgetUsdc: null });
    expect(parseWalletSettings({})).toEqual({ perJobCapUsdc: null, dailyBudgetUsdc: null });
  });

  test("rejects anything that is not a sensible cap", () => {
    expect(parseWalletSettings(null)).toBeNull();
    expect(parseWalletSettings([])).toBeNull();
    expect(parseWalletSettings({ perJobCapUsdc: 0 })).toBeNull();
    expect(parseWalletSettings({ perJobCapUsdc: -1 })).toBeNull();
    expect(parseWalletSettings({ dailyBudgetUsdc: "10" })).toBeNull();
    expect(parseWalletSettings({ dailyBudgetUsdc: 2_000_000 })).toBeNull();
  });
});
