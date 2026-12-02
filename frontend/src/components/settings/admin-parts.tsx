import type { ReactNode } from "react";

import type { ManagerAuthorization } from "@/hooks/use-manager-authorization";

/** The card shell every Settings section shares. Matches the existing surface, border, and padding. */
export function AdminCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-5">
      <h2 className="font-display text-2xl">{title}</h2>
      {children}
    </section>
  );
}

/** Values read from the chain. Not editable. */
export function CurrentValue({ label = "Current on-chain value", children }: { label?: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="font-kicker text-[0.68rem] text-muted">{label} · read-only</p>
      <div className="mt-1.5 text-sm">{children}</div>
    </div>
  );
}

/** Starts the part of a card that can be changed. A rule and a label make the split obvious. */
export function EditableArea({ label = "Change", children }: { label?: string; children: ReactNode }) {
  return (
    <div className="mt-5 border-t border-line pt-5">
      <p className="font-kicker text-[0.68rem] text-muted">{label} · owner only</p>
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </div>
  );
}

/**
 * Why the action button is off, in one line. The top-of-page banner explains wallet, chain, and owner
 * problems. This says which rule applies to this action, including the pause rule.
 */
export function DisabledReason({ auth }: { auth: ManagerAuthorization }) {
  if (auth.ready) return null;
  return (
    <span className="text-xs text-muted">
      Disabled: {auth.reason === "paused" ? auth.message : `${auth.title.toLowerCase()}.`}
    </span>
  );
}
