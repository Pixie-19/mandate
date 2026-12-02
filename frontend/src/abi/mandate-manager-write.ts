import { mandateManagerAbi } from "@/abi/mandate-manager";
import { mandateManagerAdminAbi } from "@/abi/mandate-manager-admin";
import { mandateManagerErrors, uniswapErrors } from "@/abi/revert-errors";

/**
 * The three curator write functions and their events.
 * Copied from out/MandateManager.sol/MandateManager.json (compiled from src/MandateManager.sol).
 *
 * Selectors, checked with `cast sig` and found in the deployed bytecode:
 *   createPosition((address,address,uint24,int24,address),int24,int24,uint256,uint256,uint256,uint256)  0x9022975f
 *   decreasePosition(uint256,uint128,uint256,uint256,uint256)                                          0x305826e6
 *   collectPositionFees(uint256,uint256,uint256,uint256)                                               0x71015142
 */
export const mandateManagerWriteAbi = [
  {
    type: "function",
    name: "createPosition",
    inputs: [
      {
        name: "key",
        type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
      },
      { name: "tickLower", type: "int24" },
      { name: "tickUpper", type: "int24" },
      { name: "liquidity", type: "uint256" },
      { name: "amount0Max", type: "uint256" },
      { name: "amount1Max", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "decreasePosition",
    inputs: [
      { name: "tokenId", type: "uint256" },
      { name: "liquidityToRemove", type: "uint128" },
      { name: "amount0Min", type: "uint256" },
      { name: "amount1Min", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "collectPositionFees",
    inputs: [
      { name: "tokenId", type: "uint256" },
      { name: "amount0Min", type: "uint256" },
      { name: "amount1Min", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "event",
    name: "PositionCreated",
    inputs: [
      { name: "tokenId", type: "uint256", indexed: true },
      { name: "curator", type: "address", indexed: true },
      { name: "tickLower", type: "int24", indexed: false },
      { name: "tickUpper", type: "int24", indexed: false },
      { name: "liquidity", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "PositionLiquidityDecreased",
    inputs: [
      { name: "tokenId", type: "uint256", indexed: true },
      { name: "curator", type: "address", indexed: true },
      { name: "liquidityRemoved", type: "uint128", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "PositionFeesCollected",
    inputs: [
      { name: "tokenId", type: "uint256", indexed: true },
      { name: "curator", type: "address", indexed: true },
    ],
    anonymous: false,
  },
] as const;

/** Everything needed to simulate a write and decode why it reverted. */
export const mandateManagerCallAbi = [
  ...mandateManagerAbi,
  ...mandateManagerWriteAbi,
  ...mandateManagerAdminAbi,
  ...mandateManagerErrors,
  ...uniswapErrors,
] as const;
