"use client";

import { useRef, useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { AddressText } from "@/components/live/address-text";
import { AdminCard, CurrentValue, DisabledReason, EditableArea } from "@/components/settings/admin-parts";
import { ApprovalFactsView, TokenInput, type KnownToken } from "@/components/settings/token-parts";
import { ActionResultNotice } from "@/components/tx/action-result";
import { DeadlineField } from "@/components/tx/deadline-field";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useApprovalFacts } from "@/hooks/use-approval-facts";
import { useOwnerAction } from "@/hooks/use-owner-action";
import { fetchReferenceTime, useReferenceTime } from "@/hooks/use-reference-time";
import { parseAddressInput, validateApprove } from "@/lib/admin-validation";
import {
  APPROVAL_PRESETS,
  DEFAULT_APPROVAL_EXPIRATION,
  MAX_APPROVAL_SECONDS,
  approvalProblems,
  fetchApprovalFacts,
} from "@/lib/approval";
import type { Issue } from "@/lib/create-validation";
import { describeDeadlineOffset, formatDeadlineLocal, type DeadlineChoice } from "@/lib/deadline";
import { classifyReadError } from "@/lib/errors";
import { prepareApproveToken, type ApproveTokenArgs } from "@/lib/manager-calls";

const PAUSED_MESSAGE = "approveToken is blocked while paused. Unpause first (see Pause above). Revoking still works.";

type ApproveReview = { args: ApproveTokenArgs; symbol: string | null; reference: bigint };

