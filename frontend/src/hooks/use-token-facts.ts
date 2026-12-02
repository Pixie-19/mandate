"use client";

import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress, type Address, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { erc20Abi } from "@/abi/erc20";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { classifyReadError, isNetworkFailure, type ReadFailure } from "@/lib/errors";
import type { TokenFacts } from "@/lib/create-validation";

function valueOrNull<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

export async function fetchTokenFacts(client: PublicClient, manager: Address, token: Address): Promise<TokenFacts> {
  const code = await client.getCode({ address: token });
  if (!code || code === "0x") {
    return { address: token, hasCode: false, symbol: null, decimals: null, managerBalance: null, approved: null };
  }

  const results = await Promise.allSettled([
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [manager] }),
    client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "tokenApproved", args: [token] }),
  ]);

  for (const result of results) {
    if (result.status === "rejected" && isNetworkFailure(result.reason)) throw result.reason;
  }

  return {
    address: token,
    hasCode: true,
    symbol: valueOrNull(results[0]),
    decimals: valueOrNull(results[1]),
    managerBalance: valueOrNull(results[2]),
    approved: valueOrNull(results[3]),
  };
}

/**
 * Live facts about one token, including MandateManager's balance and approval of it.
 * `text` is whatever the user typed. Nothing is read until it is a valid address.
 */
export function useTokenFacts(text: string): { facts: TokenFacts | null; failure: ReadFailure | null; loading: boolean } {
  const client = usePublicClient({ chainId: anvil.id });
  const trimmed = text.trim();
  const valid = isAddress(trimmed, { strict: false });
  const address = valid ? getAddress(trimmed) : null;

  const query = useQuery({
    queryKey: ["mandate", "token-facts", address, contractConfig.ok ? contractConfig.addresses.mandateManager : null],
    enabled: Boolean(client) && contractConfig.ok && address !== null,
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!client || !contractConfig.ok || !address) throw new Error("Not ready");
      return fetchTokenFacts(client as PublicClient, contractConfig.addresses.mandateManager, address);
    },
  });

  return {
    facts: address ? (query.data ?? null) : null,
    failure: address && query.isError && !query.data ? classifyReadError(query.error) : null,
    loading: address !== null && query.isPending,
  };
}
