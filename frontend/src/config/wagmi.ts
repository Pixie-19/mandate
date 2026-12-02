import { createConfig, http, injected } from "wagmi";

import { anvil } from "@/config/chains";

/**
 * Injected wallets only. No WalletConnect project id is required to run the UI.
 *
 * viem's default HTTP timeout is 10 seconds with 3 retries, so an RPC that accepts a
 * connection but never answers can leave the UI on "loading" for a long time. A local node
 * answers in milliseconds, so a short timeout and one retry are enough.
 * Queries also refresh every 10 seconds on their own.
 */
export const wagmiConfig = createConfig({
  chains: [anvil],
  connectors: [injected()],
  transports: {
    [anvil.id]: http(anvil.rpcUrls.default.http[0], { timeout: 3_000, retryCount: 1 }),
  },
  ssr: true,
});
