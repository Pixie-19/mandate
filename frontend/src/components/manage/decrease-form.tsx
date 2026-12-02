"use client";

import { useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { AddressText } from "@/components/live/address-text";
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
import { prepareDecreasePosition } from "@/lib/manager-calls";
import { validateDecrease, type PositionFacts } from "@/lib/position-validation";
import { amountsFromRemovingLiquidity, type TokenAmounts } from "@/lib/uniswap-math";
import { StaleReviewError, describeTxError } from "@/lib/tx-errors";
import { readManagerBalances, readPositionState, type PositionState } from "@/lib/verify";
import type { DecreaseArgs } from "@/lib/manager-calls";

type Review = { args: DecreaseArgs; facts: PositionFacts; estimate: TokenAmounts | null; reference: bigint };

type Outcome = {
  before: bigint;
  /** null when the position could not be read back after the confirmed transaction. */
  after: bigint | null;
  expectedAfter: bigint;
  balanceDelta: [bigint, bigint] | null;
};

export function DecreaseForm() {
  const config = useManagerConfig();
  const auth = useCuratorAuthorization({ requireUnpaused: false });
  const tx = useManagerTransaction();
  const client = usePublicClient({ chainId: anvil.id });
  const { reference, refresh } = useReferenceTime();

  const [tokenId, setTokenId] = useState("");
  const [liquidity, setLiquidity] = useState("");
  const [min0, setMin0] = useState("0");
  const [min1, setMin1] = useState("0");
  const [deadline, setDeadline] = useState<DeadlineChoice>(DEFAULT_DEADLINE);
  const [attempted, setAttempted] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Why Confirm stopped before anything was sent: an unreadable position, or a review that no longer matches.
  const [blocked, setBlocked] = useState<{ title: string; detail: string } | null>(null);

  const selection = usePositionSelection(tokenId);
  const { selected, facts, pool } = selection;

  const parsedLiquidity = /^\d+$/.test(liquidity.trim()) ? BigInt(liquidity.trim()) : null;
  const estimate =
    selected && pool?.initialized && parsedLiquidity !== null && selected.tickLower !== null && selected.tickUpper !== null
      ? amountsFromRemovingLiquidity(parsedLiquidity, selected.tickLower, selected.tickUpper, pool.tick, pool.sqrtPriceX96)
      : null;

  const live = validateDecrease({ facts, liquidityText: liquidity, min0Text: min0, min1Text: min1, deadline, reference: reference ?? 0n, estimate });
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

  const readFresh = async (): Promise<PositionFacts | null> => {
    if (!client || !contractConfig.ok || config.status !== "success" || !selected || !facts) return null;
    const state = await readPositionState(
      client as PublicClient,
      contractConfig.addresses.mandateManager,
      config.data.positionManager,
      selected.tokenId,
    );
    return { ...facts, ...state };
  };

  const onReview = async () => {
    setAttempted(true);
    const [fresh, freshFacts] = await Promise.all([refresh(), readFresh().catch(() => null)]);
    if (fresh === null || !freshFacts) return;
    const checked = validateDecrease({ facts: freshFacts, liquidityText: liquidity, min0Text: min0, min1Text: min1, deadline, reference: fresh, estimate });
    if (!checked.args) return;
    tx.reset();
    setOutcome(null);
    setBlocked(null);
    setReview({ args: checked.args, facts: freshFacts, estimate, reference: fresh });
  };

  const onConfirm = async () => {
    if (!review || !client || !contractConfig.ok || config.status !== "success" || !selected?.pool) return;
    const manager = contractConfig.addresses.mandateManager;
    const tokens = [selected.pool.currency0, selected.pool.currency1];
    const publicClient = client as PublicClient;

    setBlocked(null);
    const [balancesBefore, stateBefore] = await Promise.all([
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

    const receipt = await tx.execute(prepareDecreasePosition(review.args), { requireUnpaused: false });
    if (!receipt) return;

    // The transaction is already confirmed. A failed read-back must not turn that into an error or an unhandled
    // rejection, and it must not be reported as a successful verification.
    const [balancesAfter, stateAfter] = await Promise.all([
      readManagerBalances(publicClient, manager, tokens).catch(() => null),
      readPositionState(publicClient, manager, config.data.positionManager, review.args.tokenId).catch(() => null),
    ]);

    setOutcome({
      before: stateBefore.liquidity,
      after: stateAfter ? stateAfter.liquidity : null,
      expectedAfter: stateBefore.liquidity - review.args.liquidityToRemove,
      balanceDelta:
        balancesBefore && balancesAfter
          ? [balancesAfter[0] - balancesBefore[0], balancesAfter[1] - balancesBefore[1]]
          : null,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <AuthorizationBanner auth={auth} />

      {review && auth.ready && contractConfig.ok ? (
        <TxReview
          action="Decrease position"
          signature="decreasePosition(uint256 tokenId, uint128 liquidityToRemove, uint256 amount0Min, uint256 amount1Min, uint256 deadline)"
          rows={[
            { label: "Position", value: `#${review.args.tokenId}` },
            { label: "Liquidity now", value: formatInteger(review.facts.liquidity) },
            { label: "Liquidity to remove", value: formatInteger(review.args.liquidityToRemove) },
            { label: "Liquidity after", value: formatInteger(review.facts.liquidity - review.args.liquidityToRemove) },
            ...(review.estimate
              ? [
                  {
                    label: "Estimated principal out",
                    value: `about ${formatTokenAmount(review.estimate.amount0, dec0)} ${sym0} and ${formatTokenAmount(review.estimate.amount1, dec1)} ${sym1}, plus any accrued fees, sent to MandateManager`,
                  },
                ]
              : []),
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
          <h2 className="font-display text-2xl">Decrease position</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Removes liquidity from a position MandateManager owns. Tokens go to MandateManager, not to your wallet. This
            stays available while the manager is paused.
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <PositionPicker selection={selection} value={tokenId} onChange={setTokenId} disabled={locked} />
            </div>

            {selected && facts ? (
              <p className="text-sm text-muted sm:col-span-2">
                Current liquidity (read now):{" "}
                <span className="text-foreground">{formatInteger(facts.liquidity)}</span>
                {selected.pool ? (
                  <>
                    {" "}
                    · pool hook <AddressText address={selected.pool.hooks} />
                  </>
                ) : null}
              </p>
            ) : null}

            <Field
              label="Liquidity to remove"
              hint="Raw liquidity units (L). Greater than 0 and no more than the current liquidity."
              className="sm:col-span-2"
            >
              <input className={inputClass} inputMode="numeric" disabled={locked} value={liquidity} onChange={(e) => setLiquidity(e.target.value)} />
            </Field>
            {facts && facts.liquidity > 0n ? (
              <div className="flex gap-2 sm:col-span-2">
                {[25n, 50n, 100n].map((pct) => (
                  <Button
                    key={pct.toString()}
                    type="button"
                    variant="ghost"
                    disabled={locked}
                    onClick={() => setLiquidity(((facts.liquidity * pct) / 100n).toString())}
                  >
                    {pct.toString()}%
                  </Button>
                ))}
              </div>
            ) : null}

            <Field label={`Minimum ${sym0} out`} hint="Protects against price movement. The call reverts if less than this comes back.">
              <input className={inputClass} inputMode="decimal" disabled={locked} value={min0} onChange={(e) => setMin0(e.target.value)} />
            </Field>
            <Field label={`Minimum ${sym1} out`} hint="Same, for the second token.">
              <input className={inputClass} inputMode="decimal" disabled={locked} value={min1} onChange={(e) => setMin1(e.target.value)} />
            </Field>

            <div className="sm:col-span-2">
              <DeadlineField value={deadline} onChange={setDeadline} reference={reference} disabled={locked} />
            </div>
          </div>

          {estimate ? (
            <p className="mt-5 text-sm text-muted">
              Estimated principal at the current price, rounded down as the pool does:{" "}
              <span className="text-foreground">
                {formatTokenAmount(estimate.amount0, dec0)} {sym0}
              </span>{" "}
              and{" "}
              <span className="text-foreground">
                {formatTokenAmount(estimate.amount1, dec1)} {sym1}
              </span>
              . Accrued fees on the position are paid out on top of this.
            </p>
          ) : null}

          {attempted && reference !== null ? (
            <div className="mt-5">
              <IssueList issues={live.issues} />
            </div>
          ) : (
            <div className="mt-5">
              <IssueList issues={live.issues.filter((i) => i.message.startsWith("Both minimums"))} />
            </div>
          )}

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

      {outcome ? (
        outcome.after === null ? (
          <Notice role="alert" tone="warning" title="Transaction confirmed. Position state could not be read">
            The transaction was confirmed on-chain, but the updated position state could not be read afterwards, so this
            page cannot verify the result. It makes no claim about the new liquidity. Liquidity before the transaction
            was {formatInteger(outcome.before)}. Check the position again before relying on it.
          </Notice>
        ) : outcome.after === outcome.expectedAfter ? (
          <Notice role="status" tone="success" title="Liquidity decreased">
            <p>
              Read back from the chain: liquidity went from {formatInteger(outcome.before)} to{" "}
              {formatInteger(outcome.after)}, as expected.
            </p>
            {outcome.balanceDelta ? (
              <p className="mt-1">
                MandateManager balance change: {formatSigned(outcome.balanceDelta[0], dec0)} {sym0},{" "}
                {formatSigned(outcome.balanceDelta[1], dec1)} {sym1}.
              </p>
            ) : null}
          </Notice>
        ) : (
          <Notice role="alert" tone="warning" title="Confirmed, but liquidity is not what was expected">
            Liquidity went from {formatInteger(outcome.before)} to {formatInteger(outcome.after)}. Expected{" "}
            {formatInteger(outcome.expectedAfter)}. Check the position before relying on it.
          </Notice>
        )
      ) : null}

      {review && finished ? (
        <div>
          <Button variant="secondary" onClick={startOver}>
            {tx.state.phase === "confirmed" ? "Make another change" : "Edit and try again"}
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

function formatSigned(amount: bigint, decimals: number) {
  return `${amount >= 0n ? "+" : "-"}${formatTokenAmount(amount < 0n ? -amount : amount, decimals)}`;
}
