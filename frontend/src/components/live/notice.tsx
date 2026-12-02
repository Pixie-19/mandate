import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

type Tone = "neutral" | "warning" | "error" | "success";

const toneClasses: Record<Tone, string> = {
  neutral: "text-muted",
  warning: "text-warning",
  error: "text-red-300",
  success: "text-accent-strong",
};

export function Notice({
  tone = "neutral",
  title,
  children,
  role,
}: {
  tone?: Tone;
  title: string;
  children?: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div role={role} className="rounded-card border border-line bg-surface px-4 py-3">
      <p className={cn("font-kicker text-[0.68rem]", toneClasses[tone])}>{title}</p>
      {children ? <div className="mt-1 text-sm text-muted">{children}</div> : null}
    </div>
  );
}
