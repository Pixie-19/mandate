# Mandate

**Curated concentrated liquidity for Uniswap v4.**

Mandate is an on-chain liquidity management protocol. An owner sets a curator and a tick range. The curator can create and manage Uniswap v4 positions inside that range. A hook rejects liquidity additions outside the range.

The long-term goal is performance-accountable curation. Performance scoring, automatic rebalancing, challenger competition, automatic curator replacement, and migration are not implemented.

> **Current stage:** Hook, manager, local deployment scripts, tests, and a local frontend in [`frontend/`](frontend/README.md). The frontend builds with `npm run build` and works against a local Anvil chain. Nothing is deployed to a public testnet or mainnet. The Anvil walkthrough is [script/README.md](script/README.md).

## The Problem

Concentrated liquidity can fall outside the active price range as the market moves. Keeping a position useful takes monitoring and adjustment. Delegating that work to a curator means giving someone control over a position, with no common on-chain limit on where they may place it.

Mandate puts that limit in the hook and the manager. It does not yet measure whether the curator's choices made the position more valuable.

Fee growth alone is not total LP profitability. Fees can increase while the position loses value because the price moved, the remaining principal changed, or the tokens received are worth less than the liquidity that was supplied. Mandate records fee collection. It does not score that result.

## How Mandate Works

Two contracts share the work.

**MandateManager** (`src/MandateManager.sol`) holds the roles, the tick bounds, the pause flag, the token approvals, and the position registry. The curator creates, decreases, and collects through this contract. The contract calls Uniswap v4 `PositionManager`. It does not call `PoolManager` itself.

**MandateHook** (`src/MandateHook.sol`) is the pool's hook. `beforeAddLiquidity` asks `MandateManager.isTickRangeAllowed`. `beforeRemoveLiquidity` allows removal, including while the manager is paused. The hook's manager address is fixed in its constructor.

`PoolManager` invokes the hook during liquidity changes. A direct `PositionManager` mint does not go through `MandateManager.createPosition`, but it still reaches `beforeAddLiquidity` if the pool uses this hook.

### Owner and curator

The deployer of `MandateManager` is the owner. There is no ownership-transfer function.

The owner can:

- Set the curator with `updateCurator`.
- Set the tick bounds with `updateTickBounds`. This is rejected while paused.
- Pause or unpause with `setPaused(bool)`. `false` unpauses. There is no separate unpause function.
- Configure Permit2, PositionManager, and MandateHook once with `configurePositionInfrastructure`.
- Approve and revoke ERC-20 spending with `approveToken` and `revokeTokenApproval`.
- Rescue tokens and unregistered position NFTs while paused.

The curator can:

- Create a position with `createPosition`. This is also rejected while paused.
- Remove liquidity with `decreasePosition`. Pause does not block this.
- Collect fees with `collectPositionFees`. Pause does not block this.

The curator cannot change bounds, approvals, pause state, or the hook, and cannot take a registered position NFT.

### Tick-range enforcement

`createPosition` checks the pair before it calls PositionManager. It reverts with `InvalidTickRange` when `tickLower >= tickUpper`, either tick is outside `minTick` and `maxTick`, or either tick is not a multiple of the pool's tick spacing.

`MandateHook.beforeAddLiquidity` calls `isTickRangeAllowed` once for the whole pair. That view returns true only when the manager is not paused, `tickLower < tickUpper`, and both ticks are inside the configured bounds. It does not check tick spacing. A misaligned pair can pass the hook and still fail later in the pool. The manager rejects that pair first when the curator uses `createPosition`.

The hook applies to every liquidity addition in a pool that uses it, not only to positions created by MandateManager.

`MandateManager.InvalidTickRange(int24,int24)` and `MandateHook.InvalidTickRange(int24,int24)` share a selector. The caller distinguishes them. A hook failure on a direct PositionManager mint is wrapped around `beforeAddLiquidity`.

### Emergency pause

`setPaused(true)` blocks new Mandate positions. `onlyCurator` checks the sender first. A paused call from the curator passes that authorization check and then reverts with `ContractPaused`. A caller who is not the curator reverts with `NotCurator` before the pause check.

`updateTickBounds` and `approveToken` also revert with `ContractPaused`.

`decreasePosition`, `collectPositionFees`, `revokeTokenApproval`, and `updateCurator` do not read the pause flag.

While paused, `isTickRangeAllowed` is false for every range. The hook therefore rejects new liquidity on the hooked pool, including a direct PositionManager mint. `beforeRemoveLiquidity` still allows removal.

