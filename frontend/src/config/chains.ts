import { defineChain } from "viem";

/** Local Anvil. This is configuration, not a claim that a node is running. */
export const anvil = defineChain({
  id: 31337,
  name: "Anvil",
  nativeCurrency: {
    name: "Ether",
    symbol: "ETH",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ["http://127.0.0.1:8545"],
    },
  },
});

export const configuredRpcUrl = anvil.rpcUrls.default.http[0];
