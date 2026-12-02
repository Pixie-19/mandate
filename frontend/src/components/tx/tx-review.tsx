import type { ReactNode } from "react";

import { AddressText } from "@/components/live/address-text";
import { Button } from "@/components/ui/button";
import { anvil } from "@/config/chains";
import type { Address } from "viem";

export type ReviewRow = { label: string; value: ReactNode };

/**
 * The summary shown before anything is sent. It lists the call, every parameter, who signs,
 * which contract receives it, and on which chain. Nothing here is submitted until Confirm is pressed.
 */
export function TxReview({
  action,
  signature,
  rows,
  account,
  manager,
  onConfirm,
  onBack,
  disabled,
  confirmLabel = "Confirm and sign in wallet",
  notice,
}: {
  action: string;
  signature: string;
  rows: ReviewRow[];
  account: Address;
  manager: Address;
  onConfirm: () => void;
  onBack: () => void;
  disabled: boolean;
  confirmLabel?: string;
  /** Consequences the signer should read before confirming. */
  notice?: ReactNode;
}) {
  return (
    <section aria-label={`Review ${action}`} className="rounded-card border border-accent/60 bg-surface p-5">
      <p className="font-kicker text-[0.68rem] text-muted">Review before signing</p>
      <h3 className="mt-2 font-display text-2xl">{action}</h3>
      <p className="mt-1 break-all text-xs text-muted">MandateManager.{signature}</p>

      <dl className="mt-4 grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(9rem,auto)_1fr]">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted">{row.label}</dt>
            <dd className="break-words">{row.value}</dd>
          </div>
        ))}
      </dl>

      <dl className="mt-5 grid gap-x-6 gap-y-2.5 border-t border-line pt-4 text-sm sm:grid-cols-[minmax(9rem,auto)_1fr]">
        <dt className="text-muted">Signing account</dt>
        <dd>
          <AddressText address={account} />
        </dd>
        <dt className="text-muted">Target contract</dt>
        <dd>
          MandateManager · <AddressText address={manager} />
        </dd>
        <dt className="text-muted">Network</dt>
        <dd>
          {anvil.name} · chain {anvil.id}
        </dd>
      </dl>

      {notice ? (
        <div className="mt-5 rounded-lg border border-line bg-background px-4 py-3 text-sm text-muted">{notice}</div>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-3">
        <Button onClick={onConfirm} disabled={disabled}>
          {confirmLabel}
        </Button>
        <Button variant="secondary" onClick={onBack} disabled={disabled}>
          Back to edit
        </Button>
      </div>
    </section>
  );
}
