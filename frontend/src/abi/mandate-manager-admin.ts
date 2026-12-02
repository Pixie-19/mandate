/**
 * The five owner-only write functions and their events.
 * Copied from out/MandateManager.sol/MandateManager.json (compiled from src/MandateManager.sol).
 *
 * Selectors, checked with `cast sig`:
 *   setPaused(bool)                     0x16c38b3c   onlyOwner. Allowed in either pause state.
 *   updateCurator(address)              0x0c6a62dd   onlyOwner. Allowed in either pause state.
 *   updateTickBounds(int24,int24)       0x9c745998   onlyOwner. Reverts ContractPaused while paused.
 *   approveToken(address,uint48)        0x76c7dfd5   onlyOwner. Reverts ContractPaused while paused.
 *   revokeTokenApproval(address)        0x15c92678   onlyOwner. Allowed in either pause state.
 */
export const mandateManagerAdminAbi = [
  {
    type: "function",
    name: "setPaused",
    inputs: [{ name: "shouldPause", type: "bool" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "updateCurator",
    inputs: [{ name: "newCurator", type: "address" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "updateTickBounds",
    inputs: [
      { name: "newMinTick", type: "int24" },
      { name: "newMaxTick", type: "int24" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "approveToken",
    inputs: [
      { name: "token", type: "address" },
      { name: "permitExpiration", type: "uint48" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "revokeTokenApproval",
    inputs: [{ name: "token", type: "address" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "event",
    name: "CuratorUpdated",
    inputs: [
      { name: "oldCurator", type: "address", indexed: true },
      { name: "newCurator", type: "address", indexed: true },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "PauseUpdated",
    inputs: [{ name: "paused", type: "bool", indexed: false }],
    anonymous: false,
  },
  {
    type: "event",
    name: "TickBoundsUpdated",
    inputs: [
      { name: "minTick", type: "int24", indexed: false },
      { name: "maxTick", type: "int24", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "TokenApproved",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "permitExpiration", type: "uint48", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "TokenApprovalRevoked",
    inputs: [{ name: "token", type: "address", indexed: true }],
    anonymous: false,
  },
] as const;
