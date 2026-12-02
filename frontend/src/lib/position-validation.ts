import type { Issue } from "@/lib/create-validation";
import { resolveDeadline, type DeadlineChoice } from "@/lib/deadline";
import { formatTokenAmount } from "@/lib/format";
import { UINT128_MAX, parseBigIntInput, parseTokenAmount } from "@/lib/parse-input";
import type { TokenAmounts } from "@/lib/uniswap-math";
import type { CollectArgs, DecreaseArgs } from "@/lib/manager-calls";

/** The live state of the chosen position, read from the chain. */
export type PositionFacts = {
  tokenId: bigint;
  registered: boolean;
  ownedByManager: boolean;
  liquidity: bigint;
  decimals0: number | null;
  decimals1: number | null;
  symbol0: string;
  symbol1: string;
};

const ZERO_MINIMUMS_WARNING =
  "Both minimums are zero, so there is no slippage protection. If the price moves before your transaction runs, it still executes and you accept whatever amounts result.";

function checkPosition(facts: PositionFacts | null, err: (m: string) => void) {
  if (!facts) {
    err("Choose a registered Mandate position.");
    return;
  }
  if (!facts.registered) err(`NFT #${facts.tokenId} is not registered in MandateManager. The contract reverts with InvalidPosition.`);
  else if (!facts.ownedByManager) err(`MandateManager no longer holds NFT #${facts.tokenId}. The contract reverts with InvalidPosition.`);
}

function parseMinimums(
  min0Text: string,
  min1Text: string,
  facts: PositionFacts | null,
  err: (m: string) => void,
): { amount0Min: bigint | null; amount1Min: bigint | null } {
  const parse = (text: string, decimals: number | null, label: string) => {
    if (decimals === null) {
      err(`${label} cannot be converted because the token's decimals are unavailable.`);
      return null;
    }
    const value = parseTokenAmount(text, decimals);
    if (value === null) {
      err(`${label} must be a decimal number with at most ${decimals} decimals. Enter 0 for no minimum.`);
      return null;
    }
    if (value > UINT128_MAX) {
      err(`${label} is above 2^128 - 1. The contract reverts with AmountLimitExceedsUint128.`);
      return null;
    }
    return value;
  };

  return {
    amount0Min: parse(min0Text, facts?.decimals0 ?? null, `Minimum ${facts?.symbol0 ?? "token0"}`),
    amount1Min: parse(min1Text, facts?.decimals1 ?? null, `Minimum ${facts?.symbol1 ?? "token1"}`),
  };
}

export type DecreaseValidation = { issues: Issue[]; args: DecreaseArgs | null };

export function validateDecrease(input: {
  facts: PositionFacts | null;
  liquidityText: string;
  min0Text: string;
  min1Text: string;
  deadline: DeadlineChoice;
  reference: bigint;
  /** Estimated principal returned for the chosen liquidity, rounded down. */
  estimate: TokenAmounts | null;
}): DecreaseValidation {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ severity: "error", message });
  const warn = (message: string) => issues.push({ severity: "warning", message });
  const { facts } = input;

  checkPosition(facts, err);

  const liquidity = parseBigIntInput(input.liquidityText);
  if (liquidity === null || liquidity <= 0n) {
    err("Liquidity to remove must be a whole number greater than zero.");
  } else if (liquidity > UINT128_MAX) {
    err("Liquidity to remove does not fit in uint128.");
  } else if (facts && liquidity > facts.liquidity) {
    err(`Liquidity to remove is more than the position holds (${facts.liquidity}). The contract reverts with InsufficientPositionLiquidity.`);
  }

  const { amount0Min, amount1Min } = parseMinimums(input.min0Text, input.min1Text, facts, err);

  const deadline = resolveDeadline(input.deadline, input.reference);
  if (deadline === null) err("Choose a valid deadline date and time.");
  else if (deadline <= input.reference) {
    err("The deadline is not in the future. The contract reverts with DeadlineExpired when deadline <= block.timestamp.");
  }

  if (amount0Min === 0n && amount1Min === 0n) warn(ZERO_MINIMUMS_WARNING);

  if (input.estimate && facts) {
    const over = (name: string, min: bigint | null, out: bigint, decimals: number | null, symbol: string) => {
      if (min !== null && decimals !== null && min > out) {
        warn(
          `Minimum ${symbol} ${formatTokenAmount(min, decimals)} is above the estimated ${formatTokenAmount(out, decimals)} you would receive. The call would likely revert with MinimumAmountInsufficient.`,
        );
      }
      void name;
    };
    over("0", amount0Min, input.estimate.amount0, facts.decimals0, facts.symbol0);
    over("1", amount1Min, input.estimate.amount1, facts.decimals1, facts.symbol1);
  }

  if (
    issues.some((i) => i.severity === "error") ||
    !facts ||
    liquidity === null ||
    amount0Min === null ||
    amount1Min === null ||
    deadline === null
  ) {
    return { issues, args: null };
  }

  return {
    issues,
    args: { tokenId: facts.tokenId, liquidityToRemove: liquidity, amount0Min, amount1Min, deadline },
  };
}

export type CollectValidation = { issues: Issue[]; args: CollectArgs | null };

export function validateCollect(input: {
  facts: PositionFacts | null;
  min0Text: string;
  min1Text: string;
  deadline: DeadlineChoice;
  reference: bigint;
}): CollectValidation {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ severity: "error", message });
  const warn = (message: string) => issues.push({ severity: "warning", message });
  const { facts } = input;

  checkPosition(facts, err);

  const { amount0Min, amount1Min } = parseMinimums(input.min0Text, input.min1Text, facts, err);

  if ((amount0Min ?? 0n) > 0n || (amount1Min ?? 0n) > 0n) {
    warn(
      "A nonzero minimum is checked against the principal of a zero-liquidity decrease. That principal is zero, so the call normally reverts with MinimumAmountInsufficient. These are not fee minimums.",
    );
  }

  const deadline = resolveDeadline(input.deadline, input.reference);
  if (deadline === null) err("Choose a valid deadline date and time.");
  else if (deadline <= input.reference) {
    err("The deadline is not in the future. The contract reverts with DeadlineExpired when deadline <= block.timestamp.");
  }

  if (
    issues.some((i) => i.severity === "error") ||
    !facts ||
    amount0Min === null ||
    amount1Min === null ||
    deadline === null
  ) {
    return { issues, args: null };
  }

  return { issues, args: { tokenId: facts.tokenId, amount0Min, amount1Min, deadline } };
}
