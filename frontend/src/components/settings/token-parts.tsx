"use client";

import { maxUint160, maxUint256 } from "viem";

import { Field, inputClass } from "@/components/ui/field";
import type { ReadFailure } from "@/lib/errors";
import type { ApprovalFacts } from "@/lib/approval";
import { formatDeadlineLocal } from "@/lib/deadline";

export type KnownToken = { address: string; symbol: string | null; approved: boolean | null };

/** A typed token address, with the tokens already seen in registered positions offered as shortcuts. */
export function TokenInput({
  value,
  onChange,
  known,
  disabled,
  hint,
}: {
  value: string;
  onChange: (next: string) => void;
  known: KnownToken[];
  disabled?: boolean;
  hint: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Field label="Token address" hint={hint}>
        <input
          className={inputClass}
          placeholder="0x…"
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {known.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Tokens in registered positions:</span>
          {known.map((token) => (
            <button
              key={token.address}
              type="button"
              disabled={disabled}
              onClick={() => onChange(token.address)}
              className="rounded-full border border-line px-2.5 py-1 text-foreground hover:border-accent disabled:opacity-50"
            >
              {token.symbol ?? token.address.slice(0, 8)} ·{" "}
              {token.approved === null ? "unknown" : token.approved ? "approved" : "not approved"}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function describeErc20Allowance(value: bigint | null): string {
  if (value === null) return "unreadable";
  if (value === 0n) return "0 (none)";
  if (value === maxUint256) return "unlimited (uint256 max). It does not expire. Permit2 is the gate";
  return value.toString();
}

/** The two approval layers for the typed token, read live. Shown before and after a change. */
export function ApprovalFactsView({
  facts,
  failure,
  loading,
  reference,
}: {
  facts: ApprovalFacts | null;
  failure: ReadFailure | null;
  loading: boolean;
  reference: bigint | null;
}) {
  if (failure) {
    return (
      <p className="text-sm text-warning">
        {failure.title}: {failure.detail}
      </p>
    );
  }
  if (loading) return <p className="text-sm text-muted">Reading the token from the chain…</p>;
  if (!facts) return null;

  if (!facts.hasCode) {
    return <p className="text-sm text-warning">No contract exists at this address.</p>;
  }

  const permit = facts.permit2;
  let permitText = "unreadable";
  if (permit) {
    const amount = permit.amount === maxUint160 ? "uint160 max" : permit.amount.toString();
    if (permit.amount === 0n) permitText = "0 (none)";
    else {
      const expired = reference !== null && BigInt(permit.expiration) <= reference;
      permitText = `${amount}, ${expired ? "expired" : "until"} ${formatDeadlineLocal(BigInt(permit.expiration))} (unix ${permit.expiration})`;
    }
  }

  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[minmax(11rem,auto)_1fr]">
      <dt className="text-muted">Token</dt>
      <dd>{facts.symbol ?? "no symbol()"}</dd>
      <dt className="text-muted">tokenApproved</dt>
      <dd className={facts.tokenApproved ? "text-accent-strong" : "text-foreground"}>
        {facts.tokenApproved === null ? "unreadable" : String(facts.tokenApproved)}
      </dd>
      <dt className="text-muted">ERC-20 allowance, manager to Permit2</dt>
      <dd className="break-words">{describeErc20Allowance(facts.erc20Allowance)}</dd>
      <dt className="text-muted">Permit2 allowance, manager to PositionManager</dt>
      <dd className="break-words">{permitText}</dd>
    </dl>
  );
}
