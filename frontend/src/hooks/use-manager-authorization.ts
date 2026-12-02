"use client";

import type { Address } from "viem";
import { useAccount } from "wagmi";

import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { sameAddress, shortAddress } from "@/lib/format";

export type ManagerRole = "curator" | "owner";

export type BlockReason =
  | "config" // an address variable is missing or invalid
  | "loading" // the manager has not been read yet
  | "unreachable" // the manager could not be read
  | "disconnected"
  | "wrong-chain"
  | "not-curator"
  | "not-owner"
  | "paused";

export type ManagerAuthorization =
  | { ready: false; reason: BlockReason; title: string; message: string }
  | { ready: true; role: ManagerRole; account: Address; curator: Address; owner: Address; paused: boolean };

export type AuthorizationOptions = {
  /** Which on-chain address must equal the connected wallet. */
  role: ManagerRole;
  /** True when the contract function reverts with ContractPaused while paused. */
  requireUnpaused: boolean;
  /** Said when the action is blocked by the pause flag. */
  pausedMessage?: string;
};

const DEFAULT_PAUSED_MESSAGE =
  "createPosition is blocked while paused. The owner must unpause first. Decrease and collect remain available.";

/**
 * Decides whether the connected wallet may send a transaction that needs `role`.
 * A connected wallet is never authorized on its own. In order, this checks that addresses are configured,
 * the manager can be read, a wallet is connected, the wallet is on Anvil, the wallet address equals the
 * on-chain owner() or curator(), and the action is allowed under the current pause state.
 */
export function useManagerAuthorization({
  role,
  requireUnpaused,
  pausedMessage = DEFAULT_PAUSED_MESSAGE,
}: AuthorizationOptions): ManagerAuthorization {
  const manager = useManagerConfig();
  const { address, isConnected, chainId } = useAccount();
  const roleName = role === "owner" ? "owner" : "curator";

  if (!contractConfig.ok) {
    return {
      ready: false,
      reason: "config",
      title: "Contract configuration incomplete",
      message: "Set the contract addresses in .env.local and restart the dev server. No transaction can be built until then.",
    };
  }

  if (manager.status === "config-error") {
    return {
      ready: false,
      reason: "config",
      title: "Contract configuration incomplete",
      message: "Set the contract addresses in .env.local and restart the dev server.",
    };
  }

  if (manager.status === "loading") {
    return { ready: false, reason: "loading", title: "Reading MandateManager", message: "Waiting for the manager's state." };
  }

  if (manager.status === "error") {
    return {
      ready: false,
      reason: "unreachable",
      title: manager.failure.title,
      message: `${manager.failure.detail} Transactions are disabled until the manager can be read.`,
    };
  }

  if (!isConnected || !address) {
    return {
      ready: false,
      reason: "disconnected",
      title: "Wallet not connected",
      message: `Connect the ${roleName} wallet to send transactions. You can still read everything without one.`,
    };
  }

  if (chainId !== anvil.id) {
    return {
      ready: false,
      reason: "wrong-chain",
      title: "Wallet is on the wrong network",
      message: `Your wallet is on chain ${chainId}. Switch it to ${anvil.name} (chain ${anvil.id}). This app will not switch networks for you or send on another chain.`,
    };
  }

  const { curator, owner, paused } = manager.data;
  const required = role === "owner" ? owner : curator;

  if (!sameAddress(address, required)) {
    return {
      ready: false,
      reason: role === "owner" ? "not-owner" : "not-curator",
      title: `Connected wallet is not the ${roleName}`,
      message: `${shortAddress(address)} is not the ${roleName}. Only ${required} can send these transactions. Connecting does not grant access.`,
    };
  }

  if (requireUnpaused && paused) {
    return { ready: false, reason: "paused", title: "MandateManager is paused", message: pausedMessage };
  }

  return { ready: true, role, account: address, curator, owner, paused };
}
