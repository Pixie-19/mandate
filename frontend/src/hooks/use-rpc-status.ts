"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";

import { anvil } from "@/config/chains";

export type RpcStatus = "checking" | "online" | "offline" | "wrong-chain";

/** Checks the configured RPC directly. A connected wallet is not involved. */
export function useRpcStatus() {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: ["mandate", "rpc-status"],
    enabled: Boolean(client),
    retry: false,
    refetchInterval: 10_000,
    queryFn: async () => {
      if (!client) throw new Error("No public client");
      const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
      return { chainId, blockNumber };
    },
  });

  let status: RpcStatus = "checking";
  if (query.data) status = query.data.chainId === anvil.id ? "online" : "wrong-chain";
  else if (query.isError) status = "offline";

  return {
    status,
    blockNumber: query.data?.blockNumber ?? null,
    reportedChainId: query.data?.chainId ?? null,
  };
}
