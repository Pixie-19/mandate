"use client";

import { useState } from "react";

import { mandateManagerAbi } from "@/abi/mandate-manager";
import { AdminCard, CurrentValue, DisabledReason, EditableArea } from "@/components/settings/admin-parts";
import { ActionResultNotice } from "@/components/tx/action-result";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { contractConfig } from "@/config/contracts";
import { useOwnerAction } from "@/hooks/use-owner-action";
import { validateTickBounds, type PositionRange } from "@/lib/admin-validation";
import { formatInteger } from "@/lib/format";
import { prepareUpdateTickBounds, withGuard, type TickBoundsArgs } from "@/lib/manager-calls";
import { StaleReviewError } from "@/lib/tx-errors";

const PAUSED_MESSAGE = "updateTickBounds is blocked while paused. Unpause first (see Pause above).";

/** Everything the summary shows is frozen at review time, so a refresh after the receipt cannot rewrite it. */
type BoundsReview = { args: TickBoundsArgs; current: { minTick: number; maxTick: number }; warnings: string[] };

export function TickBoundsCard({
  minTick,
  maxTick,
  paused,
  positions,
}: {
  minTick: number;
  maxTick: number;
  paused: boolean;
  /** Registered positions' ranges, to say which ones fall outside new bounds. */
  positions: PositionRange[];
}) {
  const action = useOwnerAction<BoundsReview>({ requireUnpaused: true, pausedMessage: PAUSED_MESSAGE });
  const { auth, tx, review, result } = action;

  const [minText, setMinText] = useState("");
  const [maxText, setMaxText] = useState("");
  const [attempted, setAttempted] = useState(false);

  const checked = validateTickBounds({ minText, maxText, current: { minTick, maxTick }, paused, positions });
  const touched = attempted || minText.trim() !== "" || maxText.trim() !== "";

  const onReview = () => {
    setAttempted(true);
    if (!checked.args) return;
    action.open({
      args: checked.args,
      current: { minTick, maxTick },
      warnings: checked.issues.filter((i) => i.severity === "warning").map((i) => i.message),
    });
  };

  const onConfirm = () => {
    if (!review || !contractConfig.ok) return;
    const manager = contractConfig.addresses.mandateManager;
    const { args, current } = review;

    const prepared = withGuard(prepareUpdateTickBounds(args), async (client) => {
      const [min, max] = await Promise.all([
        client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "minTick" }),
        client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "maxTick" }),
      ]);
      if (min !== current.minTick || max !== current.maxTick) {
        throw new StaleReviewError(`The bounds are now ${min} to ${max}, not ${current.minTick} to ${current.maxTick} as shown in the review.`);
      }
    });

    void action.confirm(prepared, async (client) => {
      const [min, max] = await Promise.all([
        client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "minTick" }),
        client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "maxTick" }),
      ]);
      if (min !== args.newMinTick || max !== args.newMaxTick) {
        return {
          status: "mismatch",
          title: "",
          lines: [],
          problems: [`minTick() and maxTick() read ${min} and ${max}, but the transaction asked for ${args.newMinTick} and ${args.newMaxTick}.`],
        };
      }
      return {
        status: "verified",
        title: "Tick bounds updated",
        lines: [`minTick() is now ${min} and maxTick() is now ${max}.`, "No existing position was changed or closed."],
        problems: [],
      };
    });
  };

  return (
    <AdminCard title="Tick bounds">
      <CurrentValue label="Current bounds">
        <p>
          Lower: <span className="text-foreground">{formatInteger(minTick)}</span> · Upper:{" "}
          <span className="text-foreground">{formatInteger(maxTick)}</span>
        </p>
        <p className="mt-1 text-muted">Read from MandateManager.minTick() and maxTick().</p>
      </CurrentValue>

      <p className="mt-4 text-sm text-muted">
        The bounds limit where <span className="text-foreground">new liquidity</span> can be added. The manager checks
        them in createPosition, and the Mandate hook checks them on every liquidity addition in its pools. Changing them
        does <span className="text-foreground">not</span> move, resize, or close any existing position. Removing
        liquidity is never checked against the bounds. Ticks must still be multiples of the pool&apos;s tick spacing.
        Updating is blocked while paused.
      </p>

      {review && auth.ready && contractConfig.ok ? (
        <div className="mt-5">
          <TxReview
            action="Update tick bounds"
            signature="updateTickBounds(int24 newMinTick, int24 newMaxTick)"
            rows={[
              {
                label: "Bounds when reviewed",
                value: `${formatInteger(review.current.minTick)} to ${formatInteger(review.current.maxTick)}`,
              },
              { label: "newMinTick", value: formatInteger(review.args.newMinTick) },
              { label: "newMaxTick", value: formatInteger(review.args.newMaxTick) },
            ]}
            account={auth.account}
            manager={contractConfig.addresses.mandateManager}
            onConfirm={onConfirm}
            onBack={action.close}
            disabled={action.locked || action.finished}
            confirmLabel="Confirm bounds change and sign in wallet"
            notice={
              <div className="flex flex-col gap-2">
                <p>
                  From the moment this confirms, new positions and liquidity additions must sit inside the new bounds.
                  Existing positions are not changed or closed, even if they are outside the new bounds.
                </p>
                {review.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            }
          />
        </div>
      ) : (
        <EditableArea label="Change bounds">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New lower tick" hint={`Currently ${formatInteger(minTick)}.`}>
              <input
                className={inputClass}
                inputMode="numeric"
                disabled={action.locked}
                value={minText}
                onChange={(e) => setMinText(e.target.value)}
              />
            </Field>
            <Field label="New upper tick" hint={`Currently ${formatInteger(maxTick)}. Must be higher than the lower tick.`}>
              <input
                className={inputClass}
                inputMode="numeric"
                disabled={action.locked}
                value={maxText}
                onChange={(e) => setMaxText(e.target.value)}
              />
            </Field>
          </div>
          {touched ? <IssueList issues={checked.issues} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={!auth.ready || action.locked} onClick={onReview}>
              Review bounds change
            </Button>
            <DisabledReason auth={auth} />
          </div>
        </EditableArea>
      )}

      <div className="mt-4 flex flex-col gap-3">
        <TxProgress state={tx.state} verification={action.verification} />
        {result ? <ActionResultNotice result={result} /> : null}
        {review && action.finished ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                action.close();
                if (tx.state.phase === "confirmed") {
                  setMinText("");
                  setMaxText("");
                  setAttempted(false);
                }
              }}
            >
              {tx.state.phase === "confirmed" ? "Done" : "Edit and try again"}
            </Button>
          </div>
        ) : null}
      </div>
    </AdminCard>
  );
}
