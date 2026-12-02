import { parseUnits } from "viem";

export const INT24_MIN = -(2 ** 23);
export const INT24_MAX = 2 ** 23 - 1;
export const UINT24_MAX = 2 ** 24 - 1;
export const UINT128_MAX = 2n ** 128n - 1n;
/** MandateManager rejects larger values: PositionManager passes liquidity to PoolManager as an int128. */
export const INT128_MAX = 2n ** 127n - 1n;

/** A whole number written in base 10, with an optional leading minus. Returns null for anything else. */
export function parseBigIntInput(text: string): bigint | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return BigInt(trimmed);
}

/** An integer that fits in a JS number. Used for ticks, fee, and tick spacing. */
export function parseIntegerInput(text: string): number | null {
  const value = parseBigIntInput(text);
  if (value === null) return null;
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) return null;
  return Number(value);
}

/** A non-negative decimal amount in whole-token units, converted with the token's decimals. */
export function parseTokenAmount(text: string, decimals: number): bigint | null {
  const trimmed = text.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  try {
    return parseUnits(trimmed, decimals);
  } catch {
    return null;
  }
}
