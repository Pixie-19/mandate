"use client";

import { useAccount } from "wagmi";

import { anvil } from "@/config/chains";
import { ConnectButton } from "@/components/wallet/connect-button";
import { useMounted } from "@/hooks/use-mounted";

export function TopBar({ title, onOpenMenu }: { title: string; onOpenMenu: () => void }) {
  const mounted = useMounted();
  // The wallet's own chain. useChainId() would only echo the app's configured chain.
  const { isConnected, chainId } = useAccount();

  const networkLabel = !mounted || !isConnected
    ? `Target ${anvil.name} ${anvil.id}`
    : chainId === anvil.id
      ? `Wallet on ${anvil.name}`
      : `Wallet on chain ${chainId ?? "unknown"}`;

  return (
    <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          className="rounded-lg border border-line px-2.5 py-1.5 text-sm text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
          onClick={onOpenMenu}
        >
          Menu
        </button>
        <div className="min-w-0">
          <p className="font-kicker text-[0.68rem] text-muted">Mandate</p>
          <h1 className="truncate font-display text-2xl tracking-tight sm:text-3xl">{title}</h1>
        </div>
      </div>

      <div className="flex items-center gap-3 sm:gap-4">
        <p className="max-w-28 text-right text-xs text-muted sm:max-w-none">
          <span className="hidden font-kicker text-[0.65rem] sm:block">Network</span>
          <span className="mt-1 block truncate text-sm text-foreground">{networkLabel}</span>
        </p>
        <ConnectButton />
      </div>
    </header>
  );
}
