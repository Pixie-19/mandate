"use client";

import { useRef, useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { AddressText } from "@/components/live/address-text";
import { AdminCard, CurrentValue, DisabledReason, EditableArea } from "@/components/settings/admin-parts";
import { ApprovalFactsView, TokenInput, type KnownToken } from "@/components/settings/token-parts";
import { ActionResultNotice } from "@/components/tx/action-result";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useApprovalFacts } from "@/hooks/use-approval-facts";
import { useOwnerAction } from "@/hooks/use-owner-action";
import { useReferenceTime } from "@/hooks/use-reference-time";
import { parseAddressInput, validateRevoke } from "@/lib/admin-validation";
import { fetchApprovalFacts, revocationProblems } from "@/lib/approval";
import type { Issue } from "@/lib/create-validation";
import { classifyReadError } from "@/lib/errors";
import { prepareRevokeTokenApproval } from "@/lib/manager-calls";
import type { Address } from "viem";

type RevokeReview = { token: Address; symbol: string | null };

export function RevokeTokenCard({
  infrastructureConfigured,
  permit2,
  positionManager,
  known,
}: {
  infrastructureConfigured: boolean;
  permit2: Address;
  positionManager: Address;
  known: KnownToken[];
}) {
  // revokeTokenApproval has no pause restriction. It must stay usable in an emergency.
  const action = useOwnerAction<RevokeReview>({ requireUnpaused: false, pausedMessage: "" });
  const { auth, tx, review, result } = action;
  const { reference } = useReferenceTime();

  const [tokenText, setTokenText] = useState("");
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

  const client = usePublicClient({ chainId: anvil.id });
  const { facts, failure, loading } = useApprovalFacts(tokenText);
  const checked = validateRevoke({ tokenText, facts, infrastructureConfigured });
  const touched = attempted || tokenText.trim() !== "";

  const onReview = async () => {
    setAttempted(true);
    setReviewIssues(null);
    if (!client || !contractConfig.ok) return;
    const typed = parseAddressInput(tokenText, "The token address").address;
    if (!typed) return; // The live issue list already explains what is wrong with the address.

    const request = ++reviewRequest.current;
    setChecking(true);
    try {
      // Read the approval state again instead of trusting the cached copy, which can be up to ten seconds old.
      const freshFacts = await fetchApprovalFacts(
        client as PublicClient,
        { manager: contractConfig.addresses.mandateManager, permit2, positionManager },
        typed,
      );
      // The token was edited, or Review was clicked again, while this read was running. Drop this answer.
      if (request !== reviewRequest.current) return;
      const again = validateRevoke({ tokenText, facts: freshFacts, infrastructureConfigured });
      if (!again.token) {
        setReviewIssues(again.issues);
        return;
      }
      action.open({ token: again.token, symbol: freshFacts.symbol });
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
    if (!review || !contractConfig.ok) return;
    const { token } = review;
    const manager = contractConfig.addresses.mandateManager;

    void action.confirm(prepareRevokeTokenApproval(token), async (client) => {
      const after = await fetchApprovalFacts(client as PublicClient, { manager, permit2, positionManager }, token);
      const problems = revocationProblems(after);
      if (problems.length > 0) return { status: "mismatch", title: "", lines: [], problems };
      return {
        status: "verified",
        title: `${after.symbol ?? "Token"} approval revoked`,
        lines: [
          "tokenApproved(token) is false.",
          "ERC-20 allowance from the manager to Permit2 is 0.",
          "Permit2 allowance to PositionManager is 0.",
        ],
        problems: [],
      };
    });
  };

  return (
    <AdminCard title="Revoke a token approval">
      <CurrentValue label="Approval state of the token below">
        {tokenText.trim() ? (
          <ApprovalFactsView facts={facts} failure={failure} loading={loading} reference={reference} />
        ) : (
          <p className="text-muted">Enter a token address to read its approval state.</p>
        )}
      </CurrentValue>

      <p className="mt-4 text-sm text-muted">
        Revoking removes <span className="text-foreground">both layers</span>: the ERC-20 allowance from MandateManager
        to Permit2, and the Permit2 allowance from MandateManager to PositionManager. After that, no new position can be
        created with this token until it is approved again. It does not affect existing positions, and it stays
        available while the manager is paused.
      </p>

      {review && auth.ready && contractConfig.ok ? (
        <div className="mt-5">
          <TxReview
            action="Revoke token approval"
            signature="revokeTokenApproval(address token)"
            rows={[
              { label: "token", value: <AddressText address={review.token} /> },
              { label: "Symbol", value: review.symbol ?? "not readable" },
              { label: "Effect", value: "ERC-20 allowance to Permit2 set to 0, and Permit2 allowance to PositionManager set to 0" },
            ]}
            account={auth.account}
            manager={contractConfig.addresses.mandateManager}
            onConfirm={onConfirm}
            onBack={action.close}
            disabled={action.locked || action.finished}
            confirmLabel="Confirm revocation and sign in wallet"
            notice={
              <p>
                The curator will not be able to create positions with this token until you approve it again with a new
                expiration. Positions that already exist are not changed, and can still be decreased and collected.
              </p>
            }
          />
        </div>
      ) : (
        <EditableArea label="Revoke">
          <TokenInput
            value={tokenText}
            onChange={changeToken}
            known={known}
            disabled={action.locked}
            hint="A token that MandateManager currently has approved."
          />
          {touched ? <IssueList issues={reviewIssues ?? checked.issues} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={!auth.ready || action.locked || checking} onClick={() => void onReview()}>
              {checking ? "Reading the chain…" : "Review revocation"}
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
