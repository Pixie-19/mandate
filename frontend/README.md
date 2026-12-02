# Mandate frontend

Dashboard for Mandate. It reads public state from MandateManager and the Uniswap v4 PositionManager on a local Anvil chain. The `/manage` page sends three curator transactions, and only those: `createPosition`, `decreasePosition`, and `collectPositionFees`. Every one goes to MandateManager and is signed in the user's own wallet.

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- A small shadcn-style button (`class-variance-authority`, Radix Slot)
- wagmi and viem, with an injected wallet only
- TanStack Query for polling

WalletConnect is not configured. No project id is required.

## Setup

Contract addresses belong to one deployment. They change every time Anvil is restarted and the deployment scripts run again, so they are configuration, not code.

1. Start Anvil and deploy (see the root `README.md` and `script/README.md`). Note the addresses the scripts print.
2. From `frontend`, copy the example file and fill it in:

```powershell
Copy-Item .env.example .env.local
```

| Variable | Contract | Printed by |
|---|---|---|
| `NEXT_PUBLIC_MANDATE_MANAGER_ADDRESS` | MandateManager | `script/01_DeployMandate.s.sol` |
| `NEXT_PUBLIC_MANDATE_HOOK_ADDRESS` | MandateHook | `script/01_DeployMandate.s.sol` |
| `NEXT_PUBLIC_POOL_MANAGER_ADDRESS` | Uniswap v4 PoolManager | `script/00_DeployV4.s.sol` |
| `NEXT_PUBLIC_POSITION_MANAGER_ADDRESS` | Uniswap v4 PositionManager | `script/00_DeployV4.s.sol` |

3. Install and run:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`.

**Restart `npm run dev` after editing `.env.local`.** Next.js reads `NEXT_PUBLIC_*` values at startup and bakes them into the browser bundle.

`.env.local` is gitignored. `.env.example` is committed and holds placeholders only.

**Never put a private key in a `NEXT_PUBLIC_` variable.** Anything with that prefix is sent to the browser. This app has no use for a private key. It never holds one: transactions are signed by the connected wallet.

### What happens when configuration is wrong

- A missing, malformed, or zero address shows a "Contract configuration incomplete" panel that names each variable. No numbers are shown.
- Addresses that parse but point at a different deployment are caught on the Overview page. It compares the environment with what the contracts report (manager's hook and PositionManager, hook's manager and PoolManager, PositionManager's PoolManager) and shows Match, Mismatch, or Unread for each.
- If the RPC cannot be reached, the pages show an "Anvil is not reachable" panel with a Retry button. Queries refresh every 10 seconds, so the page recovers once Anvil is back.

## Network

The chain in `src/config/chains.ts` is Anvil, chain id `31337`, RPC `http://127.0.0.1:8545`. All reads go to that RPC directly, so a wallet is not needed to see public state.

`Connect Wallet` uses an injected browser wallet when one is installed. A connected wallet on another chain is flagged, and reads continue to use Anvil. The app never asks the wallet to switch networks and never sends on another chain. To send a transaction, switch the wallet to chain 31337 yourself.

## What is read

Every call below is a view function. ABIs are in `src/abi/` and are copied from the Foundry artifacts in `out/`.

**MandateManager** (`src/abi/mandate-manager.ts`)

| Getter | Used for |
|---|---|
| `owner()`, `curator()` | Overview, Settings, wallet role |
| `minTick()`, `maxTick()` | Permitted tick range |
| `paused()` | Manager status |
| `mandateHook()`, `permit2()`, `positionManager()` | Wiring |
| `positionInfrastructureConfigured()` | Infrastructure status |
| `positionTokenIds(uint256)` | Registered NFT ids |
| `isMandatePosition(uint256)` | Registration status |
| `tokenApproved(address)` | Token approval badge |

**MandateHook** (`src/abi/mandate-hook.ts`): `mandateManager()`, `poolManager()`. Cross-checks only.

**PositionManager** (`src/abi/position-manager.ts`): `nextTokenId()`, `getPositionLiquidity(uint256)`, `getPoolAndPositionInfo(uint256)`, `poolManager()`, `ownerOf(uint256)`.

**ERC-20** (`src/abi/erc20.ts`): `symbol()`, to label pool currencies. If a token has no symbol, its address is shown.

### Position registry

`positionTokenIds` is a public array with an index getter and no length getter. The app reads indexes `0 .. nextTokenId - 2` (PositionManager hands out ids from 1, so the registry cannot be longer), up to a cap of 100, and treats the first revert as the end of the list. A network failure is never mistaken for the end of the list. If the cap is reached the page says so.

Ticks are decoded from the packed `PositionInfo` returned by `getPoolAndPositionInfo`: `tickLower = int24(info >> 8)`, `tickUpper = int24(info >> 32)`.

## Pages

