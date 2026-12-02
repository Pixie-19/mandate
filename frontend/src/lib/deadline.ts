/**
 * Deadlines are unix seconds, compared by the contract against block.timestamp.
 * A deadline equal to the current timestamp is already expired (`deadline <= block.timestamp` reverts).
 */
export type DeadlineChoice = { kind: "preset"; minutes: number } | { kind: "custom"; localValue: string };

export const DEADLINE_PRESETS: readonly { minutes: number; label: string }[] = [
  { minutes: 5, label: "5 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 1440, label: "24 hours" },
];

export const DEFAULT_DEADLINE: DeadlineChoice = { kind: "preset", minutes: 30 };

/**
 * The time a deadline is judged against. A local node's last block can be hours old while its
 * next block takes the wall-clock time, so use whichever is later.
 */
export function referenceTimestamp(nowSeconds: number, latestBlockTimestamp: bigint | null): bigint {
  const now = BigInt(Math.floor(nowSeconds));
  return latestBlockTimestamp !== null && latestBlockTimestamp > now ? latestBlockTimestamp : now;
}

/** Turns the form choice into unix seconds. A preset counts from `referenceSeconds`. Null if a custom value is not a date. */
export function resolveDeadline(choice: DeadlineChoice, referenceSeconds: bigint): bigint | null {
  if (choice.kind === "preset") return referenceSeconds + BigInt(choice.minutes) * 60n;

  const millis = new Date(choice.localValue).getTime();
  if (!choice.localValue || Number.isNaN(millis)) return null;
  return BigInt(Math.floor(millis / 1000));
}

export function formatDeadlineLocal(unixSeconds: bigint): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleString();
}

export function describeDeadlineOffset(deadline: bigint, reference: bigint): string {
  const delta = Number(deadline - reference);
  if (delta <= 0) return `${formatDuration(-delta)} ago`;
  return `in ${formatDuration(delta)}`;
}

function formatDuration(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}
