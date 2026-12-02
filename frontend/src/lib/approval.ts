import { maxUint160, maxUint256, type Address, type PublicClient } from "viem";

import { erc20Abi } from "@/abi/erc20";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { permit2Abi } from "@/abi/permit2";
import type { DeadlineChoice } from "@/lib/deadline";
import { isNetworkFailure } from "@/lib/errors";

/** uint48 is the type of the Permit2 expiration. Its maximum means "never expires", which the contract rejects. */
export const UINT48_MAX = 2n ** 48n - 1n;

/**
 * The longest expiration this app will request, counted from the moment of review.
 * This is an app policy, not a contract rule. The contract only forbids a past time and the uint48 maximum.
 * A bound keeps every approval clearly finite, so an expiry far in the future cannot slip through.
 */
export const MAX_APPROVAL_SECONDS = 365n * 24n * 60n * 60n;

export const APPROVAL_PRESETS: readonly { minutes: number; label: string }[] = [
  { minutes: 24 * 60, label: "1 day" },
  { minutes: 7 * 24 * 60, label: "7 days" },
  { minutes: 30 * 24 * 60, label: "30 days" },
  { minutes: 90 * 24 * 60, label: "90 days" },
  { minutes: 365 * 24 * 60, label: "365 days (the maximum)" },
];

export const DEFAULT_APPROVAL_EXPIRATION: DeadlineChoice = { kind: "preset", minutes: 30 * 24 * 60 };

/**
 * Everything MandateManager's approveToken and revokeTokenApproval touch, read directly.
 * approveToken sets two layers: the ERC-20 allowance from the manager to Permit2, and the Permit2
 * allowance from the manager to PositionManager. revokeTokenApproval clears both.
 */
export type ApprovalFacts = {
  address: Address;
  hasCode: boolean;
  symbol: string | null;
  decimals: number | null;
  /** MandateManager.tokenApproved(token). */
  tokenApproved: boolean | null;
  /** token.allowance(manager, permit2). */
  erc20Allowance: bigint | null;
  /** permit2.allowance(manager, token, positionManager). Null when any part could not be read. */
  permit2: { amount: bigint; expiration: number } | null;
};

function valueOrNull<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

export async function fetchApprovalFacts(
  client: PublicClient,
  contracts: { manager: Address; permit2: Address; positionManager: Address },
  token: Address,
): Promise<ApprovalFacts> {
  const { manager, permit2, positionManager } = contracts;
  const code = await client.getCode({ address: token });
  const hasCode = Boolean(code) && code !== "0x";

  const results = await Promise.allSettled([
    client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "tokenApproved", args: [token] }),
    hasCode
      ? client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [manager, permit2] })
      : Promise.resolve(null),
    client.readContract({ address: permit2, abi: permit2Abi, functionName: "allowance", args: [manager, token, positionManager] }),
    hasCode ? client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }) : Promise.resolve(null),
    hasCode ? client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }) : Promise.resolve(null),
  ]);

  // A dead node must not look like "not approved". Anything else (a token without symbol()) is just missing data.
  for (const result of results) {
    if (result.status === "rejected" && isNetworkFailure(result.reason)) throw result.reason;
  }

  const permit = valueOrNull(results[2]);

  return {
    address: token,
    hasCode,
    tokenApproved: valueOrNull(results[0]),
    erc20Allowance: valueOrNull(results[1]),
    permit2: permit ? { amount: permit[0], expiration: Number(permit[1]) } : null,
    symbol: valueOrNull(results[3]),
    decimals: valueOrNull(results[4]),
  };
}

/** What reading the chain after approveToken must show. Returns the mismatches, empty when everything matches. */
export function approvalProblems(facts: ApprovalFacts, expectedExpiration: bigint): string[] {
  const problems: string[] = [];
  if (facts.tokenApproved !== true) problems.push("MandateManager.tokenApproved(token) is not true.");
  if (facts.erc20Allowance !== maxUint256) {
    problems.push(`The ERC-20 allowance from the manager to Permit2 is ${facts.erc20Allowance ?? "unreadable"}, expected the maximum.`);
  }
  if (!facts.permit2) {
    problems.push("The Permit2 allowance to PositionManager could not be read.");
  } else {
    if (facts.permit2.amount !== maxUint160) {
      problems.push(`The Permit2 amount is ${facts.permit2.amount}, expected the uint160 maximum (the expiration is what limits it).`);
    }
    if (BigInt(facts.permit2.expiration) !== expectedExpiration) {
      problems.push(`The Permit2 expiration is ${facts.permit2.expiration}, expected ${expectedExpiration}.`);
    }
  }
  return problems;
}

/** What reading the chain after revokeTokenApproval must show. */
export function revocationProblems(facts: ApprovalFacts): string[] {
  const problems: string[] = [];
  if (facts.tokenApproved !== false) problems.push("MandateManager.tokenApproved(token) is not false.");
  if (facts.erc20Allowance !== 0n) {
    problems.push(`The ERC-20 allowance from the manager to Permit2 is ${facts.erc20Allowance ?? "unreadable"}, expected 0.`);
  }
  if (!facts.permit2) {
    problems.push("The Permit2 allowance to PositionManager could not be read.");
  } else if (facts.permit2.amount !== 0n) {
    problems.push(`The Permit2 amount is ${facts.permit2.amount}, expected 0.`);
  }
  return problems;
}
