import { isHash } from "viem";

export const FOLLOW_UP_LIMIT = 10;
export const FOLLOW_UP_QUESTION_MAX_LENGTH = 2_000;
export const FOLLOW_UP_LIFETIME_SECONDS = 5 * 60;
export const followUpTypes = {
  FollowUpQuestion: [
    { name: "jobId", type: "bytes32" },
    { name: "client", type: "address" },
    { name: "questionHash", type: "bytes32" },
    { name: "nonce", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const followUpDomain = (chainId: number) => ({ name: "JellySwarmFollowUp", version: "1", chainId });

export type FollowUpSubmission = {
  client: `0x${string}`;
  question: string;
  nonce: `0x${string}`;
  deadline: number;
  signature: `0x${string}`;
};

export function parseFollowUpSubmission(body: unknown): FollowUpSubmission | { error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const client = input.client;
  const question = typeof input.question === "string" ? input.question.replace(/\s+/g, " ").trim() : "";
  const nonce = input.nonce;
  const deadline = input.deadline;
  const signature = input.signature;
  if (typeof client !== "string" || !/^0x[\da-fA-F]{40}$/.test(client)) return { error: "invalid_client_address" };
  if (!question || question.length > FOLLOW_UP_QUESTION_MAX_LENGTH) return { error: "invalid_follow_up_question" };
  if (typeof nonce !== "string" || !isHash(nonce)) return { error: "invalid_follow_up_nonce" };
  if (typeof signature !== "string" || !/^0x(?:[\da-fA-F]{2}){1,2048}$/.test(signature)) return { error: "invalid_follow_up_signature" };
  if (!Number.isSafeInteger(deadline)) return { error: "invalid_follow_up_signature" };
  return { client: client as `0x${string}`, question, nonce: nonce as `0x${string}`, deadline: deadline as number, signature: signature as `0x${string}` };
}
