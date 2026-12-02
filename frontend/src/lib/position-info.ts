/**
 * PositionManager packs a position into one uint256.
 * Layout, from PositionInfoLibrary in lib/uniswap-hooks/lib/v4-periphery:
 *   200 bits poolId | 24 bits tickUpper | 24 bits tickLower | 8 bits hasSubscriber
 * tickLower = int24(info >> 8), tickUpper = int24(info >> 32).
 */
const MASK_24_BITS = 0xffffffn;
const SIGN_BIT_24 = 0x800000n;
const RANGE_24 = 0x1000000n;

function signExtend24(value: bigint): number {
  return Number(value >= SIGN_BIT_24 ? value - RANGE_24 : value);
}

export function decodePositionTicks(info: bigint): { tickLower: number; tickUpper: number } {
  return {
    tickLower: signExtend24((info >> 8n) & MASK_24_BITS),
    tickUpper: signExtend24((info >> 32n) & MASK_24_BITS),
  };
}
