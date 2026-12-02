"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";

import { mandateManagerAbi } from "@/abi/mandate-manager";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { toLiveState, type LiveState } from "@/hooks/live-state";

/** Reads MandateManager.isMandatePosition(tokenId) for any NFT id. */
export function usePositionRegistration(tokenId: bigint | undefined): LiveState<boolean> {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: ["mandate", "is-mandate-position", tokenId?.toString() ?? null],
    enabled: contractConfig.ok && Boolean(client) && tokenId !== undefined,
    retry: false,
    queryFn: () => {
      if (!contractConfig.ok || !client || tokenId === undefined) throw new Error("Not ready");
      return client.readContract({
        address: contractConfig.addresses.mandateManager,
        abi: mandateManagerAbi,
        functionName: "isMandatePosition",
        args: [tokenId],
      });
    },
  });

  return toLiveState(query);
}