### Position NFTs

`createPosition` mints the position NFT to MandateManager, appends the id to `positionTokenIds`, and sets `isMandatePosition`. The curator does not receive the NFT. Decreasing liquidity does not remove the id from the registry.

`rescuePositionNFT` can send an NFT that was transferred to the manager by mistake. It reverts for a registered Mandate position. The manager must own the NFT, infrastructure must be configured, and the manager must be paused.

The contract can mint more than one position in the same pool and range. The stage 3 script refuses a duplicate for the same pool and ticks. The contract does not.

### Permit2

`approveToken` gives the ERC-20 a `type(uint256).max` allowance to Permit2, then gives PositionManager a Permit2 allowance of `type(uint160).max` until `permitExpiration`.

The expiration has to be after `block.timestamp`. `type(uint48).max` is rejected, so the Permit2 allowance is not permanent. The underlying ERC-20 allowance does not expire by itself. `revokeTokenApproval` clears both. Permit2 will not pull the token for PositionManager after the expiration, even if the ERC-20 allowance is still present.

`createPosition` spends the manager's own token balances. PositionManager pulls them through that Permit2 allowance.

### Deadlines and slippage

`createPosition`, `decreasePosition`, and `collectPositionFees` take a `deadline`. The manager reverts with `DeadlineExpired` when `deadline <= block.timestamp`, before it calls PositionManager. The same deadline is forwarded to `modifyLiquidities`.

Slippage limits are caller-supplied.

- `createPosition` takes `amount0Max` and `amount1Max`, the most of each token the mint may spend.
- `decreasePosition` takes `amount0Min` and `amount1Min`, the least principal the decrease must receive. Zero disables that output floor.
- `collectPositionFees` uses the same kind of principal minimums on a zero-liquidity decrease. Principal output is zero, so a nonzero minimum normally reverts inside PositionManager. When that happens, the whole call reverts and no fees are collected. When the call succeeds, which it does with zero minimums, the accrued fees are sent to MandateManager.

Amounts above `type(uint128).max` revert before the action is encoded. Liquidity above `int128` max reverts as well.

### Rescue

Both rescue functions are owner-only and require the manager to be paused.

`rescueERC20(token, recipient, amount)` sends an ERC-20 balance held by the manager. Amount and both addresses must be nonzero. This can move position principal or collected fees. It does not move the position NFT.

`rescuePositionNFT(tokenId, recipient)` sends an unregistered NFT the manager holds. A registered Mandate position stays in the contract.

## Architecture

```mermaid
flowchart TB
  Owner["Owner"]
  Curator["Curator"]
  Manager["MandateManager"]
  Hook["MandateHook"]
  PoolManager["Uniswap v4 PoolManager"]
  PositionManager["PositionManager"]
  Permit2["Permit2"]
  Tokens["ERC-20 tokens"]
  NFT["Position NFT"]

  Owner -->|"configure, pause, bounds, approvals, rescue"| Manager
  Curator -->|"createPosition, decreasePosition, collectPositionFees"| Manager
  Manager -->|"ERC-20 approval for Permit2"| Tokens
  Manager -->|"Permit2 allowance for PositionManager"| Permit2
  Manager -->|"modifyLiquidities"| PositionManager
  PositionManager -->|"unlock and modifyLiquidity"| PoolManager
  PositionManager -->|"settle: asks Permit2 to pull the manager's tokens"| Permit2
  Permit2 -->|"transferFrom, spending the manager's ERC-20 allowance"| Tokens
  Tokens -->|"the manager's tokens arrive at"| PoolManager
  PoolManager -->|"beforeAddLiquidity and beforeRemoveLiquidity"| Hook
  Hook -->|"isTickRangeAllowed"| Manager
  PositionManager -->|"mints and holds custody for the manager"| NFT
  NFT -->|"owner is MandateManager"| Manager
```

Manager calls are the solid path from the curator or owner into MandateManager, then from MandateManager into PositionManager and Permit2. Hook callbacks are the path from PoolManager into MandateHook and back to `isTickRangeAllowed`. A direct PositionManager mint skips `createPosition` and still enters the hook callback if the pool uses MandateHook.

## Transaction flow

