/**
 * The one Permit2 getter used to read back token approvals.
 * allowance(owner, token, spender) returns the amount PositionManager may pull, when that stops, and a nonce.
 * Confirmed against the deployed Permit2 with `cast call`.
 */
export const permit2Abi = [
  {
    type: "function",
    name: "allowance",
    inputs: [
      { name: "owner", type: "address" },
      { name: "token", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
      { name: "nonce", type: "uint48" },
    ],
    stateMutability: "view",
  },
] as const;
