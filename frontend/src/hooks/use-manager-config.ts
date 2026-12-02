"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { mandateHookAbi } from "@/abi/mandate-hook";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { positionManagerAbi } from "@/abi/position-manager";
import { anvil } from "@/config/chains";
import { contractConfig, type ContractAddresses } from "@/config/contracts";
import { toLiveState, type LiveState } from "@/hooks/live-state";
import { sameAddress } from "@/lib/format";

/** A comparison between what .env.local says and what the chain says. `matches` is null when it could not be read. */
export type WiringCheck = {
  label: string;
  expected: Address;
  actual: Address | null;
  matches: boolean | null;
};

export type ManagerConfig = {
  owner: Address;
  curator: Address;
  minTick: number;
  maxTick: number;
  paused: boolean;
  mandateHook: Address;
  permit2: Address;
  positionManager: Address;
  infrastructureConfigured: boolean;
  checks: WiringCheck[];
};

async function fetchManagerConfig(client: PublicClient, addresses: ContractAddresses): Promise<ManagerConfig> {
  const manager = { address: addresses.mandateManager, abi: mandateManagerAbi } as const;

  // Any failure here rejects the whole read, so the page shows an error rather than partial data.
  const [owner, curator, minTick, maxTick, paused, mandateHook, permit2, positionManager, infrastructureConfigured] =
    await Promise.all([
      client.readContract({ ...manager, functionName: "owner" }),
      client.readContract({ ...manager, functionName: "curator" }),
      client.readContract({ ...manager, functionName: "minTick" }),
      client.readContract({ ...manager, functionName: "maxTick" }),
      client.readContract({ ...manager, functionName: "paused" }),
      client.readContract({ ...manager, functionName: "mandateHook" }),
      client.readContract({ ...manager, functionName: "permit2" }),
      client.readContract({ ...manager, functionName: "positionManager" }),
      client.readContract({ ...manager, functionName: "positionInfrastructureConfigured" }),
    ]);

  // Cross-checks. A failure here makes the check "unknown", not the whole page an error.
  const [hookManager, hookPoolManager, positionManagerPoolManager] = await Promise.allSettled([
    client.readContract({ address: addresses.mandateHook, abi: mandateHookAbi, functionName: "mandateManager" }),
    client.readContract({ address: addresses.mandateHook, abi: mandateHookAbi, functionName: "poolManager" }),
    client.readContract({ address: addresses.positionManager, abi: positionManagerAbi, functionName: "poolManager" }),
  ]);

  const settled = (result: PromiseSettledResult<Address>) => (result.status === "fulfilled" ? result.value : null);

  const compare = (label: string, expected: Address, actual: Address | null): WiringCheck => ({
    label,
    expected,
    actual,
    matches: actual === null ? null : sameAddress(expected, actual),
  });

  return {
    owner,
    curator,
    minTick,
    maxTick,
    paused,
    mandateHook,
    permit2,
    positionManager,
    infrastructureConfigured,
    checks: [
      compare("Manager hook equals NEXT_PUBLIC_MANDATE_HOOK_ADDRESS", addresses.mandateHook, mandateHook),
      compare("Manager PositionManager equals NEXT_PUBLIC_POSITION_MANAGER_ADDRESS", addresses.positionManager, positionManager),
      compare("Hook's manager equals NEXT_PUBLIC_MANDATE_MANAGER_ADDRESS", addresses.mandateManager, settled(hookManager)),
      compare("Hook's PoolManager equals NEXT_PUBLIC_POOL_MANAGER_ADDRESS", addresses.poolManager, settled(hookPoolManager)),
      compare(
        "PositionManager's PoolManager equals NEXT_PUBLIC_POOL_MANAGER_ADDRESS",
        addresses.poolManager,
        settled(positionManagerPoolManager),
      ),
    ],
  };
}

export function useManagerConfig(): LiveState<ManagerConfig> {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: ["mandate", "manager-config", contractConfig.ok ? contractConfig.addresses : null],
    enabled: contractConfig.ok && Boolean(client),
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!contractConfig.ok || !client) throw new Error("Contract configuration is not available");
      return fetchManagerConfig(client as PublicClient, contractConfig.addresses);
    },
  });

  return toLiveState(query);
}
