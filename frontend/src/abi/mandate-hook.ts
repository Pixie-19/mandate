/**
 * Read-only subset of MandateHook.
 * Copied from out/MandateHook.sol/MandateHook.json (compiled from src/MandateHook.sol).
 * `mandateManager` is a public immutable. `poolManager` comes from the OpenZeppelin BaseHook.
 */
export const mandateHookAbi = [
  {
    type: "function",
    name: "mandateManager",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
  { type: "function", name: "poolManager", inputs: [], outputs: [{ name: "", type: "address" }], stateMutability: "view" },
] as const;
