"use client";

import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { fetchApprovalFacts, type ApprovalFacts } from "@/lib/approval";
import { classifyReadError, type ReadFailure } from "@/lib/errors";

/**
 * Live approval state for a typed token: tokenApproved, the ERC-20 allowance to Permit2, and the Permit2
 * allowance (amount and expiration) to PositionManager. Nothing is read until the text is a valid address.
 */
export function useApprovalFacts(text: string): { facts: ApprovalFacts | null; failure: ReadFailure | null; loading: boolean } {
  const client = usePublicClient({ chainId: anvil.id });
  const manager = useManagerConfig();
  const trimmed = text.trim();
  const address = isAddress(trimmed, { strict: false }) ? getAddress(trimmed) : null;

  const targets =
    contractConfig.ok && manager.status === "success" && manager.data.infrastructureConfigured
      ? {
          manager: contractConfig.addresses.mandateManager,
          permit2: manager.data.permit2,
          positionManager: manager.data.positionManager,
        }
      : null;

  const query = useQuery({
    queryKey: ["mandate", "approval-facts", address, targets],
    enabled: Boolean(client) && targets !== null && address !== null,
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!client || !targets || !address) throw new Error("Not ready");
      return fetchApprovalFacts(client as PublicClient, targets, address);
    },
  });

  return {
    facts: address ? (query.data ?? null) : null,
    failure: address && query.isError && !query.data ? classifyReadError(query.error) : null,
    loading: address !== null && targets !== null && query.isPending,
  };
}
