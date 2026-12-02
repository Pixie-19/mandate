/**
 * Read-only subset of the Uniswap v4 PositionManager.
 *
 * nextTokenId, getPositionLiquidity, getPoolAndPositionInfo, and poolManager are copied from
 * out/IPositionManager.sol/IPositionManager.json (IPositionManager in lib/uniswap-hooks/lib/v4-periphery).
 *
 * ownerOf is the ERC-721 getter. It matches IMandateERC721.ownerOf in src/MandateManager.sol.
 *
 * The second return value of getPoolAndPositionInfo is the packed PositionInfo (a uint256).
 * Layout from PositionInfoLibrary: 200 bits poolId | 24 bits tickUpper | 24 bits tickLower | 8 bits hasSubscriber.
 */
export const positionManagerAbi = [
  { type: "function", name: "nextTokenId", inputs: [], outputs: [{ name: "", type: "uint256" }], stateMutability: "view" },
  {
    type: "function",
    name: "getPositionLiquidity",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "liquidity", type: "uint128" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getPoolAndPositionInfo",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
      },
      { name: "", type: "uint256" },
    ],
    stateMutability: "view",
  },
  { type: "function", name: "poolManager", inputs: [], outputs: [{ name: "", type: "address" }], stateMutability: "view" },
  {
    type: "function",
    name: "ownerOf",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
] as const;