| Route | Contents |
|---|---|
| `/` | RPC status, manager status, owner, curator, tick range, position count, hook, infrastructure, wallet role, wiring checks |
| `/positions` | Registered NFT ids with registration, pool, fee, ticks, raw liquidity, NFT holder, and token approvals |
| `/manage` | Create position, Decrease liquidity, and Collect fees. Real transactions, curator only (see below) |
| `/settings` | Live pause state, curator, tick bounds, token approvals, and owner. Real transactions, owner only (see below) |

The wallet role is `Owner`, `Curator`, `Owner and curator`, `Connected wallet, no privileged role`, or `Disconnected`. It is computed by comparing the connected address with `owner()` and `curator()`. Nothing is hardcoded.

## Curator transactions (`/manage`)

The signatures below are taken from `src/MandateManager.sol` and the compiled artifact. The ABI is in `src/abi/mandate-manager-write.ts`.

| Action | Function | Selector |
|---|---|---|
| Create position | `createPosition(PoolKey key, int24 tickLower, int24 tickUpper, uint256 liquidity, uint256 amount0Max, uint256 amount1Max, uint256 deadline)` | `0x9022975f` |
| Decrease liquidity | `decreasePosition(uint256 tokenId, uint128 liquidityToRemove, uint256 amount0Min, uint256 amount1Min, uint256 deadline)` | `0x305826e6` |
| Collect fees | `collectPositionFees(uint256 tokenId, uint256 amount0Min, uint256 amount1Min, uint256 deadline)` | `0x71015142` |

### Who may send

A connected wallet is not treated as authorized. The page checks, in order: contract addresses configured, manager readable, wallet connected, wallet on chain 31337, wallet address equal to `MandateManager.curator()` read from the chain, and for `createPosition` only, the manager not paused. If any check fails the review button is disabled and the page says which one. The checks run again, against the chain, immediately before the wallet is asked to sign.

`decreasePosition` and `collectPositionFees` stay available while the manager is paused. `createPosition` does not, which matches the contract.

### What the app will not do

- It does not mint tokens, run a faucet, transfer tokens to the manager, set approvals, or initialize a pool. If the manager lacks a balance or approval, the form says so and points to the setup in `script/README.md` (Stage 2 and Stage 3). The pool must already exist at the price it has.
- It does not hold a key, switch networks, or send from a different wallet than the one you connected.
- It offers only positions that `isMandatePosition` confirms.

### The flow

1. Fill the form. Every field is a real parameter of the contract call. Live checks show token symbols, decimals, the manager's balances, approvals, and whether the pool is initialized.
2. **Review.** The page re-reads the chain clock and your inputs, then shows the function, every parameter, the signing account, MandateManager's address, and the chain. Nothing has been sent.
3. **Confirm.** The page re-checks authorization, simulates the call with `eth_call` (a revert is decoded into plain language and nothing is sent), then asks the wallet to sign.
4. The page waits for the receipt. "Confirmed" appears only for a receipt with status `success`. A reverted receipt is shown as a failure, with the reason from replaying the call one block earlier.
5. The page then reads the chain again and reports what changed:
   - Create: the new id from the `PositionCreated` event must be registered, owned by MandateManager, and hold the requested liquidity. Otherwise the result is a warning, not a success.
   - Decrease: liquidity before and after, and the manager's token balance change.
   - Collect: the manager's token balances before and after. It says fees were paid out only if a balance rose.

A review is dropped if the wallet, chain, or curator changes, so it cannot reappear later with an old deadline. One transaction can be in flight at a time.

### Deadlines

The contract rejects `deadline <= block.timestamp`. On Anvil the latest block can lag far behind the wall clock, so the page uses the later of the two when it checks. Presets count from the moment you press Review. Custom times use your local time zone.

### Minimums

- Decrease: `amount0Min` and `amount1Min` floor the principal returned. Zero means no slippage protection, and the page says so.
- Collect: the contract collects by decreasing zero liquidity, so these floors apply to a principal of zero. A nonzero value normally reverts with `MinimumAmountInsufficient`. They are not fee minimums. They are exposed only because the signature has them.

### Errors

Custom errors from MandateManager, Uniswap v4 (including ones wrapped by `WrappedError` when the hook reverts), and the wallet are decoded in `src/lib/tx-errors.ts`. The error list in `src/abi/revert-errors.ts` was generated from the Foundry artifacts. Wallet rejection, wrong chain, missing gas, and RPC failure each get their own message.

## Owner administration (`/settings`)

Each card shows the current on-chain value first, marked read-only, and the controls below it, marked owner only. The page is usable when disconnected or when the RPC is down: values show what could be read, and every action button is disabled with the reason.

The signatures were checked against `src/MandateManager.sol`, the compiled artifact, and `cast sig`. The ABI is in `src/abi/mandate-manager-admin.ts`.

