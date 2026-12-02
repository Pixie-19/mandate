import { isAddress, getAddress, type Address } from "viem";

import { amountsToAddLiquidity, MAX_TICK, MIN_TICK, type TokenAmounts } from "@/lib/uniswap-math";
import { formatTokenAmount } from "@/lib/format";
import {
  INT128_MAX,
  INT24_MAX,
  INT24_MIN,
  UINT128_MAX,
  UINT24_MAX,
  parseBigIntInput,
  parseIntegerInput,
  parseTokenAmount,
} from "@/lib/parse-input";
import type { PoolKey } from "@/lib/pool";
import { resolveDeadline, type DeadlineChoice } from "@/lib/deadline";

export type CreateFormValues = {
  currency0: string;
  currency1: string;
  fee: string;
  tickSpacing: string;
  tickLower: string;
  tickUpper: string;
  liquidity: string;
  amount0Max: string;
  amount1Max: string;
  deadline: DeadlineChoice;
};

export const EMPTY_CREATE_FORM: CreateFormValues = {
  currency0: "",
  currency1: "",
  fee: "3000",
  tickSpacing: "60",
  tickLower: "",
  tickUpper: "",
  liquidity: "",
  amount0Max: "",
  amount1Max: "",
  deadline: { kind: "preset", minutes: 30 },
};

/** What the chain says about one currency. null fields mean the read failed. */
export type TokenFacts = {
  address: Address;
  hasCode: boolean | null;
  symbol: string | null;
  decimals: number | null;
  managerBalance: bigint | null;
  approved: boolean | null;
};

export type PoolFacts = { initialized: boolean; tick: number; sqrtPriceX96: bigint };

export type CreateChainFacts = {
  minTick: number;
  maxTick: number;
  paused: boolean;
  mandateHook: Address;
  token0: TokenFacts | null;
  token1: TokenFacts | null;
  pool: PoolFacts | null;
};

export type Issue = { severity: "error" | "warning"; message: string };

export type CreateArgs = {
  key: PoolKey;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  amount0Max: bigint;
  amount1Max: bigint;
  deadline: bigint;
};

export type CreateValidation = {
  issues: Issue[];
  /** Present only when every field parsed and there are no blocking errors. */
  args: CreateArgs | null;
  estimate: TokenAmounts | null;
};

const SETUP_APPROVE = "The owner approves a token with approveToken (script/README.md, Stage 2).";
const SETUP_FUNDS =
  "Fund the manager outside this UI (script/README.md, Stage 3: Balances and the curator). This app does not mint tokens.";
const SETUP_POOL =
  "MandateManager cannot initialize a pool. Initialize it first with PoolManager.initialize (script/README.md, Stage 3). This app never picks an initial price.";

function label(token: TokenFacts | null, fallback: string) {
  return token?.symbol ?? fallback;
}

/**
 * Checks the create form against the contract's rules, in the same order the contract applies them,
 * plus the on-chain facts that decide whether the mint can settle.
 * The pre-flight simulation is the final authority. This explains the likely failure first.
 */
