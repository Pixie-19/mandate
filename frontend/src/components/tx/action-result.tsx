import { Notice } from "@/components/live/notice";
import type { ActionResult } from "@/hooks/use-owner-action";

/**
 * The outcome of the read-back. Success is shown only when the chain matches what was requested.
 * A mismatch and a failed read are different, and neither is called success.
 */
export function ActionResultNotice({ result }: { result: ActionResult }) {
  if (result.status === "verified") {
    return (
      <Notice role="status" tone="success" title={result.title}>
        <p>Read back from the chain after the receipt:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {result.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Notice>
    );
  }

  return (
    <Notice
      role="alert"
      tone={result.status === "mismatch" ? "warning" : "neutral"}
      title={
        result.status === "mismatch"
          ? "Confirmed on-chain, but the state is not what was requested"
          : result.title
      }
    >
      <p>
        {result.status === "mismatch"
          ? "No success is claimed. The chain shows:"
          : "No success is claimed. The transaction was mined, but this page could not confirm the new state:"}
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {result.problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </Notice>
  );
}
