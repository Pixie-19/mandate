import type { UseQueryResult } from "@tanstack/react-query";

import { contractConfig, type ConfigIssue } from "@/config/contracts";
import { classifyReadError, type ReadFailure } from "@/lib/errors";

/**
 * One shape for every live read, so pages handle each case the same way.
 * `refreshFailed` is true when a background refresh failed but the last good data is still shown.
 */
export type LiveState<T> =
  | { status: "config-error"; issues: ConfigIssue[] }
  | { status: "loading" }
  | { status: "error"; failure: ReadFailure; retry: () => void }
  | { status: "success"; data: T; refreshFailed: boolean; refetch: () => void };

export function toLiveState<T>(query: UseQueryResult<T, Error>): LiveState<T> {
  if (!contractConfig.ok) return { status: "config-error", issues: contractConfig.issues };

  if (query.data !== undefined) {
    return {
      status: "success",
      data: query.data,
      refreshFailed: query.isError,
      refetch: () => void query.refetch(),
    };
  }

  if (query.isError) {
    return { status: "error", failure: classifyReadError(query.error), retry: () => void query.refetch() };
  }

  return { status: "loading" };
}
