"use client";

import { useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { Notice } from "@/components/live/notice";
import { PositionPicker } from "@/components/manage/position-picker";
import { AuthorizationBanner } from "@/components/tx/authorization-banner";
import { DeadlineField } from "@/components/tx/deadline-field";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useCuratorAuthorization } from "@/hooks/use-curator-authorization";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { useManagerTransaction } from "@/hooks/use-manager-transaction";
import { usePositionSelection } from "@/hooks/use-position-selection";
import { useReferenceTime } from "@/hooks/use-reference-time";
import { DEFAULT_DEADLINE, describeDeadlineOffset, formatDeadlineLocal, type DeadlineChoice } from "@/lib/deadline";
import { formatInteger, formatTokenAmount } from "@/lib/format";
import { prepareCollectFees, type CollectArgs } from "@/lib/manager-calls";
import { validateCollect, type PositionFacts } from "@/lib/position-validation";
import { StaleReviewError, describeTxError } from "@/lib/tx-errors";
import { readManagerBalances, readPositionState, type PositionState } from "@/lib/verify";

type Review = { args: CollectArgs; facts: PositionFacts; reference: bigint; balances: bigint[] | null };

type Outcome = {
  delta: [bigint, bigint] | null;
  liquidityBefore: bigint;
  /** null when the position could not be read back after the confirmed transaction. */
  liquidityAfter: bigint | null;
};

