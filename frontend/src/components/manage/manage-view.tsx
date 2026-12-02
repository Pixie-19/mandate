"use client";

import { useState } from "react";

import { CollectForm } from "@/components/manage/collect-form";
import { CreatePositionForm } from "@/components/manage/create-position-form";
import { DecreaseForm } from "@/components/manage/decrease-form";
import { cn } from "@/lib/cn";

const actions = [
  { id: "create", label: "Create position", Panel: CreatePositionForm },
  { id: "decrease", label: "Decrease liquidity", Panel: DecreaseForm },
  { id: "collect", label: "Collect fees", Panel: CollectForm },
] as const;

type ActionId = (typeof actions)[number]["id"];

export function ManageView() {
  const [active, setActive] = useState<ActionId>("create");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <p className="max-w-3xl text-sm text-muted">
        Every action is a transaction your connected wallet signs and sends to MandateManager. Only the on-chain curator
        can send them. Being connected is not enough. This page checks the chain, shows you the exact call, and only
        reports success after a confirmed receipt.
      </p>

      <div role="tablist" aria-label="Curator action" className="inline-flex w-fit flex-wrap gap-1 rounded-full border border-line bg-surface p-1">
        {actions.map((action) => (
          <button
            key={action.id}
            id={`tab-${action.id}`}
            role="tab"
            type="button"
            aria-selected={active === action.id}
            aria-controls={`panel-${action.id}`}
            onClick={() => setActive(action.id)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm transition-colors",
              active === action.id ? "bg-accent text-accent-foreground" : "text-muted hover:text-foreground",
            )}
          >
            {action.label}
          </button>
        ))}
      </div>

      {/* All panels stay mounted so a transaction in flight is never lost by switching tabs. */}
      {actions.map(({ id, Panel }) => (
        <div key={id} id={`panel-${id}`} role="tabpanel" aria-labelledby={`tab-${id}`} hidden={active !== id}>
          <Panel />
        </div>
      ))}
    </div>
  );
}
