import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  HttpRequestError,
  TimeoutError,
} from "viem";

import { configuredRpcUrl } from "@/config/chains";

export type ReadFailureKind = "unavailable" | "no-contract" | "reverted" | "unknown";

export type ReadFailure = {
  kind: ReadFailureKind;
  title: string;
  detail: string;
};

/** True when the RPC could not be reached at all, as opposed to a contract answering with a failure. */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof BaseError) {
    return error.walk((e) => e instanceof HttpRequestError || e instanceof TimeoutError) !== null;
  }
  return error instanceof TypeError && /fetch|network/i.test(error.message);
}

export function classifyReadError(error: unknown): ReadFailure {
  if (isNetworkFailure(error)) {
    return {
      kind: "unavailable",
      title: "Anvil is not reachable",
      detail: `${configuredRpcUrl} did not return a valid response. Start Anvil if it is stopped. This page refreshes on its own.`,
    };
  }

  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof ContractFunctionZeroDataError) !== null) {
      return {
        kind: "no-contract",
        title: "No contract at a configured address",
        detail:
          "A call returned no data. Anvil may have been restarted, or an address in .env.local is from a different deployment.",
      };
    }

    if (error.walk((e) => e instanceof ContractFunctionRevertedError) !== null) {
      return {
        kind: "reverted",
        title: "A contract call reverted",
        detail: error.shortMessage,
      };
    }

    return { kind: "unknown", title: "Read failed", detail: error.shortMessage };
  }

  return {
    kind: "unknown",
    title: "Read failed",
    detail: error instanceof Error ? error.message : "Unknown error",
  };
}