```mermaid
sequenceDiagram
  participant Owner
  participant Curator
  participant Manager as MandateManager
  participant Permit2
  participant PM as PositionManager
  participant Pool as PoolManager
  participant Hook as MandateHook

  Owner->>Manager: configurePositionInfrastructure
  Owner->>Manager: approveToken
  Manager->>Permit2: approve PositionManager until expiration
  Curator->>Manager: createPosition
  Note over Manager: curator, pause, deadline, hook, bounds, spacing
  Manager->>PM: modifyLiquidities
  PM->>Pool: unlock, then modifyLiquidity
  Pool->>Hook: beforeAddLiquidity
  Hook->>Manager: isTickRangeAllowed
  Manager-->>Hook: true or false
  Hook-->>Pool: allow, or InvalidTickRange
  PM->>Permit2: settle the manager's tokens
  PM-->>Manager: position NFT is owned by the manager
  Note over Manager: record tokenId in isMandatePosition
  Curator->>Manager: decreasePosition or collectPositionFees
  Manager->>PM: modifyLiquidities
  PM->>Pool: modifyLiquidity
  Pool->>Hook: beforeRemoveLiquidity
  Note over Hook: removal is allowed, including while paused
```

## Technology stack

- Solidity 0.8.26 contracts, compiled with solc 0.8.30
- Foundry
- Uniswap v4 Core and PositionManager
- Permit2
- OpenZeppelin Uniswap Hooks
- Hookmate deployment artifacts for the local v4 scripts
- Frontend (`frontend/`): Next.js App Router, TypeScript, Tailwind CSS, wagmi, viem, and TanStack Query, with an injected browser wallet only

## Repository structure

```text
mandate/
├── src/
│   ├── MandateHook.sol
│   ├── MandateManager.sol
│   └── Counter.sol              # Uniswap template hook, not used by Mandate
├── test/
│   ├── MandateHook.t.sol
│   ├── MandateManager.t.sol
│   ├── Counter.t.sol            # template tests
│   └── utils/                   # includes the EasyPosm template tests
├── script/
│   ├── 00_DeployV4.s.sol        # Mandate stage 1
│   ├── 01_DeployMandate.s.sol   # Mandate stage 2
│   ├── 02_CreateMandatePosition.s.sol
│   ├── 03_ManageMandatePosition.s.sol
│   ├── 04_DemoEmergencyPause.s.sol
│   ├── 05_DemoTickEnforcement.s.sol
│   ├── 06_DeployLocalPoolSwapTest.s.sol   # optional local swap demo, test-only helper
│   ├── 07_ExecuteLocalSwap.s.sol          # optional local swap demo
│   ├── README.md
│   ├── base/                    # shared by the legacy template scripts
│   └── legacy/                  # original Counter template, not the Mandate demo
├── frontend/                    # Next.js dashboard for a local Anvil deployment
├── foundry.toml
├── remappings.txt
└── README.md
```

The numbered scripts `00` to `05` in `script/` are the Mandate demo. Scripts `06` and `07` are an optional local swap and fee-collection extension. The numbered scripts in `script/legacy/` are the original Counter template. They do not deploy or operate Mandate.

## Setup

### Prerequisites

- Git
- Foundry, with a solc that can compile 0.8.30 for the Cancun EVM

### Install dependencies

This repository uses git submodules for `lib/forge-std`, `lib/uniswap-hooks`, and `lib/hookmate`.

```bash
git clone --recurse-submodules https://github.com/Pixie-19/mandate.git
cd mandate
```

If the clone did not initialize submodules:

```bash
git submodule update --init --recursive
```

### Tests

```bash
forge test
```

The source contains 102 `test*` functions:

- 94 Mandate tests: 49 in `test/MandateHook.t.sol` and 45 in `test/MandateManager.t.sol`
- 8 template tests: 2 in `test/Counter.t.sol` and 6 in `test/utils/libraries/EasyPosm.t.sol`

Mandate coverage includes hook tick checks, curator and owner authorization, position creation and NFT custody, liquidity decrease, fee collection, pause behavior, Permit2 approval and expiration, deadlines, uint128 limits, hook identity, and rescue.

### Local demo

The Anvil deployment and the six-stage demo are documented in [script/README.md](script/README.md). Stage 6 is simulation-only. Do not add `--broadcast` to that command.

[script/README.md](script/README.md) also documents an optional local swap and fee-collection demonstration. It uses `PoolSwapTest`, a test-only helper from Uniswap's v4-core test folder. It is not a production router, and this repository does not deploy or include one.

### Frontend

`frontend/` is a Next.js dashboard for a local Anvil deployment. Setup and details are in [frontend/README.md](frontend/README.md).