export function ApproveTokenCard({
  paused,
  infrastructureConfigured,
  permit2,
  positionManager,
  known,
}: {
  paused: boolean;
  infrastructureConfigured: boolean;
  permit2: `0x${string}`;
  positionManager: `0x${string}`;
  known: KnownToken[];
}) {
  const action = useOwnerAction<ApproveReview>({ requireUnpaused: true, pausedMessage: PAUSED_MESSAGE });
  const { auth, tx, review, result } = action;
  const client = usePublicClient({ chainId: anvil.id });
  const { reference } = useReferenceTime();

  const [tokenText, setTokenText] = useState("");
  const [expiration, setExpiration] = useState<DeadlineChoice>(DEFAULT_APPROVAL_EXPIRATION);
  const [attempted, setAttempted] = useState(false);
  // What the last Review click found: a failed fresh read, or problems in the freshly read facts.
  const [reviewIssues, setReviewIssues] = useState<Issue[] | null>(null);
  const [checking, setChecking] = useState(false);
  // Bumped on every Review click and every token edit, so an older read can tell it has been superseded.
  const reviewRequest = useRef(0);

  const changeToken = (next: string) => {
    reviewRequest.current += 1;
    setChecking(false);
    setReviewIssues(null);
    setTokenText(next);
  };

  const changeExpiration = (next: DeadlineChoice) => {
    setReviewIssues(null);
    setExpiration(next);
  };

  const { facts, failure, loading } = useApprovalFacts(tokenText);
  const checked = validateApprove({
    tokenText,
    facts,
    infrastructureConfigured,
    paused,
    expiration,
    reference: reference ?? 0n,
  });
  const touched = attempted || tokenText.trim() !== "";

  const onReview = async () => {
    setAttempted(true);
    setReviewIssues(null);
    if (!client || !contractConfig.ok) return;
    const token = parseAddressInput(tokenText, "The token address").address;
    if (!token) return; // The live issue list already explains what is wrong with the address.

    const request = ++reviewRequest.current;
    setChecking(true);
    try {
      // Presets count from now, so judge the expiration against the chain's freshest clock. The approval state
      // is read again too, because the cached copy can be up to ten seconds old. The two reads are settled
      // separately so each failure can be explained on its own.
      const [timeRead, factsRead] = await Promise.allSettled([
        fetchReferenceTime(client as PublicClient),
        fetchApprovalFacts(
          client as PublicClient,
          { manager: contractConfig.addresses.mandateManager, permit2, positionManager },
          token,
        ),
      ]);
      // The token was edited, or Review was clicked again, while this read was running. Drop this answer.
      if (request !== reviewRequest.current) return;
      if (timeRead.status === "rejected") {
        const failed = classifyReadError(timeRead.reason);
        setReviewIssues([
          {
            severity: "error",
            message: `Could not read the current chain time, so the review was not opened. The expiration cannot be checked without it. ${failed.title}. ${failed.detail}`,
          },
        ]);
        return;
      }
      if (factsRead.status === "rejected") throw factsRead.reason;
      const fresh = timeRead.value;
      const freshFacts = factsRead.value;
      const again = validateApprove({ tokenText, facts: freshFacts, infrastructureConfigured, paused, expiration, reference: fresh });
      if (!again.args) {
        setReviewIssues(again.issues);
        return;
      }
      action.open({ args: again.args, symbol: freshFacts.symbol, reference: fresh });
    } catch (error) {
      if (request !== reviewRequest.current) return;
      const failed = classifyReadError(error);
      setReviewIssues([
        {
          severity: "error",
          message: `Could not read this token's current approval state, so the review was not opened. ${failed.title}. ${failed.detail}`,
        },
      ]);
    } finally {
      if (request === reviewRequest.current) setChecking(false);
    }
  };

  const onConfirm = () => {
    if (!review || !client || !contractConfig.ok) return;
    const { args } = review;
    const manager = contractConfig.addresses.mandateManager;
    const prepared = prepareApproveToken(args);

    void action.confirm(prepared, async (publicClient) => {
      const after = await fetchApprovalFacts(
        publicClient as PublicClient,
        { manager, permit2, positionManager },
        args.token,
      );
      const problems = approvalProblems(after, BigInt(args.permitExpiration));
      if (problems.length > 0) return { status: "mismatch", title: "", lines: [], problems };
      return {
        status: "verified",
        title: `${after.symbol ?? "Token"} approved`,
        lines: [
          "tokenApproved(token) is true.",
          "ERC-20 allowance from the manager to Permit2 is unlimited.",
          `Permit2 allowance to PositionManager is the uint160 maximum, expiring ${formatDeadlineLocal(BigInt(args.permitExpiration))} (unix ${args.permitExpiration}).`,
        ],
        problems: [],
      };
    });
  };

  return (
    <AdminCard title="Approve a token">
      <CurrentValue label="Approval state of the token below">
        {tokenText.trim() ? (
          <ApprovalFactsView facts={facts} failure={failure} loading={loading} reference={reference} />
        ) : (
          <p className="text-muted">Enter a token address to read its approval state from MandateManager, the token, and Permit2.</p>
        )}
      </CurrentValue>

      <p className="mt-4 text-sm text-muted">
        MandateManager can only add liquidity with tokens it has approved. Approving sets{" "}
        <span className="text-foreground">two layers</span>: an ERC-20 allowance from the manager to Permit2, and a
        Permit2 allowance from the manager to PositionManager. The Permit2 layer carries the expiration you choose. This
        app only offers a finite expiration, up to {Number(MAX_APPROVAL_SECONDS / 86_400n)} days. It never uses the
        maximum uint48 value. Approving is blocked while paused. It does not transfer or mint any tokens.
      </p>

      {review && auth.ready && contractConfig.ok ? (
        <div className="mt-5">
          <TxReview
            action="Approve token"
            signature="approveToken(address token, uint48 permitExpiration)"
            rows={[
              { label: "token", value: <AddressText address={review.args.token} /> },
              { label: "Symbol", value: review.symbol ?? "not readable" },
              {
                label: "permitExpiration",
                value: `${formatDeadlineLocal(BigInt(review.args.permitExpiration))} · unix ${review.args.permitExpiration} · ${describeDeadlineOffset(BigInt(review.args.permitExpiration), review.reference)}`,
              },
              { label: "Permit2 amount", value: "uint160 maximum, limited only by the expiration" },
              { label: "ERC-20 allowance to Permit2", value: "unlimited, with no expiration of its own" },
            ]}
            account={auth.account}
            manager={contractConfig.addresses.mandateManager}
            onConfirm={onConfirm}
            onBack={action.close}
            disabled={action.locked || action.finished}
            confirmLabel="Confirm approval and sign in wallet"
            notice={
              <div className="flex flex-col gap-2">
                <p>
                  Until the expiration, PositionManager can pull any amount of this token from MandateManager when the
                  curator creates a position. After it, Permit2 refuses, and the owner must revoke and approve again to
                  renew.
                </p>
                {review.symbol === null ? <p>symbol() could not be read, so confirm this is the token you mean.</p> : null}
              </div>
            }
          />
        </div>
      ) : (
        <EditableArea label="Approve">
          <TokenInput
            value={tokenText}
            onChange={changeToken}
            known={known}
            disabled={action.locked}
            hint="An ERC-20 that MandateManager should be able to add as liquidity."
          />
          <DeadlineField
            value={expiration}
            onChange={changeExpiration}
            reference={reference}
            disabled={action.locked}
            label="Permit2 expiration"
            hint={`When PositionManager's access ends. Finite, and at most ${Number(MAX_APPROVAL_SECONDS / 86_400n)} days.`}
            presets={APPROVAL_PRESETS}
            customLabel="Custom expiration (your local time)"
          />
          {touched ? <IssueList issues={reviewIssues ?? checked.issues} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={!auth.ready || action.locked || checking || reference === null}
              onClick={() => void onReview()}
            >
              {checking ? "Reading the chain…" : "Review approval"}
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
                  setTokenText("");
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
