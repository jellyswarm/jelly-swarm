import { describe, expect, test } from "bun:test";
import { keccak256, recoverTypedDataAddress, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { FOLLOW_UP_LIMIT, FOLLOW_UP_LIFETIME_SECONDS, followUpDomain, followUpTypes, parseFollowUpSubmission } from "../src/services/followups";

const valid = {
  client: "0xB64e1dB47748784E9D3fE125aa09D4Edb6163653" as const,
  question: "  Can you explain the second finding?  ",
  nonce: `0x${"ab".repeat(32)}` as `0x${string}`,
  deadline: 1_800_000_000,
  signature: `0x${"cd".repeat(65)}` as `0x${string}`,
};

describe("wallet-authorized job follow-ups", () => {
  test("normalizes a valid question and fixes free follow-up policy", () => {
    expect(parseFollowUpSubmission(valid)).toEqual({ ...valid, question: "Can you explain the second finding?" });
    expect(FOLLOW_UP_LIMIT).toBe(10);
    expect(FOLLOW_UP_LIFETIME_SECONDS).toBe(300);
  });

  test("rejects invalid question, nonce, and signature values", () => {
    expect(parseFollowUpSubmission({ ...valid, question: "  " })).toEqual({ error: "invalid_follow_up_question" });
    expect(parseFollowUpSubmission({ ...valid, nonce: "not-a-nonce" })).toEqual({ error: "invalid_follow_up_nonce" });
    expect(parseFollowUpSubmission({ ...valid, signature: "bad" })).toEqual({ error: "invalid_follow_up_signature" });
  });

  test("uses a versioned JellySwarm typed-data domain", () => {
    expect(followUpDomain(99901)).toEqual({ name: "JellySwarmFollowUp", version: "1", chainId: 99901 });
  });

  test("recovers the wallet that signed a job-bound question", async () => {
    const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
    const domain = followUpDomain(99901);
    const message = {
      jobId: `0x${"22".repeat(32)}` as `0x${string}`,
      client: account.address,
      questionHash: keccak256(toBytes("Can you explain this?")),
      nonce: `0x${"33".repeat(32)}` as `0x${string}`,
      deadline: 1_800_000_000n,
    };
    const signature = await account.signTypedData({ domain, types: followUpTypes, primaryType: "FollowUpQuestion", message });
    const recovered = await recoverTypedDataAddress({ domain, types: followUpTypes, primaryType: "FollowUpQuestion", message, signature });
    expect(recovered).toBe(account.address);
  });
});
