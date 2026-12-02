"use client";

import { AddressText } from "@/components/live/address-text";
import { ReadGate } from "@/components/live/read-gate";
import { ApproveTokenCard } from "@/components/settings/approve-token-card";
import { CuratorCard } from "@/components/settings/curator-card";
import { PauseCard } from "@/components/settings/pause-card";
import { RevokeTokenCard } from "@/components/settings/revoke-token-card";
import { TickBoundsCard } from "@/components/settings/tick-bounds-card";
import type { KnownToken } from "@/components/settings/token-parts";
import { AuthorizationBanner } from "@/components/tx/authorization-banner";
import { useManagerAuthorization } from "@/hooks/use-manager-authorization";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { useRegisteredPositions } from "@/hooks/use-registered-positions";
import { useWalletRole } from "@/hooks/use-wallet-role";
import type { PositionRange } from "@/lib/admin-validation";

export function SettingsView() {
  const manager = useManagerConfig();
  const positions = useRegisteredPositions();
  const { role } = useWalletRole();
  // Wallet, chain, and owner checks, shown once for the page. Each card adds the pause rule for its own action.
  const ownerAuth = useManagerAuthorization({ role: "owner", requireUnpaused: false });

  const known: KnownToken[] = positions.status === "success" ? positions.data.tokens : [];
  const ranges: PositionRange[] =
    positions.status === "success"
      ? positions.data.positions
          .filter((p) => p.registered === true)
          .map((p) => ({ tokenId: p.tokenId, tickLower: p.tickLower, tickUpper: p.tickUpper }))
      : [];

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <ReadGate state={manager} loadingLabel="Reading MandateManager…">
        {(data) => (
          <>
            <p className="text-sm text-muted">
              Current values are read from the chain. The controls below send owner-only transactions to MandateManager,
              signed in your own wallet. Each one is reviewed first, simulated, and reported as done only after the
              receipt and the new on-chain value are confirmed.
              {role === "owner" || role === "both" ? " The connected wallet is the owner." : ""}
            </p>

            <AuthorizationBanner auth={ownerAuth} />

            <PauseCard paused={data.paused} />

            <CuratorCard curator={data.curator} owner={data.owner} />

            <TickBoundsCard minTick={data.minTick} maxTick={data.maxTick} paused={data.paused} positions={ranges} />

            <ApproveTokenCard
              paused={data.paused}
              infrastructureConfigured={data.infrastructureConfigured}
              permit2={data.permit2}
              positionManager={data.positionManager}
              known={known}
            />

            <RevokeTokenCard
              infrastructureConfigured={data.infrastructureConfigured}
              permit2={data.permit2}
              positionManager={data.positionManager}
              known={known}
            />

            <section className="rounded-card border border-line bg-surface p-5">
              <h2 className="font-display text-2xl">Owner</h2>
              <p className="mt-2 text-sm">
                <AddressText address={data.owner} />
              </p>
              <p className="mt-2 text-sm text-muted">
                Read-only. The contract has no function to transfer ownership, so there is nothing to change here.
              </p>
            </section>
          </>
        )}
      </ReadGate>
    </div>
  );
}
