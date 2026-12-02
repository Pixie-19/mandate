import type { ReactNode } from "react";

export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-5">
      <p className="font-kicker text-[0.68rem] text-muted">{label}</p>
      <div className="mt-3 font-display text-3xl leading-tight break-words">{value}</div>
      {hint ? <div className="mt-2 text-xs text-muted">{hint}</div> : null}
    </section>
  );
}
