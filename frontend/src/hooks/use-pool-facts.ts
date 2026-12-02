"use client";

import { useQuery } from "@tanstack/react-query";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { poolManagerAbi } from "@/abi/pool-manager";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import type { PoolFacts } from "@/lib/create-validation";
import { classifyReadError, type ReadFailure } from "@/lib/errors";
import { decodeSlot0, getPoolId, getPoolStateSlot, isPoolInitialized, type PoolKey } from "@/lib/pool";

/** Reads a pool's slot0 from PoolManager storage. A pool that was never initialized has price zero. */
export async function fetchPoolFacts(client: PublicClient, poolManager: `0x${string}`, key: PoolKey): Promise<PoolFacts> {
  const word = await client.readContract({
    address: poolManager,
    abi: poolManagerAbi,
    functionName: "extsload",
    args: [getPoolStateSlot(getPoolId(key))],
  });
  const slot0 = decodeSlot0(word);
  return { initialized: isPoolInitialized(slot0), tick: slot0.tick, sqrtPriceX96: slot0.sqrtPriceX96 };
}

export function usePoolFacts(key: PoolKey | null): { pool: PoolFacts | null; failure: ReadFailure | null } {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: [
      "mandate",
      "pool-facts",
      key ? [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks] : null,
      contractConfig.ok ? contractConfig.addresses.poolManager : null,
    ],
    enabled: Boolean(client) && contractConfig.ok && key !== null,
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!client || !contractConfig.ok || !key) throw new Error("Not ready");
      return fetchPoolFacts(client as PublicClient, contractConfig.addresses.poolManager, key);
    },
  });

  return {
    pool: key ? (query.data ?? null) : null,
    failure: key && query.isError && !query.data ? classifyReadError(query.error) : null,
  };
}
