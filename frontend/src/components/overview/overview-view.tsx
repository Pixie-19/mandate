"use client";

import Link from "next/link";

import { AddressText } from "@/components/live/address-text";
import { Notice } from "@/components/live/notice";
import { ReadGate } from "@/components/live/read-gate";
import { StatCard } from "@/components/live/stat-card";
import { anvil, configuredRpcUrl } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useManagerConfig, type ManagerConfig } from "@/hooks/use-manager-config";
import { useRegisteredPositions } from "@/hooks/use-registered-positions";
import { useRpcStatus } from "@/hooks/use-rpc-status";
import { useWalletRole, type WalletRole } from "@/hooks/use-wallet-role";
import { formatInteger } from "@/lib/format";

const roleCopy: Record<WalletRole, { label: string; detail: string }> = {
  disconnected: {
    label: "Disconnected",
    detail: "No wallet is connected. Public contract state is still read directly from the RPC.",
  },
  owner: { label: "Owner", detail: "This wallet is MandateManager.owner()." },
  curator: { label: "Curator", detail: "This wallet is MandateManager.curator()." },
  both: { label: "Owner and curator", detail: "This wallet is both MandateManager.owner() and curator()." },
  none: {
    label: "Connected wallet, no privileged role",
    detail: "This wallet is neither the owner nor the curator.",
  },
  unknown: {
    label: "Connected wallet, role unknown",
    detail: "The owner and curator could not be read, so no role can be assigned.",
  },
};

function WalletRoleCard() {
  const { role, address, walletChainId, onConfiguredChain } = useWalletRole();
  const copy = roleCopy[role];

  return (
    <StatCard
      label="Connected wallet role"
      value={copy.label}
      hint={
        <>
          <p>{copy.detail}</p>
          {address ? <AddressText address={address} className="mt-2 block" /> : null}
          {onConfiguredChain === false ? (
            <p className="mt-2 text-warning">
              Wallet is on chain {walletChainId}. Reads here use {anvil.name} ({anvil.id}) regardless.
            </p>
          ) : null}
        </>
      }
    />
  );
}

function RpcCard() {
  const { status, blockNumber, reportedChainId } = useRpcStatus();

  const labels = {
    checking: "Checking",
    online: "Reachable",
    offline: "Unreachable",
    "wrong-chain": "Wrong chain",
  } as const;

  return (
    <StatCard
      label="RPC"
      value={labels[status]}
      hint={
        <>
          <p className="break-all">{configuredRpcUrl}</p>
          {status === "online" && blockNumber !== null ? <p className="mt-1">Block {formatInteger(blockNumber)}</p> : null}
          {status === "wrong-chain" ? (
            <p className="mt-1 text-warning">
              The RPC reports chain {reportedChainId}, expected {anvil.id}.
            </p>
          ) : null}
        </>
      }
    />
  );
}