export function CollectForm() {
  const config = useManagerConfig();
  const auth = useCuratorAuthorization({ requireUnpaused: false });
  const tx = useManagerTransaction();
  const client = usePublicClient({ chainId: anvil.id });
  const { reference, refresh } = useReferenceTime();

  const [tokenId, setTokenId] = useState("");
  const [min0, setMin0] = useState("0");
  const [min1, setMin1] = useState("0");
  const [deadline, setDeadline] = useState<DeadlineChoice>(DEFAULT_DEADLINE);
  const [attempted, setAttempted] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Why Confirm stopped before anything was sent: an unreadable position, or a review that no longer matches.
  const [blocked, setBlocked] = useState<{ title: string; detail: string } | null>(null);

  const selection = usePositionSelection(tokenId);
  const { selected, facts, token0, token1 } = selection;

  const live = validateCollect({ facts, min0Text: min0, min1Text: min1, deadline, reference: reference ?? 0n });
  const locked = tx.busy;
  const finished = tx.state.phase === "confirmed" || tx.state.phase === "failed";
  const sym0 = facts?.symbol0 ?? "token0";
  const sym1 = facts?.symbol1 ?? "token1";
  const dec0 = facts?.decimals0 ?? 18;
  const dec1 = facts?.decimals1 ?? 18;

  // A review is only valid for the account and chain it was made under. If authorization is lost, drop it.
  const [wasReady, setWasReady] = useState(auth.ready);
  if (wasReady !== auth.ready) {
    setWasReady(auth.ready);
    if (!auth.ready && !tx.busy) {
      setReview(null);
      setOutcome(null);
    }
  }

  const startOver = () => {
    tx.reset();
    setReview(null);
    setOutcome(null);
    setBlocked(null);
  };

  const onReview = async () => {
    setAttempted(true);
    if (!client || !contractConfig.ok || config.status !== "success" || !selected?.pool || !facts) return;
    const publicClient = client as PublicClient;
    const manager = contractConfig.addresses.mandateManager;

    const [fresh, state, balances] = await Promise.all([
      refresh(),
      readPositionState(publicClient, manager, config.data.positionManager, selected.tokenId).catch(() => null),
      readManagerBalances(publicClient, manager, [selected.pool.currency0, selected.pool.currency1]).catch(() => null),
    ]);
    if (fresh === null || !state) return;

    const freshFacts = { ...facts, ...state };
    const checked = validateCollect({ facts: freshFacts, min0Text: min0, min1Text: min1, deadline, reference: fresh });
    if (!checked.args) return;
    tx.reset();
    setOutcome(null);
    setBlocked(null);
    setReview({ args: checked.args, facts: freshFacts, reference: fresh, balances });
  };

  const onConfirm = async () => {
    if (!review || !client || !contractConfig.ok || config.status !== "success" || !selected?.pool) return;
    const publicClient = client as PublicClient;
    const manager = contractConfig.addresses.mandateManager;
    const tokens = [selected.pool.currency0, selected.pool.currency1];

    // Balances are read immediately before sending so the comparison is against what the chain held then.
    setBlocked(null);
    const [before, stateBefore] = await Promise.all([
      readManagerBalances(publicClient, manager, tokens).catch(() => null),
      readPositionState(publicClient, manager, config.data.positionManager, review.args.tokenId).catch(() => null),
    ]);

    // Without a fresh read there is nothing to compare the review against, so do not send. Zero is never assumed.
    if (!stateBefore) {
      setBlocked({
        title: "Position state could not be read",
        detail:
          "The current state of this position could not be read from the chain, so the transaction was not sent. Check that Anvil is reachable and try Confirm again.",
      });
      return;
    }

    // The review must still describe the chain. The arguments stay exactly as reviewed. Only the state is compared.
    const changed = reviewedStateChange(review.facts, stateBefore);
    if (changed) {
      const stale = describeTxError(new StaleReviewError(changed));
      startOver();
      setBlocked({ title: stale.title, detail: stale.detail });
      return;
    }

    const receipt = await tx.execute(prepareCollectFees(review.args), { requireUnpaused: false });
    if (!receipt) return;

    // The transaction is already confirmed. A failed read-back must not turn that into an error or an unhandled
    // rejection, and it must not be reported as a successful verification.
    const [after, stateAfter] = await Promise.all([
      readManagerBalances(publicClient, manager, tokens).catch(() => null),
      readPositionState(publicClient, manager, config.data.positionManager, review.args.tokenId).catch(() => null),
    ]);

    setOutcome({
      delta: before && after ? [after[0] - before[0], after[1] - before[1]] : null,
      liquidityBefore: stateBefore.liquidity,
      liquidityAfter: stateAfter ? stateAfter.liquidity : null,
    });
  };

  const balanceText = (balance: bigint | undefined, decimals: number, symbol: string) =>
    balance === undefined ? "unavailable" : `${formatTokenAmount(balance, decimals)} ${symbol}`;

  return (
    <div className="flex flex-col gap-4">
      <AuthorizationBanner auth={auth} />

      {review && auth.ready && contractConfig.ok ? (
        <TxReview
          action="Collect position fees"
          signature="collectPositionFees(uint256 tokenId, uint256 amount0Min, uint256 amount1Min, uint256 deadline)"
          rows={[
            { label: "Position", value: `#${review.args.tokenId}` },
            { label: "Liquidity (unchanged by this call)", value: formatInteger(review.facts.liquidity) },
            { label: `Manager ${sym0} balance now`, value: balanceText(review.balances?.[0], dec0, sym0) },
            { label: `Manager ${sym1} balance now`, value: balanceText(review.balances?.[1], dec1, sym1) },
            { label: `Minimum ${sym0}`, value: formatTokenAmount(review.args.amount0Min, dec0) },
            { label: `Minimum ${sym1}`, value: formatTokenAmount(review.args.amount1Min, dec1) },
            {
              label: "Deadline",
              value: `${formatDeadlineLocal(review.args.deadline)} · unix ${review.args.deadline} · ${describeDeadlineOffset(review.args.deadline, review.reference)}`,
            },
          ]}
          account={auth.account}
          manager={contractConfig.addresses.mandateManager}
          onConfirm={onConfirm}
          onBack={startOver}
          disabled={locked || finished}
        />
      ) : (
        <form
          className="rounded-card border border-line bg-surface p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void onReview();
          }}
        >
          <h2 className="font-display text-2xl">Collect position fees</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Sends a zero-liquidity decrease through MandateManager, which makes Uniswap pay out the fees the position has
            earned to MandateManager. Liquidity does not change. This stays available while the manager is paused.
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <PositionPicker selection={selection} value={tokenId} onChange={setTokenId} disabled={locked} />
            </div>

            {selected && facts ? (
              <div className="text-sm text-muted sm:col-span-2">
                <p>
                  Manager balances now:{" "}
                  <span className="text-foreground">
                    {token0?.managerBalance != null ? formatTokenAmount(token0.managerBalance, dec0) : "unavailable"} {sym0}
                  </span>{" "}
                  ·{" "}
                  <span className="text-foreground">
                    {token1?.managerBalance != null ? formatTokenAmount(token1.managerBalance, dec1) : "unavailable"} {sym1}
                  </span>
                </p>
                <p className="mt-1 text-xs">
                  Accrued fees are not readable from the manager. The result below is measured from balances before and after.
                </p>
              </div>
            ) : null}

            <Field label={`Minimum ${sym0}`} hint="A principal minimum, not a fee minimum. Leave at 0.">
              <input className={inputClass} inputMode="decimal" disabled={locked} value={min0} onChange={(e) => setMin0(e.target.value)} />
            </Field>
            <Field label={`Minimum ${sym1}`} hint="A principal minimum, not a fee minimum. Leave at 0.">
              <input className={inputClass} inputMode="decimal" disabled={locked} value={min1} onChange={(e) => setMin1(e.target.value)} />
            </Field>

            <div className="sm:col-span-2">
              <DeadlineField value={deadline} onChange={setDeadline} reference={reference} disabled={locked} />
            </div>
          </div>

          <p className="mt-5 max-w-2xl text-xs text-muted">
            The contract collects by decreasing zero liquidity, so the minimums apply to the principal of that decrease,
            which is zero. A nonzero minimum therefore normally makes the call revert. They are exposed because the
            contract signature has them.
          </p>

          {attempted && reference !== null ? (
            <div className="mt-5">
              <IssueList issues={live.issues} />
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!auth.ready || locked || reference === null || !facts}>
              Review transaction
            </Button>
            {!auth.ready ? <span className="text-xs text-muted">Disabled: {auth.title.toLowerCase()}.</span> : null}
          </div>
        </form>
      )}

      <TxProgress state={tx.state} />

      {blocked ? (
        <Notice role="alert" tone="error" title={blocked.title}>
          {blocked.detail}
        </Notice>
      ) : null}

      {outcome ? <CollectOutcome outcome={outcome} sym0={sym0} sym1={sym1} dec0={dec0} dec1={dec1} /> : null}

      {review && finished ? (
        <div>
          <Button variant="secondary" onClick={startOver}>
            {tx.state.phase === "confirmed" ? "Collect again" : "Edit and try again"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** What differs between the position the user reviewed and the one on the chain now. Null when nothing relevant changed. */
function reviewedStateChange(reviewed: PositionFacts, now: PositionState): string | null {
  const changes: string[] = [];
  if (reviewed.registered !== now.registered) {
    changes.push(`registration changed from ${reviewed.registered} to ${now.registered}`);
  }
  if (reviewed.ownedByManager !== now.ownedByManager) {
    changes.push(`MandateManager ownership changed from ${reviewed.ownedByManager} to ${now.ownedByManager}`);
  }
  if (reviewed.liquidity !== now.liquidity) {
    changes.push(`liquidity changed from ${formatInteger(reviewed.liquidity)} to ${formatInteger(now.liquidity)}`);
  }
  return changes.length > 0 ? `The position changed: ${changes.join("; ")}.` : null;
}

/** Only says fees arrived if MandateManager's balances actually rose. */
function CollectOutcome({
  outcome,
  sym0,
  sym1,
  dec0,
  dec1,
}: {
  outcome: Outcome;
  sym0: string;
  sym1: string;
  dec0: number;
  dec1: number;
}) {
  const liquidityLine =
    outcome.liquidityAfter === null
      ? `The transaction was confirmed, but the updated position state could not be read, so liquidity after the transaction is not verified. Liquidity before it was ${formatInteger(outcome.liquidityBefore)}. Check the position again before relying on it.`
      : outcome.liquidityBefore === outcome.liquidityAfter
        ? `Liquidity is unchanged at ${formatInteger(outcome.liquidityAfter)}.`
        : `Unexpected: liquidity changed from ${formatInteger(outcome.liquidityBefore)} to ${formatInteger(outcome.liquidityAfter)}.`;

  if (!outcome.delta) {
    return (
      <Notice role="status" tone="neutral" title="Transaction confirmed. Balance change could not be measured">
        Balances could not be read before or after, so this page makes no claim about whether fees were collected.{" "}
        {liquidityLine}
      </Notice>
    );
  }

  const [d0, d1] = outcome.delta;
  const gained = d0 > 0n || d1 > 0n;
  const changed = d0 !== 0n || d1 !== 0n;

  if (gained) {
    return (
      <Notice role="status" tone="success" title="Balance increased after the collect">
        <p>
          MandateManager&apos;s balance changed by {d0 >= 0n ? "+" : "-"}
          {formatTokenAmount(d0 < 0n ? -d0 : d0, dec0)} {sym0} and {d1 >= 0n ? "+" : "-"}
          {formatTokenAmount(d1 < 0n ? -d1 : d1, dec1)} {sym1}. This is consistent with a fee payout. A balance
          comparison alone cannot prove that the collect caused the whole increase, because other transfers could have
          changed the balance between the two reads.
        </p>
        <p className="mt-1">{liquidityLine}</p>
      </Notice>
    );
  }

  return (
    <Notice role="status" tone="neutral" title={changed ? "Balances changed, but did not rise" : "Confirmed. No fees were paid out"}>
      <p>
        {changed
          ? `MandateManager's balance changed by ${d0.toString()} ${sym0} and ${d1.toString()} ${sym1} (raw units). Nothing was received, so no fees are reported as collected.`
          : "MandateManager's balances did not change. The position had no fees to pay out, or they were zero when this ran."}
      </p>
      <p className="mt-1">{liquidityLine}</p>
    </Notice>
  );
}
