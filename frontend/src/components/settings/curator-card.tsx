"use client";

import { useState } from "react";
import type { Address } from "viem";

import { mandateManagerAbi } from "@/abi/mandate-manager";
import { AddressText } from "@/components/live/address-text";
import { AdminCard, CurrentValue, DisabledReason, EditableArea } from "@/components/settings/admin-parts";
import { ActionResultNotice } from "@/components/tx/action-result";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { contractConfig } from "@/config/contracts";
import { useOwnerAction } from "@/hooks/use-owner-action";
import { validateCurator } from "@/lib/admin-validation";
import { sameAddress } from "@/lib/format";
import { prepareUpdateCurator, withGuard } from "@/lib/manager-calls";
import { StaleReviewError } from "@/lib/tx-errors";

type CuratorReview = { current: Address; proposed: Address };

export function CuratorCard({ curator, owner }: { curator: Address; owner: Address }) {
  // updateCurator has no pause restriction.
  const action = useOwnerAction<CuratorReview>({ requireUnpaused: false, pausedMessage: "" });
  const { auth, tx, review, result } = action;

  const [text, setText] = useState("");
  const [attempted, setAttempted] = useState(false);

  const checked = validateCurator({ text, currentCurator: curator, owner });

  const onReview = () => {
    setAttempted(true);
    if (!checked.address) return;
    action.open({ current: curator, proposed: checked.address });
  };

  const onConfirm = () => {
    if (!review || !contractConfig.ok) return;
    const manager = contractConfig.addresses.mandateManager;
    const { current, proposed } = review;

    const prepared = withGuard(prepareUpdateCurator(proposed), async (client) => {
      const now = await client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "curator" });
      if (!sameAddress(now, current)) {
        throw new StaleReviewError(`The curator is now ${now}, not ${current} as shown in the review.`);
      }
    });

    void action.confirm(prepared, async (client) => {
      const after = await client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "curator" });
      if (!sameAddress(after, proposed)) {
        return {
          status: "mismatch",
          title: "",
          lines: [],
          problems: [`curator() reads ${after}, but the transaction asked for ${proposed}.`],
        };
      }
      return {
        status: "verified",
        title: "Curator updated",
        lines: [`curator() is now ${after}.`, `It was ${current}.`],
        problems: [],
      };
    });
  };

  return (
    <AdminCard title="Curator">
      <CurrentValue label="Current curator">
        <AddressText address={curator} />
        <p className="mt-1 text-muted">Read from MandateManager.curator(). The curator manages positions.</p>
      </CurrentValue>

      {review && auth.ready && contractConfig.ok ? (
        <div className="mt-5">
          <TxReview
            action="Update curator"
            signature="updateCurator(address newCurator)"
            rows={[
              { label: "Curator when reviewed", value: <AddressText address={review.current} /> },
              { label: "newCurator", value: <AddressText address={review.proposed} /> },
            ]}
            account={auth.account}
            manager={contractConfig.addresses.mandateManager}
            onConfirm={onConfirm}
            onBack={action.close}
            disabled={action.locked || action.finished}
            confirmLabel="Confirm curator change and sign in wallet"
            notice={
              <div className="flex flex-col gap-2">
                <p>
                  This changes who can manage positions. The moment it confirms, the new address can create positions
                  (while unpaused), decrease liquidity, and collect fees. The current curator loses all of that.
                </p>
                <p>
                  Positions stay owned by MandateManager and do not move. The owner does not change. If the address is
                  wrong, the owner can set it again, but nobody can curate until then.
                </p>
              </div>
            }
          />
        </div>
      ) : (
        <EditableArea label="Change curator">
          <Field label="New curator address" hint="Exactly as it should appear. The zero address is rejected.">
            <input
              className={inputClass}
              placeholder="0x…"
              spellCheck={false}
              disabled={action.locked}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          {attempted || text.trim() ? <IssueList issues={checked.issues} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={!auth.ready || action.locked} onClick={onReview}>
              Review curator change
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
                  setText("");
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
