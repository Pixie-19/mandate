"use client";

import Link from "next/link";
import { useState } from "react";
import { getAddress, isAddress, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { AddressText } from "@/components/live/address-text";
import { Notice } from "@/components/live/notice";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { AuthorizationBanner } from "@/components/tx/authorization-banner";
import { DeadlineField } from "@/components/tx/deadline-field";
import { IssueList } from "@/components/tx/issue-list";
import { TxProgress } from "@/components/tx/tx-progress";
import { TxReview } from "@/components/tx/tx-review";
import { anvil } from "@/config/chains";
import { contractConfig } from "@/config/contracts";
import { useCuratorAuthorization } from "@/hooks/use-curator-authorization";
import { useManagerConfig } from "@/hooks/use-manager-config";
import { useManagerTransaction } from "@/hooks/use-manager-transaction";
import { usePoolFacts } from "@/hooks/use-pool-facts";
import { useReferenceTime } from "@/hooks/use-reference-time";
import { useRegisteredPositions } from "@/hooks/use-registered-positions";
import { useTokenFacts } from "@/hooks/use-token-facts";
import {
  EMPTY_CREATE_FORM,
  validateCreate,
  type CreateArgs,
  type CreateChainFacts,
  type CreateFormValues,
  type TokenFacts,
} from "@/lib/create-validation";
import { describeDeadlineOffset, formatDeadlineLocal } from "@/lib/deadline";
import { formatInteger, formatPoolFee, formatTokenAmount } from "@/lib/format";
import { prepareCreatePosition } from "@/lib/manager-calls";
import { parseIntegerInput } from "@/lib/parse-input";
import type { PoolKey } from "@/lib/pool";
import type { TokenAmounts } from "@/lib/uniswap-math";
import { verifyCreatedPosition, type CreateVerification } from "@/lib/verify";

function TokenLine({ token, name }: { token: TokenFacts | null; name: string }) {
  if (!token) return null;
  if (token.hasCode === false) return <p className="text-xs text-warning">{name}: no contract code at this address.</p>;

  const balance =
    token.managerBalance !== null && token.decimals !== null
      ? `${formatTokenAmount(token.managerBalance, token.decimals)} ${token.symbol ?? ""}`.trim()
      : "unavailable";

  return (
    <p className="text-xs text-muted">
      {name}: {token.symbol ?? "no symbol"} · {token.decimals ?? "?"} decimals · manager holds {balance} ·{" "}
      <span className={token.approved ? "text-accent-strong" : "text-warning"}>
        {token.approved === null ? "approval unknown" : token.approved ? "approved by manager" : "not approved by manager"}
      </span>
    </p>
  );
}

type Review = { args: CreateArgs; estimate: TokenAmounts | null; reference: bigint };

export function CreatePositionForm() {
  const manager = useManagerConfig();
  const auth = useCuratorAuthorization({ requireUnpaused: true });
  const tx = useManagerTransaction();
  const client = usePublicClient({ chainId: anvil.id });
  const { reference, refresh } = useReferenceTime();
  const positions = useRegisteredPositions();

  const [values, setValues] = useState<CreateFormValues>(EMPTY_CREATE_FORM);
  const [attempted, setAttempted] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [result, setResult] = useState<CreateVerification | null>(null);

  const token0 = useTokenFacts(values.currency0);
  const token1 = useTokenFacts(values.currency1);

  const config = manager.status === "success" ? manager.data : null;

  // A pool key is only built once the fields describe a legal key, so the pool read is meaningful.
  const c0 = values.currency0.trim();
  const c1 = values.currency1.trim();
  const fee = parseIntegerInput(values.fee);
  const spacing = parseIntegerInput(values.tickSpacing);
  let poolKey: PoolKey | null = null;
  if (
    config &&
    isAddress(c0, { strict: false }) &&
    isAddress(c1, { strict: false }) &&
    BigInt(c0) < BigInt(c1) &&
    fee !== null &&
    fee >= 0 &&
    fee <= 0xffffff &&
    spacing !== null &&
    spacing > 0 &&
    spacing <= 32767
  ) {
    poolKey = { currency0: getAddress(c0), currency1: getAddress(c1), fee, tickSpacing: spacing, hooks: config.mandateHook };
  }
  const { pool, failure: poolFailure } = usePoolFacts(poolKey);

  const facts: CreateChainFacts | null = config
    ? {
        minTick: config.minTick,
        maxTick: config.maxTick,
        paused: config.paused,
        mandateHook: config.mandateHook,
        token0: token0.facts,
        token1: token1.facts,
        pool,
      }
    : null;

  const live = validateCreate(values, facts, reference ?? 0n);
  const issues = reference === null ? [] : live.issues;
  const locked = tx.busy;
  const finished = tx.state.phase === "confirmed" || tx.state.phase === "failed";

  // A review is only valid for the account and chain it was made under. If authorization is lost, drop it,
  // so it can never reappear later with an old deadline.
  const [wasReady, setWasReady] = useState(auth.ready);
  if (wasReady !== auth.ready) {
    setWasReady(auth.ready);
    if (!auth.ready && !tx.busy) {
      setReview(null);
      setResult(null);
    }
  }

  const set = <K extends keyof CreateFormValues>(key: K, value: CreateFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const copyPoolFrom = () => {
    if (positions.status !== "success") return;
    const source = positions.data.positions.find((p) => p.pool);
    if (!source?.pool) return;
    setValues((current) => ({
      ...current,
      currency0: source.pool!.currency0,
      currency1: source.pool!.currency1,
      fee: String(source.pool!.fee),
      tickSpacing: String(source.pool!.tickSpacing),
    }));
  };

  const startOver = () => {
    tx.reset();
    setReview(null);
    setResult(null);
  };

  const onReview = async () => {
    setAttempted(true);
    const fresh = await refresh();
    if (fresh === null) return;
    // Re-validate against the freshest reference time so a preset deadline is counted from now.
    const checked = validateCreate(values, facts, fresh);
    if (!checked.args) return;
    tx.reset();
    setResult(null);
    setReview({ args: checked.args, estimate: checked.estimate, reference: fresh });
  };

  const onConfirm = async () => {
    if (!review || !client || !contractConfig.ok || !config) return;
    const receipt = await tx.execute(prepareCreatePosition(review.args), { requireUnpaused: true });
    if (!receipt) return;
    setResult(
      await verifyCreatedPosition(
        client as PublicClient,
        receipt,
        contractConfig.addresses.mandateManager,
        config.positionManager,
        review.args.liquidity,
      ),
    );
  };

  const decimals0 = token0.facts?.decimals ?? 18;
  const decimals1 = token1.facts?.decimals ?? 18;
  const sym0 = token0.facts?.symbol ?? "token0";
  const sym1 = token1.facts?.symbol ?? "token1";

  return (
    <div className="flex flex-col gap-4">
      <AuthorizationBanner auth={auth} />

      {review && auth.ready && contractConfig.ok ? (
        <TxReview
          action="Create position"
          signature="createPosition(PoolKey key, int24 tickLower, int24 tickUpper, uint256 liquidity, uint256 amount0Max, uint256 amount1Max, uint256 deadline)"
          rows={[
            { label: "Currency 0", value: <><span>{sym0} · </span><AddressText address={review.args.key.currency0} /></> },
            { label: "Currency 1", value: <><span>{sym1} · </span><AddressText address={review.args.key.currency1} /></> },
            { label: "Fee", value: `${review.args.key.fee} (${formatPoolFee(review.args.key.fee)})` },
            { label: "Tick spacing", value: review.args.key.tickSpacing },
            { label: "Hook", value: <AddressText address={review.args.key.hooks} /> },
            { label: "Tick range", value: `${formatInteger(review.args.tickLower)} to ${formatInteger(review.args.tickUpper)}` },
            { label: "Liquidity", value: formatInteger(review.args.liquidity) },
            { label: `Amount 0 maximum`, value: `${formatTokenAmount(review.args.amount0Max, decimals0)} ${sym0}` },
            { label: `Amount 1 maximum`, value: `${formatTokenAmount(review.args.amount1Max, decimals1)} ${sym1}` },
            ...(review.estimate
              ? [
                  {
                    label: "Estimated deposit",
                    value: `about ${formatTokenAmount(review.estimate.amount0, decimals0)} ${sym0} and ${formatTokenAmount(review.estimate.amount1, decimals1)} ${sym1}, taken from MandateManager's balance`,
                  },
                ]
              : []),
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
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl">Create position</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted">
                Mints a new position owned by MandateManager in a pool that already exists. The tokens are paid from the
                manager&apos;s own balance. This app does not mint or transfer tokens, and it never initializes a pool.
              </p>
            </div>
            {positions.status === "success" && positions.data.positions.some((p) => p.pool) ? (
              <Button type="button" variant="secondary" onClick={copyPoolFrom} disabled={locked}>
                Copy pool from an existing position
              </Button>
            ) : null}
          </div>

          <fieldset disabled={locked} className="mt-5 grid gap-4 sm:grid-cols-2">
            <legend className="sr-only">Pool</legend>
            <Field label="Currency 0 (lower address)" className="sm:col-span-2">
              <input
                className={inputClass}
                placeholder="0x…"
                spellCheck={false}
                value={values.currency0}
                onChange={(e) => set("currency0", e.target.value)}
              />
            </Field>
            <Field label="Currency 1 (higher address)" className="sm:col-span-2">
              <input
                className={inputClass}
                placeholder="0x…"
                spellCheck={false}
                value={values.currency1}
                onChange={(e) => set("currency1", e.target.value)}
              />
            </Field>
            <Field label="Fee" hint="In hundredths of a basis point. 3000 is 0.30%. Must match the pool.">
              <input className={inputClass} inputMode="numeric" value={values.fee} onChange={(e) => set("fee", e.target.value)} />
            </Field>
            <Field label="Tick spacing" hint="Must match the pool. Both ticks must be multiples of it.">
              <input
                className={inputClass}
                inputMode="numeric"
                value={values.tickSpacing}
                onChange={(e) => set("tickSpacing", e.target.value)}
              />
            </Field>
            <div className="sm:col-span-2 text-sm">
              <span className="text-foreground">Hook</span>
              <p className="mt-1.5 text-muted">
                {config ? <AddressText address={config.mandateHook} /> : "Read from MandateManager.mandateHook()"}
              </p>
              <p className="mt-1 text-xs text-muted">Fixed. The contract only accepts pools that use this hook.</p>
            </div>

            <div className="flex flex-col gap-1 sm:col-span-2">
              <TokenLine token={token0.facts} name="Currency 0" />
              <TokenLine token={token1.facts} name="Currency 1" />
              {token0.failure || token1.failure || poolFailure ? (
                <p className="text-xs text-warning">
                  {(token0.failure ?? token1.failure ?? poolFailure)?.title}: {(token0.failure ?? token1.failure ?? poolFailure)?.detail}
                </p>
              ) : null}
              {poolKey && pool ? (
                <p className="text-xs text-muted">
                  Pool:{" "}
                  {pool.initialized ? (
                    <span className="text-accent-strong">initialized, current tick {formatInteger(pool.tick)}</span>
                  ) : (
                    <span className="text-warning">not initialized</span>
                  )}
                </p>
              ) : null}
            </div>
          </fieldset>

          <fieldset disabled={locked} className="mt-6 grid gap-4 sm:grid-cols-2">
            <legend className="sr-only">Range and size</legend>
            <Field
              label="Lower tick"
              hint={config ? `Mandate bounds: ${formatInteger(config.minTick)} to ${formatInteger(config.maxTick)}` : undefined}
            >
              <input className={inputClass} inputMode="numeric" placeholder="-600" value={values.tickLower} onChange={(e) => set("tickLower", e.target.value)} />
            </Field>
            <Field label="Upper tick">
              <input className={inputClass} inputMode="numeric" placeholder="600" value={values.tickUpper} onChange={(e) => set("tickUpper", e.target.value)} />
            </Field>
            <Field
              label="Liquidity"
              hint="Raw liquidity units (L), not a token amount. Largest allowed: 2^127 - 1."
              className="sm:col-span-2"
            >
              <input className={inputClass} inputMode="numeric" placeholder="1000000000000000000" value={values.liquidity} onChange={(e) => set("liquidity", e.target.value)} />
            </Field>
            <Field label={`Amount 0 maximum (${sym0})`} hint="The mint reverts if it needs more than this.">
              <input className={inputClass} inputMode="decimal" placeholder="1.0" value={values.amount0Max} onChange={(e) => set("amount0Max", e.target.value)} />
            </Field>
            <Field label={`Amount 1 maximum (${sym1})`} hint="The mint reverts if it needs more than this.">
              <input className={inputClass} inputMode="decimal" placeholder="1.0" value={values.amount1Max} onChange={(e) => set("amount1Max", e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <DeadlineField value={values.deadline} onChange={(d) => set("deadline", d)} reference={reference} disabled={locked} />
            </div>
          </fieldset>

          {live.estimate ? (
            <p className="mt-5 text-sm text-muted">
              Estimated deposit at the current price, rounded up as the pool does:{" "}
              <span className="text-foreground">
                {formatTokenAmount(live.estimate.amount0, decimals0)} {sym0}
              </span>{" "}
              and{" "}
              <span className="text-foreground">
                {formatTokenAmount(live.estimate.amount1, decimals1)} {sym1}
              </span>
              . This is an estimate. The simulation before signing is exact.
            </p>
          ) : null}

          {attempted ? (
            <div className="mt-5">
              <IssueList issues={issues} />
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!auth.ready || locked || reference === null}>
              Review transaction
            </Button>
            {!auth.ready ? <span className="text-xs text-muted">Disabled: {auth.title.toLowerCase()}.</span> : null}
          </div>
        </form>
      )}

      <TxProgress state={tx.state} />

      {result ? (
        result.verified ? (
          <Notice role="status" tone="success" title={`Position #${result.tokenId} created`}>
            <p>
              Read back from the chain: registered in MandateManager, NFT held by MandateManager, liquidity{" "}
              {result.liquidity !== null ? formatInteger(result.liquidity) : "?"}.{" "}
              <Link href="/positions" className="text-foreground underline underline-offset-4">
                View on Positions
              </Link>
              .
            </p>
          </Notice>
        ) : (
          <Notice role="alert" tone="warning" title="Confirmed on-chain, but the position could not be verified">
            <ul className="list-disc pl-5">
              {result.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Notice>
        )
      ) : null}

      {review && finished ? (
        <div>
          <Button variant="secondary" onClick={startOver}>
            {tx.state.phase === "confirmed" ? "Create another position" : "Edit and try again"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