| Action | Function | Selector | Contract restrictions |
|---|---|---|---|
| Pause / unpause | `setPaused(bool shouldPause)` | `0x16c38b3c` | `onlyOwner`. Allowed in either state |
| Update curator | `updateCurator(address newCurator)` | `0x0c6a62dd` | `onlyOwner`. Zero reverts `InvalidAddress`. Allowed while paused |
| Update tick bounds | `updateTickBounds(int24 newMinTick, int24 newMaxTick)` | `0x9c745998` | `onlyOwner`. Reverts `ContractPaused` while paused, `InvalidTickBounds` when min >= max |
| Approve token | `approveToken(address token, uint48 permitExpiration)` | `0x76c7dfd5` | `onlyOwner`. Reverts `ContractPaused`, `TokenAlreadyApproved`, `InvalidPermitExpiration(uint48)` for a past or `type(uint48).max` expiration |
| Revoke approval | `revokeTokenApproval(address token)` | `0x15c92678` | `onlyOwner`. Allowed while paused. Reverts `TokenNotApproved` |

### Who may send

The same flow and checks as `/manage`, with `MandateManager.owner()` in place of `curator()`. The role comes from `useManagerAuthorization`, and `useCuratorAuthorization` is now a thin wrapper over it, so there is one authorization path. Pause rules are per action: tick bounds and approval need the manager unpaused, while pause, curator, and revocation do not. The app never switches networks.

### What each action says and checks

- **Pause.** Pausing blocks `createPosition`, `updateTickBounds`, `approveToken`, and any liquidity addition in pools that use the Mandate hook. It does not block decreasing liquidity, collecting fees, revoking approvals, changing the curator, or unpausing. Success requires `paused()` to equal the target after the receipt.
- **Curator.** Rejects an invalid address, a bad mixed-case checksum, the zero address, and the current curator. Warns if the owner is chosen. The review shows the current and proposed curator.
- **Tick bounds.** Whole numbers within `int24`, min < max, not unchanged. The bounds apply to new positions and to any liquidity added through the hook. Existing positions are not changed or closed, and the review names registered positions that lie outside the new bounds.
- **Approve.** Needs a valid non-zero token address with contract code, not already approved, and an expiration in the future. The contract does not check for code, because a call to an empty address succeeds, so the app does. The app also caps the expiration at 365 days from review and offers 1, 7, 30, 90, and 365 day presets. That cap is this app's policy, not a contract rule. The review shows the token, symbol, expiration (local time, unix, and offset), the Permit2 amount, and that the ERC-20 allowance to Permit2 has no expiry of its own.
- **Revoke.** Needs an approved token. The review explains that it removes two layers: the ERC-20 allowance from MandateManager to Permit2, and the Permit2 allowance from MandateManager to PositionManager. Existing positions are not affected.

### Verification after the receipt

A receipt with status `success` is not enough. After it, the app reads the chain again and compares with what the action was meant to do: `paused()`, `curator()`, `minTick()` and `maxTick()`, or for approvals `tokenApproved`, the ERC-20 allowance, and the Permit2 amount and expiration (`src/lib/approval.ts`). Only a match shows a success notice. A mismatch is shown as a warning, and a failed read-back as "not verified". While the read-back runs the card says so, and does not say confirmed.

A review is also dropped when the wallet, chain, owner, or pause state changes under it. A stale review that is confirmed anyway is refused before signing (`StaleReviewError`).

## Not shown, on purpose

- No prices, fees earned, APY, or returns. Accrued fees are not readable from the manager, so collect results are measured from balance changes.
- No ERC-20 rescue, position NFT rescue, or infrastructure reconfiguration. The contract has these or related functions, but this app does not expose them.
- No ownership transfer. The contract has no such function.
- No activity feed. Event history is not read yet.
- Liquidity is the raw `uint128` from `getPositionLiquidity`.

## Layout

```
src/abi/        Contract ABIs (as const), separate from UI
src/config/     chains, wagmi, validated contract addresses
src/hooks/      useManagerConfig, useWalletRole, useRegisteredPositions,
                usePositionRegistration, useRpcStatus, useManagerAuthorization,
                useCuratorAuthorization, useOwnerAction, useApprovalFacts,
                useManagerTransaction, useTokenFacts, usePoolFacts, useReferenceTime
src/lib/        error classification, formatting, position-info decoding, form
                validation, call builders, tx error decoding, Uniswap tick math
src/components/ shell, live-read helpers, page views, tx (review, progress), manage (forms)
```

## Production check

```powershell
npm run build
```

## Fonts

`next/font` loads Instrument Sans, Instrument Serif, and Special Gothic Condensed One from Google Fonts. The interface reads `--font-sans`, `--font-serif`, and `--font-label` in `src/app/globals.css`. Change those variables to retarget the type.
