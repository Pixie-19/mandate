"use client";

import { useAccount } from "wagmi";

import { anvil } from "@/config/chains";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { sameAddress } from "@/lib/format";

export type WalletRole =
  | "disconnected" // no wallet connected
  | "owner"
  | "curator"
  | "both"
  | "none" // connected, matches neither role
  | "unknown"; // connected, but owner and curator could not be read

/**
 * The role is the connected address compared with MandateManager.owner() and curator().
 * Nothing here is hardcoded. A wallet is not needed to read public state.
 */
export function useWalletRole() {
  const { address, isConnected, chainId } = useAccount();
  const manager = useManagerConfig();

  let role: WalletRole = "disconnected";

  if (isConnected && address) {
    if (manager.status !== "success") {
      role = "unknown";
    } else {
      const isOwner = sameAddress(address, manager.data.owner);
      const isCurator = sameAddress(address, manager.data.curator);
      role = isOwner && isCurator ? "both" : isOwner ? "owner" : isCurator ? "curator" : "none";
    }
  }

  return {
    role,
    address: isConnected ? address : undefined,
    walletChainId: isConnected ? chainId : undefined,
    onConfiguredChain: isConnected ? chainId === anvil.id : undefined,
  };
}
