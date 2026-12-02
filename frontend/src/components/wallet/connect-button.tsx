"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";

import { Button } from "@/components/ui/button";
import { useMounted } from "@/hooks/use-mounted";
import { shortAddress } from "@/lib/format";

export function ConnectButton() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();

  if (!mounted) {
    return (
      <Button variant="secondary" disabled>
        Connect Wallet
      </Button>
    );
  }

  if (isConnected && address) {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden text-sm text-muted sm:inline">{shortAddress(address)}</span>
        <Button variant="secondary" onClick={() => disconnect()}>
          Disconnect
        </Button>
      </div>
    );
  }

  const connector = connectors[0];

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        onClick={() => {
          if (connector) connect({ connector });
        }}
        disabled={!connector || isPending}
      >
        {isPending ? "Connecting" : "Connect Wallet"}
      </Button>
      {error ? <span className="max-w-48 text-right text-xs text-warning">{error.message}</span> : null}
    </div>
  );
}
