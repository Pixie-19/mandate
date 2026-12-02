import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

/** PoolManager's `_pools` mapping lives at storage slot 6. See StateLibrary.POOLS_SLOT in v4-core. */
const POOLS_SLOT = 6n;

/** PoolId is keccak256(abi.encode(PoolKey)). A PoolKey is five static words, so flat encoding is identical. */
export function getPoolId(key: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

/** Storage slot of Pool.State for a pool, which begins with slot0. See StateLibrary._getPoolStateSlot. */
export function getPoolStateSlot(poolId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT]));
}

export type Slot0 = {
  sqrtPriceX96: bigint;
  tick: number;
  protocolFee: number;
  lpFee: number;
};

/**
 * Slot0 packing, from StateLibrary.getSlot0:
 *   bits 0-159 sqrtPriceX96 | 160-183 tick (int24) | 184-207 protocolFee | 208-231 lpFee
 * A pool that was never initialized has sqrtPriceX96 == 0.
 */
export function decodeSlot0(word: Hex): Slot0 {
  const value = BigInt(word);
  const rawTick = Number((value >> 160n) & 0xffffffn);
  return {
    sqrtPriceX96: value & ((1n << 160n) - 1n),
    tick: rawTick >= 0x800000 ? rawTick - 0x1000000 : rawTick,
    protocolFee: Number((value >> 184n) & 0xffffffn),
    lpFee: Number((value >> 208n) & 0xffffffn),
  };
}

export function isPoolInitialized(slot0: Slot0): boolean {
  return slot0.sqrtPriceX96 !== 0n;
}
