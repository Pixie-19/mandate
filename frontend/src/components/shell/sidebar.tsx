"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { anvil, configuredRpcUrl } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { navItems } from "@/components/shell/navigation";
import { useRpcStatus } from "@/hooks/use-rpc-status";
import { cn } from "@/lib/cn";

const rpcLabels = {
  checking: "checking",
  online: "reachable",
  offline: "unreachable",
  "wrong-chain": "wrong chain",
} as const;

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const rpc = useRpcStatus();

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-5 py-6">
        <p className="font-kicker text-[0.7rem] text-muted">Uniswap v4</p>
        <Link href="/" className="mt-2 block font-display text-3xl tracking-tight" onClick={onNavigate}>
          Mandate
        </Link>
      </div>

      <nav className="flex flex-col gap-1 px-3 py-4" aria-label="Primary">
        {navItems.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-lg px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                active ? "bg-surface-raised text-foreground" : "text-muted hover:bg-surface-raised hover:text-foreground",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-line px-5 py-5">
        <p className="font-kicker text-[0.68rem] text-muted">Configured network</p>
        <p className="mt-2 text-sm">
          {anvil.name} · {anvil.id}
        </p>
        <p className="mt-1 break-all text-xs text-muted">{configuredRpcUrl}</p>
        <p className="mt-3 text-xs text-muted">
          RPC: {rpcLabels[rpc.status]}
          {rpc.status === "online" && rpc.blockNumber !== null ? ` · block ${rpc.blockNumber.toString()}` : ""}
        </p>
        <p className="mt-1 text-xs text-muted">
          Contracts: {contractConfig.ok ? "addresses set" : "configuration incomplete"}
        </p>
      </div>
    </div>
  );
}
