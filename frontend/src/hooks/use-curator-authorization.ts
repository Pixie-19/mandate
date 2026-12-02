"use client";

import {
  useManagerAuthorization,
  type BlockReason,
  type ManagerAuthorization,
} from "@/hooks/use-manager-authorization";

export type { BlockReason };

/** Kept so the curator forms and the banner keep their shape. The role check lives in useManagerAuthorization. */
export type CuratorAuthorization = ManagerAuthorization;

/**
 * Whether the connected wallet may send a curator transaction.
 * `requireUnpaused` is true only for createPosition. decreasePosition and collectPositionFees
 * check the curator but not the pause flag, so they stay available while paused.
 */
export function useCuratorAuthorization({ requireUnpaused }: { requireUnpaused: boolean }): CuratorAuthorization {
  return useManagerAuthorization({ role: "curator", requireUnpaused });
}
