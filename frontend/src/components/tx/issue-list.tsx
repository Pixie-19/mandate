import type { Issue } from "@/lib/create-validation";

/** Validation results. Errors block submission. Warnings do not. */
export function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");

  return (
    <div className="flex flex-col gap-3 rounded-card border border-line bg-background px-4 py-3 text-sm">
      {errors.length > 0 ? (
        <div role="alert">
          <p className="font-kicker text-[0.68rem] text-red-300">Fix before submitting</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
            {errors.map((issue) => (
              <li key={issue.message}>{issue.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {warnings.length > 0 ? (
        <div>
          <p className="font-kicker text-[0.68rem] text-warning">Check</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
            {warnings.map((issue) => (
              <li key={issue.message}>{issue.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