export function validateCreate(
  values: CreateFormValues,
  facts: CreateChainFacts | null,
  referenceTime: bigint,
): CreateValidation {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ severity: "error", message });
  const warn = (message: string) => issues.push({ severity: "warning", message });

  if (facts?.paused) {
    err("MandateManager is paused. createPosition reverts with ContractPaused until the owner unpauses it.");
  }

  // --- currencies -------------------------------------------------------------------------------
  const c0Text = values.currency0.trim();
  const c1Text = values.currency1.trim();
  let currency0: Address | null = null;
  let currency1: Address | null = null;

  if (!c0Text) err("Currency 0 is required.");
  else if (!isAddress(c0Text, { strict: false })) err("Currency 0 is not a valid address.");
  else currency0 = getAddress(c0Text);

  if (!c1Text) err("Currency 1 is required.");
  else if (!isAddress(c1Text, { strict: false })) err("Currency 1 is not a valid address.");
  else currency1 = getAddress(c1Text);

  const ZERO = "0x0000000000000000000000000000000000000000";
  if (currency0?.toLowerCase() === ZERO || currency1?.toLowerCase() === ZERO) {
    err("Native ETH is not supported. The contract reverts with NativeCurrencyNotSupported.");
    currency0 = currency0?.toLowerCase() === ZERO ? null : currency0;
    currency1 = currency1?.toLowerCase() === ZERO ? null : currency1;
  }

  if (currency0 && currency1) {
    if (currency0.toLowerCase() === currency1.toLowerCase()) {
      err("Currency 0 and currency 1 must be different tokens.");
    } else if (BigInt(currency0) > BigInt(currency1)) {
      err("Currency 0 must be the token with the lower address. Uniswap v4 orders pool currencies by address.");
    }
  }

  const checkToken = (token: TokenFacts | null, name: string) => {
    if (!token) return;
    const tag = token.symbol ? `${name} (${token.symbol})` : name;
    if (token.hasCode === false) err(`${tag} has no contract code at that address.`);
    if (token.approved === false) err(`${tag} is not approved by MandateManager. ${SETUP_APPROVE}`);
    if (token.hasCode && token.decimals === null) {
      err(`${tag} did not answer decimals(), so amounts cannot be converted safely.`);
    }
  };
  checkToken(facts?.token0 ?? null, "Currency 0");
  checkToken(facts?.token1 ?? null, "Currency 1");

  // --- pool key ---------------------------------------------------------------------------------
  const fee = parseIntegerInput(values.fee);
  if (fee === null || fee < 0 || fee > UINT24_MAX) err("Fee must be a whole number from 0 to 16777215 (uint24).");
  else if (fee > 1_000_000 && fee !== 0x800000) {
    warn("Fee is above 100% and is not the dynamic-fee flag. No pool can exist with this fee.");
  }

  const tickSpacing = parseIntegerInput(values.tickSpacing);
  if (tickSpacing === null || tickSpacing > INT24_MAX) {
    err("Tick spacing must be a whole number (int24).");
  } else if (tickSpacing <= 0) {
    err("Tick spacing must be greater than zero. The contract reverts with InvalidTickSpacing.");
  } else if (tickSpacing > 32767) {
    err("Tick spacing is above 32767, which Uniswap v4 rejects (TickSpacingTooLarge).");
  }

  // --- ticks ------------------------------------------------------------------------------------
  const tickLower = parseIntegerInput(values.tickLower);
  const tickUpper = parseIntegerInput(values.tickUpper);
  if (tickLower === null) err("Lower tick must be a whole number.");
  if (tickUpper === null) err("Upper tick must be a whole number.");

  if (tickLower !== null && (tickLower < INT24_MIN || tickLower > INT24_MAX)) err("Lower tick does not fit in int24.");
  if (tickUpper !== null && (tickUpper < INT24_MIN || tickUpper > INT24_MAX)) err("Upper tick does not fit in int24.");
  if (tickLower !== null && (tickLower < MIN_TICK || tickLower > MAX_TICK)) {
    err(`Lower tick is outside Uniswap's range of ${MIN_TICK} to ${MAX_TICK}.`);
  }
  if (tickUpper !== null && (tickUpper < MIN_TICK || tickUpper > MAX_TICK)) {
    err(`Upper tick is outside Uniswap's range of ${MIN_TICK} to ${MAX_TICK}.`);
  }

  if (tickLower !== null && tickUpper !== null && tickLower >= tickUpper) {
    err("Lower tick must be less than the upper tick.");
  }

  if (facts) {
    if (tickLower !== null && tickLower < facts.minTick) {
      err(`Lower tick ${tickLower} is below the Mandate minimum of ${facts.minTick}.`);
    }
    if (tickUpper !== null && tickUpper > facts.maxTick) {
      err(`Upper tick ${tickUpper} is above the Mandate maximum of ${facts.maxTick}.`);
    }
  }

  if (tickSpacing !== null && tickSpacing > 0) {
    if (tickLower !== null && tickLower % tickSpacing !== 0) {
      err(`Lower tick ${tickLower} is not a multiple of the tick spacing ${tickSpacing}.`);
    }
    if (tickUpper !== null && tickUpper % tickSpacing !== 0) {
      err(`Upper tick ${tickUpper} is not a multiple of the tick spacing ${tickSpacing}.`);
    }
  }

  // --- liquidity and amount limits ---------------------------------------------------------------
  const liquidity = parseBigIntInput(values.liquidity);
  if (liquidity === null || liquidity <= 0n) {
    err("Liquidity must be a whole number greater than zero (raw units, not tokens).");
  } else if (liquidity > INT128_MAX) {
    err("Liquidity is above 2^127 - 1. The contract reverts with LiquidityExceedsInt128.");
  }

  const decimals0 = facts?.token0?.decimals ?? null;
  const decimals1 = facts?.token1?.decimals ?? null;
  let amount0Max: bigint | null = null;
  let amount1Max: bigint | null = null;

  if (decimals0 === null) {
    if (values.amount0Max.trim()) err("Amount 0 maximum needs a readable token 0 first.");
  } else {
    amount0Max = parseTokenAmount(values.amount0Max, decimals0);
    if (amount0Max === null) err(`Amount 0 maximum must be a decimal number with at most ${decimals0} decimals.`);
    else if (amount0Max > UINT128_MAX) err("Amount 0 maximum is above 2^128 - 1 (AmountLimitExceedsUint128).");
  }

  if (decimals1 === null) {
    if (values.amount1Max.trim()) err("Amount 1 maximum needs a readable token 1 first.");
  } else {
    amount1Max = parseTokenAmount(values.amount1Max, decimals1);
    if (amount1Max === null) err(`Amount 1 maximum must be a decimal number with at most ${decimals1} decimals.`);
    else if (amount1Max > UINT128_MAX) err("Amount 1 maximum is above 2^128 - 1 (AmountLimitExceedsUint128).");
  }

  // --- deadline ---------------------------------------------------------------------------------
  const deadline = resolveDeadline(values.deadline, referenceTime);
  if (deadline === null) err("Choose a valid deadline date and time.");
  else if (deadline <= referenceTime) {
    err("The deadline is not in the future. The contract reverts with DeadlineExpired when deadline <= block.timestamp.");
  }

  // --- pool and balances -------------------------------------------------------------------------
  let estimate: TokenAmounts | null = null;

  if (facts?.pool) {
    if (!facts.pool.initialized) {
      err(`No pool exists for this key. ${SETUP_POOL}`);
    } else if (liquidity !== null && liquidity > 0n && liquidity <= INT128_MAX && tickLower !== null && tickUpper !== null) {
      if (tickLower < tickUpper && tickLower >= MIN_TICK && tickUpper <= MAX_TICK) {
        estimate = amountsToAddLiquidity(liquidity, tickLower, tickUpper, facts.pool.tick, facts.pool.sqrtPriceX96);
      }
    }
  }

  if (estimate) {
    const checkAmount = (
      name: string,
      token: TokenFacts | null,
      needed: bigint,
      max: bigint | null,
      decimals: number | null,
    ) => {
      if (decimals === null) return;
      const tag = label(token, name);
      const show = (v: bigint) => `${formatTokenAmount(v, decimals)} ${tag}`;
      if (max !== null && needed > max) {
        err(`${name} maximum ${show(max)} is below the estimated ${show(needed)} needed. The mint would revert with MaximumAmountExceeded.`);
      }
      if (token?.managerBalance != null && needed > token.managerBalance) {
        err(`MandateManager holds ${show(token.managerBalance)} but this position needs about ${show(needed)}. ${SETUP_FUNDS}`);
      }
    };
    checkAmount("Amount 0", facts?.token0 ?? null, estimate.amount0, amount0Max, decimals0);
    checkAmount("Amount 1", facts?.token1 ?? null, estimate.amount1, amount1Max, decimals1);
  }

  if (amount0Max === 0n && amount1Max === 0n) {
    warn("Both amount maximums are zero. A position that needs any token will revert.");
  }

  const hasError = issues.some((i) => i.severity === "error");

  if (
    !hasError &&
    facts !== null &&
    currency0 !== null &&
    currency1 !== null &&
    fee !== null &&
    tickSpacing !== null &&
    tickLower !== null &&
    tickUpper !== null &&
    liquidity !== null &&
    amount0Max !== null &&
    amount1Max !== null &&
    deadline !== null
  ) {
    return {
      issues,
      estimate,
      args: {
        key: { currency0, currency1, fee, tickSpacing, hooks: facts.mandateHook },
        tickLower,
        tickUpper,
        liquidity,
        amount0Max,
        amount1Max,
        deadline,
      },
    };
  }

  return { issues, args: null, estimate };
}