- `/` and `/positions` read live state from the contracts: roles, pause state, tick bounds, wiring checks, registered positions, and token approvals.
- `/manage` sends the three curator transactions: `createPosition`, `decreasePosition`, and `collectPositionFees`.
- `/settings` sends the owner transactions `setPaused`, `updateCurator`, `updateTickBounds`, `approveToken`, and `revokeTokenApproval`.
- Every transaction is signed in the user's own injected browser wallet. The app holds no private key and never switches the wallet's network.
- Each action checks that the connected wallet is the on-chain curator or owner and that the wallet is on chain 31337. It simulates the call, waits for a successful receipt, and reads the chain again before it reports success.

The frontend is build-verified: `npx tsc --noEmit --incremental false`, `npm run lint`, and `npm run build` all passed when last run. It is configured for Anvil (chain id 31337, `http://127.0.0.1:8545`) only. It has not been deployed or hosted anywhere.

## Implemented and not implemented

Implemented:

- MandateHook before-add and before-remove callbacks
- Owner and curator roles
- Tick bounds and manager-side spacing checks
- Position creation, NFT custody, and `isMandatePosition`
- Liquidity decrease and fee collection
- Emergency pause, with decrease and fee collection still available
- One-time Permit2, PositionManager, and hook configuration
- Finite Permit2 expiration and revocation
- Deadlines and caller-supplied slippage limits
- Owner rescue of ERC-20 balances and unregistered NFTs while paused
- Local Anvil scripts for deployment and the six-stage demo
- An optional local swap and fee-collection demonstration, using the test-only `PoolSwapTest` helper
- A local frontend with live reads, curator transactions (`/manage`), and owner transactions (`/settings`), signed in the user's own wallet

Not implemented:

- Performance scoring
- Automatic rebalancing
- Challenger competition, challenger bonds, or shadow evaluation
- Automatic curator replacement
- Migration
- A production swap router
- Frontend controls for ERC-20 rescue, position NFT rescue, and infrastructure configuration
- A verified public-testnet deployment, or any hosted deployment of the frontend

## Roadmap

### Phase 1 — Core protocol

- [x] MandateHook and tick-range enforcement
- [x] Owner and curator permissions
- [x] PositionManager and Permit2
- [x] Position creation, NFT custody, liquidity decrease, and fee collection
- [x] Pause, deadlines, slippage limits, and rescue
- [ ] Position rebalancing
- [ ] Broader edge-case testing, including hook behavior while paused and duplicate ranges

### Phase 2 — Performance accountability

- [ ] Track curator position performance
- [ ] Separate fee growth from total LP profitability
- [ ] Benchmark a liquidity strategy
- [ ] Evaluate challenger strategies in shadow mode
- [ ] Introduce challenger bonds
- [ ] Replace a curator from sustained performance

### Phase 3 — Demonstration

- [x] Local deployment and demonstration documentation in `script/README.md`
- [x] Frontend in `frontend/`: live reads, curator and owner transactions, local Anvil only, build-verified
- [ ] Recorded project demo
- [ ] Verified public-testnet deployment

## Current limitations

- Positions are individual NFTs held by the manager, not pooled LP shares.
- Native ETH pairs are rejected.
- The hook checks bounds and pause, not tick spacing.
- Any in-range addition to a hooked pool is allowed, not only MandateManager positions.
- The owner key cannot be rotated.
- The owner can change the curator, the bounds, and the approved tokens, and can withdraw ERC-20 balances while paused.
- The stage 4 demo passes zero slippage minimums. The contract accepts the caller's limits. Zero is not a production setting.
- `src/Counter.sol` and `script/legacy/` remain from the Uniswap template.
- The frontend works with a local Anvil chain only. It reads contract addresses from `frontend/.env.local`, which has to be updated after every redeployment. It has no automated test suite. Its transactions were exercised on a local Anvil chain using a test-only stand-in wallet, not a real browser wallet extension.
- The frontend does not expose rescue, infrastructure configuration, or ownership. It does not show prices, returns, or curator performance.
- The frontend's 365-day cap on a Permit2 approval expiration is a frontend policy. The contract itself accepts any finite future expiration below `type(uint48).max`.
- `PoolSwapTest`, used in the optional swap demonstration, is a local test helper with no deadline or minimum-output parameter. A public deployment would need a production swap path, slippage and deadline protection, real tokens, and securely managed keys, none of which this repository currently provides.

## Vision

The protocol should make a curator's range explicit and enforceable. Later work can make the result measurable. Fee income by itself is not that measurement.

---

**Repository:** https://github.com/Pixie-19/mandate  
**Project:** Mandate
