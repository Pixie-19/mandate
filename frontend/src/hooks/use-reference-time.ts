"use client";

import { useQuery } from "@tanstack/react-query";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { anvil } from "@/config/chains";
import { referenceTimestamp } from "@/lib/deadline";

/**
 * The time a deadline must beat. Takes the later of wall-clock time and the latest block's timestamp,
 * because a local node can have an old last block while its next block uses the current time.
 * Called from event handlers and query functions, never during render.
 */
export async function fetchReferenceTime(client: PublicClient): Promise<bigint> {
  const block = await client.getBlock({ blockTag: "latest" });
  return referenceTimestamp(Date.now() / 1000, block.timestamp);
}

/** A cached reference time for live validation. Refreshed every 10 seconds. */
export function useReferenceTime(): { reference: bigint | null; refresh: () => Promise<bigint | null> } {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: ["mandate", "reference-time"],
    enabled: Boolean(client),
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!client) throw new Error("Not ready");
      return fetchReferenceTime(client as PublicClient);
    },
  });

  const refresh = async () => {
    if (!client) return null;
    try {
      return await fetchReferenceTime(client as PublicClient);
    } catch {
      return null;
    }
  };

  return { reference: query.data ?? null, refresh };
}
