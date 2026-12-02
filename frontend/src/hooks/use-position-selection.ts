"use client";

import { usePoolFacts } from "@/hooks/use-pool-facts";
import { useRegisteredPositions, type PositionView, type RegisteredPositions } from "@/hooks/use-registered-positions";
import { useTokenFacts } from "@/hooks/use-token-facts";
import type { PoolFacts, TokenFacts } from "@/lib/create-validation";
import type { PositionFacts } from "@/lib/position-validation";
import type { LiveState } from "@/hooks/live-state";

export type PositionSelection = {
  state: LiveState<RegisteredPositions>;
  /** Only positions the registry confirms. Anything else is not offered. */
  registered: PositionView[];
  selected: PositionView | null;
  facts: PositionFacts | null;
  pool: PoolFacts | null;
  token0: TokenFacts | null;
  token1: TokenFacts | null;
};

/** The chosen registered position plus the token and pool facts an action needs. */
export function usePositionSelection(tokenIdText: string): PositionSelection {
  const state = useRegisteredPositions();
  const registered = state.status === "success" ? state.data.positions.filter((p) => p.registered === true) : [];
  const selected = registered.find((p) => p.tokenId.toString() === tokenIdText) ?? null;

  const t0 = useTokenFacts(selected?.pool?.currency0 ?? "");
  const t1 = useTokenFacts(selected?.pool?.currency1 ?? "");
  const { pool } = usePoolFacts(selected?.pool ?? null);

  const facts: PositionFacts | null =
    selected && selected.liquidity !== null && selected.ownedByManager !== null
      ? {
          tokenId: selected.tokenId,
          registered: true,
          ownedByManager: selected.ownedByManager,
          liquidity: selected.liquidity,
          decimals0: t0.facts?.decimals ?? null,
          decimals1: t1.facts?.decimals ?? null,
          symbol0: t0.facts?.symbol ?? "token0",
          symbol1: t1.facts?.symbol ?? "token1",
        }
      : null;

  return { state, registered, selected, facts, pool, token0: t0.facts, token1: t1.facts };
}
