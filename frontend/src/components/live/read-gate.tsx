"use client";

import type { ReactNode } from "react";

import { Notice } from "@/components/live/notice";
import { Button } from "@/components/ui/button";
import type { LiveState } from "@/hooks/live-state";

/**
 * Renders the loading, configuration-error, and read-error states for a live read.
 * `children` only runs when real data has been read from the chain.
 */
export function ReadGate<T>({
  state,
  loadingLabel,
  children,
}: {
  state: LiveState<T>;
  loadingLabel: string;
  children: (data: T) => ReactNode;
}) {
  if (state.status === "config-error") {
    return (
      <Notice tone="error" role="alert" title="Contract configuration incomplete">
        <p>No data is shown until every address is set. Nothing is read from the chain.</p>
        <ul className="mt-2 list-disc pl-5">
          {state.issues.map((issue) => (
            <li key={issue.variable}>{issue.message}</li>
          ))}
        </ul>
        <p className="mt-2">
          Copy <code>.env.example</code> to <code>.env.local</code>, fill in the addresses, and restart{" "}
          <code>npm run dev</code>.
        </p>
      </Notice>
    );
  }

  if (state.status === "loading") {
    return (
      <div role="status" aria-live="polite" className="rounded-card border border-line bg-surface px-4 py-6 text-sm text-muted">
        {loadingLabel}
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <Notice tone="error" role="alert" title={state.failure.title}>
        <p>{state.failure.detail}</p>
        <Button className="mt-3" variant="secondary" onClick={state.retry}>
          Retry
        </Button>
      </Notice>
    );
  }

  return (
    <>
      {state.refreshFailed ? (
        <Notice tone="warning" role="status" title="Latest refresh failed">
          Showing the last values that were read. They may be out of date.
        </Notice>
      ) : null}
      {children(state.data)}
    </>
  );
}