function ManagerSection({ data }: { data: ManagerConfig }) {
  const positions = useRegisteredPositions();
  const failedChecks = data.checks.filter((check) => check.matches === false);
  const unreadChecks = data.checks.filter((check) => check.matches === null);

  let positionCount: string;
  let positionHint: string | undefined;
  if (positions.status === "success") {
    const count = positions.data.positions.length;
    positionCount = positions.data.truncated ? `${formatInteger(count)}+` : formatInteger(count);
    positionHint = positions.data.positionManager
      ? "Read from MandateManager.positionTokenIds"
      : "Position infrastructure is not configured";
  } else if (positions.status === "loading") {
    positionCount = "…";
  } else {
    positionCount = "Unavailable";
    positionHint = "The position registry could not be read.";
  }

  return (
    <>
      {failedChecks.length > 0 ? (
        <Notice tone="warning" role="alert" title="Configuration does not match the chain">
          <ul className="list-disc pl-5">
            {failedChecks.map((check) => (
              <li key={check.label}>{check.label}.</li>
            ))}
          </ul>
          <p className="mt-2">
            The addresses in <code>.env.local</code> may come from a different deployment.
          </p>
        </Notice>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Manager status"
          value={<span className={data.paused ? "text-warning" : "text-accent-strong"}>{data.paused ? "Paused" : "Active"}</span>}
          hint="MandateManager.paused()"
        />
        <StatCard
          label="Registered positions"
          value={positionCount}
          hint={positionHint}
        />
        <StatCard
          label="Permitted tick range"
          value={`${formatInteger(data.minTick)} to ${formatInteger(data.maxTick)}`}
          hint="minTick and maxTick. Inclusive bounds."
        />
        <StatCard
          label="Position infrastructure"
          value={
            <span className={data.infrastructureConfigured ? "text-accent-strong" : "text-warning"}>
              {data.infrastructureConfigured ? "Configured" : "Not configured"}
            </span>
          }
          hint="positionInfrastructureConfigured()"
        />
        <StatCard
          label="Owner"
          value={<AddressText address={data.owner} className="font-sans text-sm" />}
          hint="Can pause and change the curator and tick bounds."
        />
        <StatCard
          label="Curator"
          value={<AddressText address={data.curator} className="font-sans text-sm" />}
          hint="Can create and manage positions inside the bounds."
        />
        <StatCard
          label="Mandate hook"
          value={<AddressText address={data.mandateHook} className="font-sans text-sm" />}
          hint="MandateManager.mandateHook()"
        />
        <WalletRoleCard />
      </div>

      <section className="rounded-card border border-line bg-surface p-5">
        <h2 className="font-display text-2xl">Wiring</h2>
        <p className="mt-1 text-sm text-muted">Addresses in the environment compared with what the contracts report.</p>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
          <dt className="text-muted">MandateManager</dt>
          <dd>
            <AddressText address={contractConfig.ok ? contractConfig.addresses.mandateManager : ""} />
          </dd>
          <dt className="text-muted">PositionManager</dt>
          <dd>
            <AddressText address={data.positionManager} />
          </dd>
          <dt className="text-muted">Permit2</dt>
          <dd>
            <AddressText address={data.permit2} />
          </dd>
          {contractConfig.ok ? (
            <>
              <dt className="text-muted">PoolManager</dt>
              <dd>
                <AddressText address={contractConfig.addresses.poolManager} />
              </dd>
            </>
          ) : null}
        </dl>
        <ul className="mt-5 flex flex-col gap-2 text-sm">
          {data.checks.map((check) => (
            <li key={check.label} className="flex items-start gap-3">
              <span
                className={
                  check.matches === true ? "text-accent-strong" : check.matches === false ? "text-warning" : "text-muted"
                }
              >
                {check.matches === true ? "Match" : check.matches === false ? "Mismatch" : "Unread"}
              </span>
              <span className="text-muted">{check.label}</span>
            </li>
          ))}
        </ul>
        {unreadChecks.length > 0 ? (
          <p className="mt-3 text-xs text-muted">Unread checks mean that contract call failed. They are not treated as matches.</p>
        ) : null}
      </section>

      <section className="rounded-card border border-line bg-surface p-5">
        <h2 className="font-display text-2xl">Position registry</h2>
        <p className="mt-2 text-sm text-muted">
          Registered NFT ids, ticks, and liquidity are on the{" "}
          <Link href="/positions" className="text-foreground underline underline-offset-4">
            Positions
          </Link>{" "}
          page.
        </p>
      </section>

      <section className="rounded-card border border-line bg-surface p-5">
        <h2 className="font-display text-2xl">Activity</h2>
        <p className="mt-2 text-sm text-muted">
          Event history is not read yet. No transactions or fee totals are shown, because none have been read from the chain.
        </p>
      </section>
    </>
  );
}

export function OverviewView() {
  const manager = useManagerConfig();

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <RpcCard />
        {manager.status !== "success" ? <WalletRoleCard /> : null}
      </div>
      <ReadGate state={manager} loadingLabel="Reading MandateManager…">
        {(data) => <ManagerSection data={data} />}
      </ReadGate>
    </div>
  );
}
