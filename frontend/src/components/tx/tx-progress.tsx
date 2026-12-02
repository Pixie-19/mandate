import { Notice } from "@/components/live/notice";
import type { TxState } from "@/hooks/use-manager-transaction";
import { formatInteger } from "@/lib/format";

function HashLine({ hash }: { hash: string }) {
  return (
    <p className="mt-2 break-all text-xs">
      <span className="text-muted">Transaction hash </span>
      <span className="text-foreground">{hash}</span>
    </p>
  );
}

/**
 * Shows exactly where a transaction is. "Confirmed" appears only once a receipt with status success exists.
 * What the transaction changed is reported separately, by the form, after reading the chain.
 */
export function TxProgress({
  state,
  verification,
}: {
  state: TxState;
  /**
   * For actions that check the chain after the receipt. While that check is running, or if it did not
   * match, a mined receipt is shown neutrally, never as success. Leave undefined to keep the plain receipt notice.
   */
  verification?: "pending" | "ok" | "failed";
}) {
  switch (state.phase) {
    case "idle":
      return null;

    case "checking":
      return (
        <Notice role="status" title="Checking">
          Re-reading the curator from the chain and simulating the call. Your wallet has not been asked to sign yet.
        </Notice>
      );

    case "awaiting-signature":
      return (
        <Notice role="status" title="Waiting for your wallet">
          Approve the transaction in your wallet. Nothing is sent until you do.
        </Notice>
      );

    case "confirming":
      return (
        <Notice role="status" title="Submitted. Waiting for confirmation">
          The transaction was signed and broadcast. It is not confirmed yet, and nothing has changed until it is.
          {state.hash ? <HashLine hash={state.hash} /> : null}
        </Notice>
      );

    case "confirmed":
      return (
        <Notice
          role="status"
          tone={verification === "pending" || verification === "failed" ? "neutral" : "success"}
          title={
            verification === "pending"
              ? "Receipt received. Reading the result back"
              : verification === "failed"
                ? "Receipt received. The result was not verified"
                : "Transaction confirmed"
          }
        >
          Mined in block {state.receipt ? formatInteger(state.receipt.blockNumber) : "?"} with status success. Gas used:{" "}
          {state.receipt ? formatInteger(state.receipt.gasUsed) : "?"}.
          {state.hash ? <HashLine hash={state.hash} /> : null}
        </Notice>
      );

    case "failed":
      return (
        <Notice role="alert" tone={state.failure?.kind === "rejected" ? "neutral" : "error"} title={state.failure?.title ?? "Failed"}>
          <p>{state.failure?.detail}</p>
          {state.failure?.errorName ? (
            <p className="mt-1 text-xs">
              Error: <span className="text-foreground">{state.failure.errorName}</span>
            </p>
          ) : null}
          {state.hash ? <HashLine hash={state.hash} /> : null}
        </Notice>
      );
  }
}
