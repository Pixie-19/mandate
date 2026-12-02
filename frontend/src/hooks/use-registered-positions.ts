"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";
import { zeroAddress } from "viem";
import { usePublicClient } from "wagmi";

import { erc20SymbolAbi } from "@/abi/erc20";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { positionManagerAbi } from "@/abi/position-manager";
import { anvil } from "@/config/chains";
import { contractConfig, type ContractAddresses } from "@/config/contracts";
import { toLiveState, type LiveState } from "@/hooks/live-state";
import { isNetworkFailure } from "@/lib/errors";
import { sameAddress } from "@/lib/format";
import { decodePositionTicks } from "@/lib/position-info";

/**
 * MandateManager exposes `positionTokenIds(uint256)` and no length getter.
 * Each registered id comes from one PositionManager mint, and PositionManager hands out ids
 * 1 .. nextTokenId - 1. So the registry can hold at most nextTokenId - 1 entries, and probing
 * that many indexes is enough. MAX_PROBE keeps the number of calls bounded on a busy chain.
 */
const MAX_PROBE = 100;

export type PoolKeyView = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

/** A field is null when its read failed. The UI shows "unavailable", never a guess. */
export type PositionView = {
  tokenId: bigint;
  registered: boolean | null;
  owner: Address | null;
  ownedByManager: boolean | null;
  liquidity: bigint | null;
  pool: PoolKeyView | null;
  tickLower: number | null;
  tickUpper: number | null;
};

export type TokenView = {
  address: Address;
  symbol: string | null;
  approved: boolean | null;
};

export type RegisteredPositions = {
  /** The PositionManager the manager itself reports. Null before infrastructure is configured. */
  positionManager: Address | null;
  nextTokenId: bigint | null;
  positions: PositionView[];
  tokens: TokenView[];
  /** True when more ids could exist than MAX_PROBE allows us to read. */
  truncated: boolean;
};

/** Rethrow transport failures so they are not mistaken for "no more entries". */
function throwIfNetworkFailure(results: PromiseSettledResult<unknown>[]) {
  for (const result of results) {
    if (result.status === "rejected" && isNetworkFailure(result.reason)) throw result.reason;
  }
}

function valueOrNull<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

async function fetchRegisteredPositions(client: PublicClient, addresses: ContractAddresses): Promise<RegisteredPositions> {
  const manager = { address: addresses.mandateManager, abi: mandateManagerAbi } as const;

  const [configured, positionManager] = await Promise.all([
    client.readContract({ ...manager, functionName: "positionInfrastructureConfigured" }),
    client.readContract({ ...manager, functionName: "positionManager" }),
  ]);

  if (!configured || positionManager === zeroAddress) {
    return { positionManager: null, nextTokenId: null, positions: [], tokens: [], truncated: false };
  }

  const pm = { address: positionManager, abi: positionManagerAbi } as const;
  const nextTokenId = await client.readContract({ ...pm, functionName: "nextTokenId" });

  const maxEntries = nextTokenId > 0n ? nextTokenId - 1n : 0n;
  const probeCount = Number(maxEntries < BigInt(MAX_PROBE) ? maxEntries : BigInt(MAX_PROBE));

  const indexResults = await Promise.allSettled(
    Array.from({ length: probeCount }, (_, index) =>
      client.readContract({ ...manager, functionName: "positionTokenIds", args: [BigInt(index)] }),
    ),
  );
  throwIfNetworkFailure(indexResults);

  // The array getter reverts past the end. The first revert marks the end of the registry.
  const tokenIds: bigint[] = [];
  for (const result of indexResults) {
    if (result.status !== "fulfilled") break;
    tokenIds.push(result.value);
  }

  const positions = await Promise.all(tokenIds.map((tokenId) => fetchPositionView(client, addresses, positionManager, tokenId)));
  const tokens = await fetchTokenViews(client, addresses, positions);

  return {
    positionManager,
    nextTokenId,
    positions,
    tokens,
    truncated: maxEntries > BigInt(MAX_PROBE),
  };
}

async function fetchPositionView(
  client: PublicClient,
  addresses: ContractAddresses,
  positionManager: Address,
  tokenId: bigint,
): Promise<PositionView> {
  const pm = { address: positionManager, abi: positionManagerAbi } as const;

  const results = await Promise.allSettled([
    client.readContract({
      address: addresses.mandateManager,
      abi: mandateManagerAbi,
      functionName: "isMandatePosition",
      args: [tokenId],
    }),
    client.readContract({ ...pm, functionName: "ownerOf", args: [tokenId] }),
    client.readContract({ ...pm, functionName: "getPositionLiquidity", args: [tokenId] }),
    client.readContract({ ...pm, functionName: "getPoolAndPositionInfo", args: [tokenId] }),
  ]);
  throwIfNetworkFailure(results);

  const [registeredResult, ownerResult, liquidityResult, infoResult] = results;
  const owner = valueOrNull(ownerResult);
  const poolAndInfo = valueOrNull(infoResult);
  const ticks = poolAndInfo ? decodePositionTicks(poolAndInfo[1]) : null;

  return {
    tokenId,
    registered: valueOrNull(registeredResult),
    owner,
    ownedByManager: owner ? sameAddress(owner, addresses.mandateManager) : null,
    liquidity: valueOrNull(liquidityResult),
    pool: poolAndInfo
      ? {
          currency0: poolAndInfo[0].currency0,
          currency1: poolAndInfo[0].currency1,
          fee: poolAndInfo[0].fee,
          tickSpacing: poolAndInfo[0].tickSpacing,
          hooks: poolAndInfo[0].hooks,
        }
      : null,
    tickLower: ticks?.tickLower ?? null,
    tickUpper: ticks?.tickUpper ?? null,
  };
}

async function fetchTokenViews(
  client: PublicClient,
  addresses: ContractAddresses,
  positions: PositionView[],
): Promise<TokenView[]> {
  const unique = new Map<string, Address>();
  for (const position of positions) {
    if (!position.pool) continue;
    unique.set(position.pool.currency0.toLowerCase(), position.pool.currency0);
    unique.set(position.pool.currency1.toLowerCase(), position.pool.currency1);
  }

  return Promise.all(
    [...unique.values()].map(async (address) => {
      const results = await Promise.allSettled([
        client.readContract({ address, abi: erc20SymbolAbi, functionName: "symbol" }),
        client.readContract({
          address: addresses.mandateManager,
          abi: mandateManagerAbi,
          functionName: "tokenApproved",
          args: [address],
        }),
      ]);
      throwIfNetworkFailure(results);
      return { address, symbol: valueOrNull(results[0]), approved: valueOrNull(results[1]) };
    }),
  );
}

export function useRegisteredPositions(): LiveState<RegisteredPositions> {
  const client = usePublicClient({ chainId: anvil.id });

  const query = useQuery({
    queryKey: ["mandate", "registered-positions", contractConfig.ok ? contractConfig.addresses : null],
    enabled: contractConfig.ok && Boolean(client),
    retry: false,
    refetchInterval: 10_000,
    queryFn: () => {
      if (!contractConfig.ok || !client) throw new Error("Contract configuration is not available");
      return fetchRegisteredPositions(client as PublicClient, contractConfig.addresses);
    },
  });

  return toLiveState(query);
}
