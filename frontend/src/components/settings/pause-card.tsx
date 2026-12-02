"use client";

import { AdminCard, CurrentValue, DisabledReason, EditableArea } from "@/components/settings/admin-parts";
import { ActionResultNotice } from "@/components/tx/action-result";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { contractConfig } from "@/config/contracts";
import { useOwnerAction } from "@/hooks/use-owner-action";
import { prepareSetPaused, withGuard } from "@/lib/manager-calls";
import { StaleReviewError } from "@/lib/tx-errors";

/** `from` is frozen at review time, so the summary keeps saying what it was made against after a refresh. */
type PauseReview = { target: boolean; from: boolean };

export function PauseCard({ paused }: { paused: boolean }) {
  // setPaused has no pause restriction. The owner can pause or unpause in either state.
  const action = useOwnerAction<PauseReview>({ requireUnpaused: false, pausedMessage: "" });
  const { auth, tx, review, result } = action;
  const target = !paused;

  const onConfirm = () => {
    if (!review || !contractConfig.ok) return;
    const manager = contractConfig.addresses.mandateManager;
    const wanted = review.target;

    const prepared = withGuard(prepareSetPaused(wanted), async (client) => {
      const now = await client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "paused" });
      if (now === wanted) {
        throw new StaleReviewError(`MandateManager is already ${wanted ? "paused" : "unpaused"}.`);
      }
    });

    void action.confirm(prepared, async (client) => {
      const after = await client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "paused" });
      if (after !== wanted) {
        return {
          status: "mismatch",
          title: "",
          lines: [],
          problems: [`paused() reads ${after}, but the transaction asked for ${wanted}.`],
        };
      }
      return {
        status: "verified",
        title: wanted ? "MandateManager is paused" : "MandateManager is unpaused",
        lines: [`paused() is now ${after}.`],
        problems: [],
      };
    });
  };

  return (
    <AdminCard title="Pause">
      <CurrentValue label="Pause status">
        <p className={`font-display text-3xl ${paused ? "text-warning" : "text-accent-strong"}`}>
          {paused ? "Paused" : "Active"}
        </p>
        <p className="mt-1 text-muted">Read from MandateManager.paused().</p>
      </CurrentValue>

      <p className="mt-4 text-sm text-muted">
        <span className="text-foreground">Pausing blocks</span> creating positions, updating tick bounds, approving
        tokens, and any liquidity addition in pools that use the Mandate hook.{" "}
        <span className="text-foreground">Pausing does not block</span> decreasing liquidity, collecting fees, revoking
        token approvals, changing the curator, or unpausing.
      </p>

      {review && auth.ready && contractConfig.ok ? (
        <div className="mt-5">
          <TxReview
            action={review.target ? "Pause MandateManager" : "Unpause MandateManager"}
            signature="setPaused(bool shouldPause)"
            rows={[
              { label: "shouldPause", value: String(review.target) },
              { label: "State when reviewed", value: review.from ? "Paused" : "Active" },
              { label: "State after", value: review.target ? "Paused" : "Active" },
            ]}
            account={auth.account}
            manager={contractConfig.addresses.mandateManager}
            onConfirm={onConfirm}
            onBack={action.close}
            disabled={action.locked || action.finished}
            confirmLabel={review.target ? "Confirm pause and sign in wallet" : "Confirm unpause and sign in wallet"}
            notice={
              review.target ? (
                <p>
                  The curator will no longer be able to create positions, and no one can add liquidity through the
                  Mandate hook, until you unpause. Existing positions are not touched, and the curator can still
                  decrease and collect.
                </p>
              ) : (
                <p>The curator will be able to create positions again, and liquidity can be added within the tick bounds.</p>
              )
            }
          />
        </div>
      ) : (
        <EditableArea label="Change pause state">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={!auth.ready || action.locked}
              onClick={() => action.open({ target, from: paused })}
            >
              {target ? "Review pause" : "Review unpause"}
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
            <Button variant="secondary" onClick={action.close}>
              {tx.state.phase === "confirmed" ? "Done" : "Edit and try again"}
            </Button>
          </div>
        ) : null}
      </div>
    </AdminCard>
  );
}
