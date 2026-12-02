"use client";

import { useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { anvil } from "@/config/chains";
import { useManagerAuthorization } from "@/hooks/use-manager-authorization";
import { useManagerTransaction } from "@/hooks/use-manager-transaction";
import type { PreparedCall } from "@/lib/manager-calls";
import { describeTxError } from "@/lib/tx-errors";

/** What reading the chain after a confirmed receipt showed. Only "verified" is ever reported as success. */
export type ActionResult = {
  status: "verified" | "mismatch" | "unreadable";
  title: string;
  /** Facts read back from the chain, shown when verified. */
  lines: string[];
  /** Each mismatch, or the reason the read-back failed. */
  problems: string[];
};

/**
 * One owner action's whole lifecycle: review, confirm, receipt, read-back.
 * It reuses the Stage 8C transaction hook, so the module-level lock, the re-check against the chain, the
 * simulation, and the wallet and receipt handling are exactly the same ones the curator forms use.
 * `R` is whatever the card needs to remember about its review.
 */
export function useOwnerAction<R>({
  requireUnpaused,
  pausedMessage,
}: {
  /** True when the contract function reverts with ContractPaused while paused. */
  requireUnpaused: boolean;
  pausedMessage: string;
}) {
  const auth = useManagerAuthorization({ role: "owner", requireUnpaused, pausedMessage });
  const tx = useManagerTransaction();
  const client = usePublicClient({ chainId: anvil.id });

  const [review, setReview] = useState<R | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  // A review is only valid for the wallet, chain, owner, and pause state it was made under.
  // If authorization is lost, drop it, so it cannot come back later with stale values.
  const [wasReady, setWasReady] = useState(auth.ready);
  if (wasReady !== auth.ready) {
    setWasReady(auth.ready);
    if (!auth.ready && !tx.busy && !verifying) {
      setReview(null);
      setResult(null);
    }
  }

  const open = (next: R) => {
    tx.reset();
    setResult(null);
    setReview(next);
  };

  const close = () => {
    tx.reset();
    setReview(null);
    setResult(null);
  };

  /**
   * Sends `prepared`, then reads the chain with `verify` once there is a successful receipt.
   * A failure to read is reported as "unreadable", never as success and never as a mismatch.
   */
  const confirm = async (prepared: PreparedCall, verify: (client: PublicClient) => Promise<ActionResult>) => {
    if (!client) return;
    const receipt = await tx.execute(prepared, { requireUnpaused, role: "owner", pausedDetail: pausedMessage });
    if (!receipt) return;

    setVerifying(true);
    try {
      setResult(await verify(client as PublicClient));
    } catch (error) {
      setResult({
        status: "unreadable",
        title: "Confirmed on-chain. The result could not be read back",
        lines: [],
        problems: [describeTxError(error).detail],
      });
    } finally {
      setVerifying(false);
    }
  };

  const confirmedWithoutResult = tx.state.phase === "confirmed" && result === null;
  const verification: "pending" | "ok" | "failed" | undefined = result
    ? result.status === "verified"
      ? "ok"
      : "failed"
    : verifying || confirmedWithoutResult
      ? "pending"
      : undefined;

  const finished = tx.state.phase === "confirmed" || tx.state.phase === "failed";

  return { auth, tx, review, result, verification, finished, locked: tx.busy || verifying, open, close, confirm };
}
