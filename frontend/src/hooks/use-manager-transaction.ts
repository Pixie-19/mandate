"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Hex, PublicClient, TransactionReceipt } from "viem";
import { useAccount, usePublicClient, useSendTransaction } from "wagmi";

import { mandateManagerAbi } from "@/abi/mandate-manager";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import type { PreparedCall } from "@/lib/manager-calls";
import { sameAddress } from "@/lib/format";
import { describeTxError, type TxFailure } from "@/lib/tx-errors";
import type { ManagerRole } from "@/hooks/use-manager-authorization";

export type TxPhase =
  | "idle"
  | "checking" // re-reading the owner or curator and simulating the call
  | "awaiting-signature" // the wallet is asking the user to sign
  | "confirming" // signed and broadcast, waiting for a receipt
  | "confirmed" // a receipt with status success exists
  | "failed";

export type TxState = {
  phase: TxPhase;
  /** The action name shown in the UI. */
  action: string | null;
  hash: Hex | null;
  receipt: TransactionReceipt | null;
  failure: TxFailure | null;
};

const IDLE: TxState = { phase: "idle", action: null, hash: null, receipt: null, failure: null };

/** One curator transaction at a time across the whole app. A second submit is refused, not queued. */
const lock = { busy: false };

const RECEIPT_TIMEOUT_MS = 60_000;
/** Pause between receipt attempts, so a failing or unreachable node is never polled in a tight loop. */
const RETRY_DELAY_MS = 5_000;

/**
 * Waits for the receipt of a transaction that was already sent, and returns only when it has one.
 * It does not give up. A timeout, an RPC error, or a node that does not know the hash yet are all treated as
 * "still unresolved": one node not finding a transaction is not proof that it was dropped, and releasing the lock
 * on a guess could let the same operation be sent twice. The cost is that a transaction that was truly dropped
 * leaves the shared lock held until the page is reloaded. The transaction is never resent or replaced.
 */
