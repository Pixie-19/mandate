/**
 * Ports of the Uniswap v4 integer math that decides how many tokens a liquidity change moves.
 * Used only to ESTIMATE amounts before a transaction. The pre-flight simulation is the authority.
 *
 * Sources: v4-core TickMath.getSqrtPriceAtTick and SqrtPriceMath.getAmount0Delta / getAmount1Delta,
 * with the rounding that Pool.modifyLiquidity applies (round up when adding, down when removing).
 */
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;

export const Q96 = 2n ** 96n;
const MAX_UINT256 = 2n ** 256n - 1n;

// Magic constants from TickMath. Entry i applies when bit i of |tick| is set.
const TICK_MULTIPLIERS: readonly bigint[] = [
  0xfffcb933bd6fad37aa2d162d1a594001n,
  0xfff97272373d413259a46990580e213an,
  0xfff2e50f5f656932ef12357cf3c7fdccn,
  0xffe5caca7e10e4e61c3624eaa0941cd0n,
  0xffcb9843d60f6159c9db58835c926644n,
  0xff973b41fa98c081472e6896dfb254c0n,
  0xff2ea16466c96a3843ec78b326b52861n,
  0xfe5dee046a99a2a811c461f1969c3053n,
  0xfcbe86c7900a88aedcffc83b479aa3a4n,
  0xf987a7253ac413176f2b074cf7815e54n,
  0xf3392b0822b70005940c7a398e4b70f3n,
  0xe7159475a2c29b7443b29c7fa6e889d9n,
  0xd097f3bdfd2022b8845ad8f792aa5825n,
  0xa9f746462d870fdf8a65dc1f90e061e5n,
  0x70d869a156d2a1b890bb3df62baf32f7n,
  0x31be135f97d08fd981231505542fcfa6n,
  0x9aa508b5b7a84e1c677de54f3e99bc9n,
  0x5d6af8dedb81196699c329225ee604n,
  0x2216e584f5fa1ea926041bedfe98n,
  0x48a170391f7dc42444e8fa2n,
];

export function getSqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) {
    throw new RangeError(`tick ${tick} is outside [${MIN_TICK}, ${MAX_TICK}]`);
  }

  const absTick = BigInt(Math.abs(tick));
  let price = (absTick & 1n) !== 0n ? TICK_MULTIPLIERS[0] : 1n << 128n;

  for (let bit = 1; bit < TICK_MULTIPLIERS.length; bit++) {
    if ((absTick & (1n << BigInt(bit))) !== 0n) {
      price = (price * TICK_MULTIPLIERS[bit]) >> 128n;
    }
  }

  if (tick > 0) price = MAX_UINT256 / price;

  // Round up when converting from Q128.128 to Q64.96.
  return (price >> 32n) + (price % (1n << 32n) === 0n ? 0n : 1n);
}

function mulDiv(a: bigint, b: bigint, denominator: bigint): bigint {
  return (a * b) / denominator;
}

function mulDivRoundingUp(a: bigint, b: bigint, denominator: bigint): bigint {
  const product = a * b;
  return product / denominator + (product % denominator === 0n ? 0n : 1n);
}

function divRoundingUp(a: bigint, b: bigint): bigint {
  return a / b + (a % b === 0n ? 0n : 1n);
}

function amount0Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const [lower, upper] = sqrtA < sqrtB ? [sqrtA, sqrtB] : [sqrtB, sqrtA];
  const numerator1 = liquidity << 96n;
  const numerator2 = upper - lower;
  return roundUp
    ? divRoundingUp(mulDivRoundingUp(numerator1, numerator2, upper), lower)
    : mulDiv(numerator1, numerator2, upper) / lower;
}

function amount1Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const [lower, upper] = sqrtA < sqrtB ? [sqrtA, sqrtB] : [sqrtB, sqrtA];
  return roundUp ? mulDivRoundingUp(liquidity, upper - lower, Q96) : mulDiv(liquidity, upper - lower, Q96);
}

export type TokenAmounts = { amount0: bigint; amount1: bigint };

/**
 * Tokens needed to ADD `liquidity` over [tickLower, tickUpper] at the pool's current tick and price.
 * Rounded up, as the pool does. `currentTick` selects the branch, exactly as Pool.modifyLiquidity does.
 */
export function amountsToAddLiquidity(
  liquidity: bigint,
  tickLower: number,
  tickUpper: number,
  currentTick: number,
  currentSqrtPriceX96: bigint,
): TokenAmounts {
  return amountsForLiquidity(liquidity, tickLower, tickUpper, currentTick, currentSqrtPriceX96, true);
}

/** Tokens returned when REMOVING `liquidity`. Rounded down, as the pool does. */
export function amountsFromRemovingLiquidity(
  liquidity: bigint,
  tickLower: number,
  tickUpper: number,
  currentTick: number,
  currentSqrtPriceX96: bigint,
): TokenAmounts {
  return amountsForLiquidity(liquidity, tickLower, tickUpper, currentTick, currentSqrtPriceX96, false);
}

function amountsForLiquidity(
  liquidity: bigint,
  tickLower: number,
  tickUpper: number,
  currentTick: number,
  currentSqrtPriceX96: bigint,
  roundUp: boolean,
): TokenAmounts {
  const sqrtLower = getSqrtPriceAtTick(tickLower);
  const sqrtUpper = getSqrtPriceAtTick(tickUpper);

  if (currentTick < tickLower) {
    return { amount0: amount0Delta(sqrtLower, sqrtUpper, liquidity, roundUp), amount1: 0n };
  }

  if (currentTick < tickUpper) {
    return {
      amount0: amount0Delta(currentSqrtPriceX96, sqrtUpper, liquidity, roundUp),
      amount1: amount1Delta(sqrtLower, currentSqrtPriceX96, liquidity, roundUp),
    };
  }

  return { amount0: 0n, amount1: amount1Delta(sqrtLower, sqrtUpper, liquidity, roundUp) };
}
