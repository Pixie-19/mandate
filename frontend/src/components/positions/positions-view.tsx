"use client";

import { AddressText } from "@/components/live/address-text";
import { Notice } from "@/components/live/notice";
import { ReadGate } from "@/components/live/read-gate";
import { useRegisteredPositions, type PositionView, type RegisteredPositions, type TokenView } from "@/hooks/use-registered-positions";
import { formatInteger, formatPoolFee, shortAddress } from "@/lib/format";

function tokenLabel(address: string, tokens: TokenView[]) {
  const token = tokens.find((t) => t.address.toLowerCase() === address.toLowerCase());
  return token?.symbol ?? shortAddress(address);
}

function Unavailable() {
  return <span className="text-muted">Unavailable</span>;
}

function RegistrationBadge({ registered }: { registered: boolean | null }) {
  if (registered === null) return <Unavailable />;
  return (
    <span className={registered ? "text-accent-strong" : "text-warning"}>
      {registered ? "Registered" : "Not registered"}
    </span>
  );
}

function PositionRow({ position, tokens }: { position: PositionView; tokens: TokenView[] }) {
  const { pool } = position;

  return (
    <tr className="border-t border-line align-top">
      <th scope="row" className="px-4 py-4 text-left font-display text-xl">
        #{position.tokenId.toString()}
      </th>
      <td className="px-4 py-4">
        <RegistrationBadge registered={position.registered} />
      </td>
      <td className="px-4 py-4">
        {pool ? (
          <>
            <p>
              {tokenLabel(pool.currency0, tokens)} / {tokenLabel(pool.currency1, tokens)}
            </p>
            <p className="mt-1 text-xs text-muted">
              Fee {formatPoolFee(pool.fee)} · tick spacing {pool.tickSpacing}
            </p>
          </>
        ) : (
          <Unavailable />
        )}
      </td>
      <td className="px-4 py-4">
        {position.tickLower !== null && position.tickUpper !== null ? (
          <span>
            {formatInteger(position.tickLower)} to {formatInteger(position.tickUpper)}
          </span>
        ) : (
          <Unavailable />
        )}
      </td>
      <td className="px-4 py-4">
        {position.liquidity !== null ? formatInteger(position.liquidity) : <Unavailable />}
      </td>
      <td className="px-4 py-4">
        {position.owner ? (
          <>
            <p>{position.ownedByManager ? "MandateManager" : "Other address"}</p>
            <p className="mt-1 text-xs text-muted" title={position.owner}>
              {shortAddress(position.owner)}
            </p>
          </>
        ) : (
          <Unavailable />
        )}
      </td>
    </tr>
  );
}

function PositionsContent({ data }: { data: RegisteredPositions }) {
  if (!data.positionManager) {
    return (
      <Notice tone="warning" title="Position infrastructure is not configured">
        MandateManager reports no PositionManager, so there is nothing to read. The owner must call{" "}
        <code>configurePositionInfrastructure</code> first.
      </Notice>
    );
  }

  return (
    <>
      {data.truncated ? (
        <Notice tone="warning" title="Registry list is capped">
          Only the first entries are shown. More ids may be registered than this page reads.
        </Notice>
      ) : null}

      {data.positions.length === 0 ? (
        <section className="rounded-card border border-line bg-surface px-5 py-10 text-center">
          <h2 className="font-display text-2xl">No registered positions</h2>
          <p className="mt-2 text-sm text-muted">
            MandateManager.positionTokenIds is empty. PositionManager has minted {formatInteger(data.nextTokenId! - 1n)} NFT
            {data.nextTokenId! - 1n === 1n ? "" : "s"} in total.
          </p>
        </section>
      ) : (
        <section className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[44rem] text-sm">
            <caption className="sr-only">Positions registered in MandateManager</caption>
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="px-4 py-3 font-normal">NFT id</th>
                <th scope="col" className="px-4 py-3 font-normal">Registration</th>
                <th scope="col" className="px-4 py-3 font-normal">Pool</th>
                <th scope="col" className="px-4 py-3 font-normal">Ticks</th>
                <th scope="col" className="px-4 py-3 font-normal">Liquidity</th>
                <th scope="col" className="px-4 py-3 font-normal">NFT holder</th>
              </tr>
            </thead>
            <tbody>
              {data.positions.map((position) => (
                <PositionRow key={position.tokenId.toString()} position={position} tokens={data.tokens} />
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data.tokens.length > 0 ? (
        <section className="rounded-card border border-line bg-surface p-5">
          <h2 className="font-display text-2xl">Tokens in these pools</h2>
          <ul className="mt-3 flex flex-col gap-3 text-sm">
            {data.tokens.map((token) => (
              <li key={token.address} className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4">
                <span className="w-24 shrink-0">{token.symbol ?? "No symbol"}</span>
                <AddressText address={token.address} className="text-muted" />
                <span
                  className={
                    token.approved === null ? "text-muted" : token.approved ? "text-accent-strong" : "text-warning"
                  }
                >
                  {token.approved === null ? "Approval unavailable" : token.approved ? "Approved" : "Not approved"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="text-xs text-muted">
        Liquidity is the raw value from <code>getPositionLiquidity</code>. Ticks are decoded from{" "}
        <code>getPoolAndPositionInfo</code>. No prices, token amounts, fees earned, or returns are shown.
      </p>
    </>
  );
}

export function PositionsView() {
  const positions = useRegisteredPositions();

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <ReadGate state={positions} loadingLabel="Reading the position registry…">
        {(data) => <PositionsContent data={data} />}
      </ReadGate>
    </div>
  );
}
