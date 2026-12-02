"use client";

import { Notice } from "@/components/live/notice";
import { Field, inputClass } from "@/components/ui/field";
import type { PositionSelection } from "@/hooks/use-position-selection";
import { formatInteger } from "@/lib/format";

/** Offers only positions that MandateManager's registry confirms. */
export function PositionPicker({
  selection,
  value,
  onChange,
  disabled,
}: {
  selection: PositionSelection;
  value: string;
  onChange: (tokenId: string) => void;
  disabled?: boolean;
}) {
  const { state, registered } = selection;

  if (state.status === "config-error" || state.status === "error") {
    return (
      <Notice tone="warning" role="alert" title="Registered positions could not be read">
        {state.status === "error" ? state.failure.detail : "Contract addresses are not configured."}
      </Notice>
    );
  }
  if (state.status === "loading") return <p className="text-sm text-muted">Reading registered positions…</p>;

  if (registered.length === 0) {
    return (
      <Notice title="No registered positions">
        MandateManager has no positions yet. Create one first. Positions that are not in the registry can never be
        acted on here.
      </Notice>
    );
  }

  const symbolOf = (address: string | undefined) =>
    state.data.tokens.find((t) => t.address.toLowerCase() === address?.toLowerCase())?.symbol ?? "?";

  return (
    <Field label="Position" hint="Registered Mandate positions only.">
      <select className={inputClass} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a position</option>
        {registered.map((p) => (
          <option key={p.tokenId.toString()} value={p.tokenId.toString()}>
            #{p.tokenId.toString()} · {symbolOf(p.pool?.currency0)}/{symbolOf(p.pool?.currency1)} · liquidity{" "}
            {p.liquidity === null ? "unavailable" : formatInteger(p.liquidity)}
          </option>
        ))}
      </select>
    </Field>
  );
}