async function waitUntilResolved(client: PublicClient, hash: Hex): Promise<TransactionReceipt> {
  for (;;) {
    try {
      return await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

export type ExecuteOptions = {
  /** True when the contract refuses the call while paused (createPosition, updateTickBounds, approveToken). */
  requireUnpaused: boolean;
  /** Whose address must match the wallet. Defaults to the curator. Owner functions pass "owner". */
  role?: ManagerRole;
  /** Said when the pause flag stops the call. */
  pausedDetail?: string;
};

/**
 * Sends one MandateManager transaction with the connected wallet.
 *
 * Order of events, and the only order in which anything is reported:
 *   1. checks     wallet connected, on Anvil, equal to the on-chain owner or curator, manager not paused if required
 *   2. simulate   eth_call from the connected account. A revert is decoded and stops here. The wallet is never asked.
 *   3. sign       the wallet shows its own confirmation
 *   4. receipt    waited for. "confirmed" is set only when receipt.status is "success". Once a hash exists the
 *                 outcome is unknown until a receipt arrives, however long that takes: the phase stays
 *                 "confirming", the hash is kept, and the shared lock stays held, so no second transaction can
 *                 be sent. See `waitUntilResolved`.
 *
 * It never switches the wallet's network. A wallet on another chain is stopped at step 1.
 */
export function useManagerTransaction() {
  const client = usePublicClient({ chainId: anvil.id });
  const { address, isConnected, chainId } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>(IDLE);

  const reset = useCallback(() => {
    if (!lock.busy) setState(IDLE);
  }, []);

  const execute = useCallback(
    async (prepared: PreparedCall, options: ExecuteOptions): Promise<TransactionReceipt | null> => {
      if (lock.busy) {
        setState({
          ...IDLE,
          phase: "failed",
          action: prepared.action,
          failure: {
            kind: "unknown",
            title: "Another transaction is in progress",
            detail: "Wait for it to finish before sending another.",
          },
        });
        return null;
      }

      lock.busy = true;
      const fail = (failure: TxFailure, hash: Hex | null = null) =>
        setState({ phase: "failed", action: prepared.action, hash, receipt: null, failure });
      let sentHash: Hex | null = null; // set once the wallet has returned a transaction hash
      let receiptObtained = false; // set once a success or reverted receipt exists for that hash

      try {
        setState({ ...IDLE, phase: "checking", action: prepared.action });

        if (!contractConfig.ok) {
          fail({
            kind: "unknown",
            title: "Contract configuration incomplete",
            detail: "Set the contract addresses in .env.local and restart the dev server.",
          });
          return null;
        }
        if (!client) {
          fail({ kind: "rpc", title: "No RPC client", detail: "The Anvil client is not available." });
          return null;
        }
        if (!isConnected || !address) {
          fail({ kind: "not-connected", title: "Wallet is not connected", detail: "Connect your wallet first. Nothing was sent." });
          return null;
        }
        if (chainId !== anvil.id) {
          fail({
            kind: "wrong-chain",
            title: "Wallet is on the wrong network",
            detail: `Your wallet is on chain ${chainId}. Switch to ${anvil.name} (chain ${anvil.id}). Nothing was sent.`,
          });
          return null;
        }

        const manager = contractConfig.addresses.mandateManager;

        // Re-read authorization from the chain now. The page's copy may be seconds old.
        const role = options.role ?? "curator";
        const [required, paused] = await Promise.all([
          client.readContract({ address: manager, abi: mandateManagerAbi, functionName: role }),
          client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "paused" }),
        ]);
        if (!sameAddress(address, required)) {
          fail({
            kind: "contract",
            title: `Connected wallet is not the ${role}`,
            detail: `The on-chain ${role} is ${required}. Nothing was sent.`,
            errorName: role === "owner" ? "NotOwner" : "NotCurator",
          });
          return null;
        }
        if (options.requireUnpaused && paused) {
          fail({
            kind: "contract",
            title: "MandateManager is paused",
            detail: `${options.pausedDetail ?? "createPosition is blocked while paused."} Nothing was sent.`,
            errorName: "ContractPaused",
          });
          return null;
        }

        await prepared.simulate(client as PublicClient, address, manager);

        setState({ ...IDLE, phase: "awaiting-signature", action: prepared.action });
        // `account` pins the signer to the address checked and simulated above. wagmi refuses the call if the wallet
        // no longer exposes that account, instead of falling back to whichever account is selected now.
        const hash = await sendTransactionAsync({ account: address, to: manager, data: prepared.data, chainId: anvil.id });

        setState({ phase: "confirming", action: prepared.action, hash, receipt: null, failure: null });

        // From here the transaction exists on the network. Until a receipt is in hand its outcome is unknown, so the
        // state stays "confirming" and the lock stays held. `finally` below only releases the lock once it is safe.
        sentHash = hash;
        const receipt = await waitUntilResolved(client as PublicClient, hash);
        receiptObtained = true;

        if (receipt.status !== "success") {
          // Best effort: replay the call just before the block that included it to learn why it reverted.
          let failure: TxFailure = {
            kind: "reverted",
            title: "Transaction reverted on-chain",
            detail: "The transaction was mined and reverted. No state changed except gas.",
          };
          try {
            await prepared.simulate(client as PublicClient, address, manager, receipt.blockNumber - 1n);
          } catch (replayError) {
            const decoded = describeTxError(replayError);
            failure = { ...decoded, title: "Transaction reverted on-chain" };
          }
          setState({ phase: "failed", action: prepared.action, hash, receipt, failure });
          void queryClient.invalidateQueries({ queryKey: ["mandate"] });
          return null;
        }

        setState({ phase: "confirmed", action: prepared.action, hash, receipt, failure: null });
        await queryClient.invalidateQueries({ queryKey: ["mandate"] });
        return receipt;
      } catch (error) {
        // Not expected once a hash exists, because waitUntilResolved does not throw. If it ever happens, do not
        // report a sent transaction with no receipt as failed. The state stays "confirming" and the lock stays held.
        if (sentHash !== null && !receiptObtained) return null;
        fail(describeTxError(error));
        return null;
      } finally {
        // Release only when nothing can be in flight: no hash was ever returned, or its receipt has been obtained.
        if (sentHash === null || receiptObtained) lock.busy = false;
      }
    },
    [address, chainId, client, isConnected, queryClient, sendTransactionAsync],
  );

  const busy = state.phase === "checking" || state.phase === "awaiting-signature" || state.phase === "confirming";

  return { state, execute, reset, busy };
}
