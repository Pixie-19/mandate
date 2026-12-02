/**
 * Uniswap v4 PoolManager storage read. Copied from IExtsload in IPoolManager
 * (out/IPoolManager.sol/IPoolManager.json). Used to read a pool's slot0, because
 * PoolManager has no direct getter for it. See src/lib/pool.ts for the slot layout.
 */
export const poolManagerAbi = [
  {
    type: "function",
    name: "extsload",
    inputs: [{ name: "slot", type: "bytes32" }],
    outputs: [{ name: "value", type: "bytes32" }],
    stateMutability: "view",
  },
] as const;
