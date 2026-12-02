# Mandate

### Curated liquidity. Enforced boundaries. Accountable management.

Mandate is a liquidity-management protocol built on **Uniswap v4** that introduces enforceable tick-range constraints for curator-managed concentrated liquidity positions.

It gives liquidity managers a controlled environment to create and manage positions while allowing protocol owners to define the boundaries within which new liquidity can be added.

Instead of relying entirely on curator discretion, Mandate enforces configured liquidity ranges at the protocol level through a Uniswap v4 Hook.

---

## The Problem

Concentrated liquidity gives liquidity providers control over the price ranges in which their capital is deployed. However, managing these positions requires active decisions about where liquidity should be allocated and when positions should be adjusted.

When liquidity is managed by an external curator or strategy manager, several questions arise:

- Can the curator deploy liquidity outside the intended price range?
- Can the protocol owner restrict where new liquidity is added?
- Can existing positions be managed safely during an emergency?
- Can permissions and responsibilities be separated between the owner and curator?

Mandate addresses these concerns by combining configurable management permissions with on-chain tick-range enforcement.

## The Solution

Mandate introduces a two-role management model:

- **Owner:** Configures the protocol, appoints the curator, defines permitted tick bounds, manages token approvals, and controls emergency pause functionality.
- **Curator:** Creates and manages registered liquidity positions within the configured constraints.

A dedicated Uniswap v4 Hook enforces the configured tick bounds whenever liquidity is added to pools using that Hook.

This makes the permitted range an on-chain constraint rather than merely a frontend convention.

## How It Works

1. The owner deploys the MandateManager and a MandateHook that points to it, with the permitted minimum and maximum tick bounds set on the manager.
2. The owner configures the manager once with the Uniswap v4 Permit2 and PositionManager addresses and the MandateHook (`configurePositionInfrastructure`).
3. The owner approves each token the manager may spend (`approveToken`), with a finite Permit2 expiration.
4. The curator creates a concentrated liquidity position through MandateManager (`createPosition`).
5. The manager validates the requested range and registers the position.
6. When liquidity is added in a pool that uses the Hook, the Hook asks the manager whether the tick range is allowed (`isTickRangeAllowed`) and reverts if it is not.
7. The curator can decrease liquidity and collect fees from registered positions.
8. The owner can pause the system in an emergency.

### Architecture

The diagram shows the contract calls used by the implementation. Token transfers during a position mint go through Permit2.

```mermaid
flowchart TD
    Owner -->|"setPaused, updateCurator, updateTickBounds, approveToken, revokeTokenApproval"| Manager[MandateManager]
    Curator -->|"createPosition, decreasePosition, collectPositionFees"| Manager
    Manager -->|"modifyLiquidities"| PositionManager[Uniswap v4 PositionManager]
    Manager -->|"ERC-20 approval and Permit2 allowance"| Permit2
    PositionManager -->|"modify liquidity"| PoolManager[Uniswap v4 PoolManager]
    PositionManager -->|"pull the manager's tokens"| Permit2
    Permit2 -->|"transfer tokens"| PoolManager
    PositionManager -->|"mint position NFTs to"| Manager
    PoolManager -->|"beforeAddLiquidity, beforeRemoveLiquidity"| Hook[MandateHook]
    Hook -->|"isTickRangeAllowed, view call"| Manager
```

## Key Features

### 1. On-chain tick-range enforcement

- Owner-configurable minimum and maximum ticks.
- Manager validates position ranges during creation.
- Hook enforces permitted ranges on liquidity additions in its pools. The Hook reads the bounds from MandateManager, and it rejects every liquidity addition while the manager is paused.
- Tick values must also satisfy the pool's tick-spacing requirements.

### 2. Role-based management

- Owner-controlled curator appointment.
- Curator-controlled position management.
- Owner-controlled protocol configuration.
- Separate permissions for operational and administrative actions.

### 3. Registered position management

- MandateManager holds registered position NFTs.
- Position registration is tracked on-chain.
- Curators can decrease liquidity and collect position fees.
- Existing positions remain unchanged when permitted tick bounds are updated.

### 4. Emergency controls

- Owner can pause the protocol.
- While paused, `createPosition`, `updateTickBounds`, and `approveToken` revert, and the Hook rejects liquidity additions in its pools.
- Liquidity decreases, fee collection, `revokeTokenApproval`, and `updateCurator` are not blocked by the pause. The Hook never blocks liquidity removal.
- While paused, the owner can also rescue ERC-20 tokens held by the manager (`rescueERC20`) and NFTs that were sent to it by mistake and are not registered positions (`rescuePositionNFT`).

### 5. Token approval management

- Explicit, owner-only token approval workflow with a finite Permit2 expiration.
- Permit2 integration: an ERC-20 approval from the manager to Permit2 and a Permit2 allowance for PositionManager.
- Token approval revocation.
- `approveToken` rejects addresses with no contract code. If the Permit2 approval reverts, the whole call reverts, so the earlier ERC-20 approval is rolled back and the token is not marked approved. This is covered by a test.

## Technology Stack

| Layer | Technologies |
|---|---|
| Smart contracts | Solidity 0.8.30, Foundry |
| AMM infrastructure | Uniswap v4 Core |
| Position management | Uniswap v4 PositionManager |
| Hooks | Uniswap v4 Hooks, using `BaseHook` from OpenZeppelin Uniswap Hooks |
| Token approvals | Permit2 |
| Test libraries | forge-std, hookmate, Solmate (test token mocks) |
| Frontend | Next.js, React, TypeScript, TanStack Query |
| Styling | Tailwind CSS |
| Wallet interaction | wagmi, viem (injected wallet) |
| Local development | Anvil |

## Project Structure

```text
mandate/
├── src/
│   ├── MandateManager.sol
│   ├── MandateHook.sol
│   └── Counter.sol                  (leftover from the Foundry v4 template)
├── test/
│   ├── MandateManager.t.sol
│   ├── MandateHook.t.sol
│   ├── Counter.t.sol                (template test)
│   └── utils/                       (shared test helpers)
├── script/
│   ├── 00_DeployV4.s.sol
│   ├── 01_DeployMandate.s.sol
│   ├── 02_CreateMandatePosition.s.sol
│   ├── 03_ManageMandatePosition.s.sol
│   ├── 04_DemoEmergencyPause.s.sol
│   ├── 05_DemoTickEnforcement.s.sol
│   ├── 06_DeployLocalPoolSwapTest.s.sol   (optional local swap demo)
│   ├── 07_ExecuteLocalSwap.s.sol          (optional local swap demo)
│   ├── base/                        (shared script helpers)
│   ├── legacy/                      (older template scripts)
│   └── README.md
├── frontend/
│   ├── src/app/                     (pages: /, /positions, /manage, /settings)
│   ├── src/components/
│   ├── src/hooks/
│   ├── src/lib/
│   └── .env.example
├── lib/                             (git submodules: forge-std, uniswap-hooks, hookmate)
├── foundry.toml
├── LICENSE
└── README.md
```

## Getting Started

### Prerequisites

- Git
- Foundry
- Node.js and npm
- MetaMask or another injected EVM wallet

### 1. Clone the repository

```bash
git clone --recurse-submodules https://github.com/Pixie-19/mandate.git
cd mandate
```

### 2. Install dependencies

```bash
forge install
```

### 3. Build and test smart contracts

```bash
forge build
forge test
```

### 4. Start a local Anvil node

In a separate terminal:

```bash
anvil --host 127.0.0.1 --port 8545
```

Use only the publicly known development accounts supplied by Anvil on this local network. Never use their private keys on a public network.

### 5. Deploy the protocol

Follow the deployment sequence in [`script/README.md`](script/README.md):

1. Stage 1: deploy Uniswap v4 infrastructure on Anvil.
2. Deploy two test ERC-20 tokens (described in `script/README.md`, before stage 2).
3. Stage 2: deploy and configure MandateManager and MandateHook.
4. Stage 3: initialize a pool and create and register a Mandate position.
5. Stage 4: decrease liquidity or collect fees on that position.
6. Stage 5: demonstrate emergency pause controls.
7. Stage 6: simulate tick-range enforcement (after unpausing).

`script/README.md` also has an optional local swap and fee-collection demonstration (scripts 06 and 07), which uses a test-only swap helper. The scripts document the required environment variables, deployment parameters, and execution commands.

### 6. Configure the frontend

```bash
cd frontend
npm install
```

Create `frontend/.env.local` using the example configuration:

```bash
cp .env.example .env.local
```

Set the deployed contract addresses:

```env
NEXT_PUBLIC_MANDATE_MANAGER_ADDRESS=
NEXT_PUBLIC_MANDATE_HOOK_ADDRESS=
NEXT_PUBLIC_POOL_MANAGER_ADDRESS=
NEXT_PUBLIC_POSITION_MANAGER_ADDRESS=
```

Fill in the addresses from your deployment output.

### 7. Start the frontend

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Connect a wallet configured for the same Anvil network (`31337`).

## Frontend

Mandate includes four main application views:

| Route | Page | Purpose |
|---|---|---|
| `/` | Overview | Pause status, owner and curator, permitted tick range, position-infrastructure status, and a comparison of the configured addresses with what the contracts report |
| `/positions` | Positions | Registered positions with ticks and liquidity, and the approval status of the tokens in their pools |
| `/manage` | Manage | Curator interface for creating positions, decreasing liquidity, and collecting fees |
| `/settings` | Settings | Owner interface for the curator, tick bounds, pause, and token approval and revocation |

The frontend reads protocol state from the deployed contracts and uses wallet transactions for supported management actions. It connects through an injected wallet only and targets the local Anvil network (chain `31337`). It has no event-history or fee-total view. It has been built and type-checked, but it has not been deployed to any public network.

## Testing

The project includes Foundry tests covering the manager's core functionality, role permissions, position management, token approvals, pause behavior, and failure handling, and tests for the Hook's tick-range enforcement.

Run the test suite:

```bash
forge test -vv
```

Result recorded during the last review of this README (run again to confirm): 107 tests passed, 0 failed, 0 skipped, across four suites:

- `MandateManager.t.sol`: 50 tests, including the Permit2 approval failure rollback test.
- `MandateHook.t.sol`: 49 tests.
- `EasyPosm.t.sol` and `Counter.t.sol`: 8 tests from the Foundry v4 template.

The frontend has no automated test suite. It is checked with `npm run lint`, `npx tsc --noEmit`, and `npm run build`.

These are local development test results, not an external security audit.

## Current MVP Scope

The current implementation focuses on:

- Configurable tick-range enforcement.
- Owner and curator role separation.
- Registered concentrated liquidity positions.
- Liquidity decrease and fee collection.
- Token approval and revocation.
- Emergency pause controls.
- A frontend for protocol interaction.

Everything above has been exercised only on a local Anvil chain. There is no public testnet or mainnet deployment, and the contracts have not been externally audited.

### Important Design Notes

- The Hook enforces tick-range restrictions for liquidity additions in pools using that Hook. It is not exclusive to positions registered through MandateManager.
- Mandate-managed positions must use the configured MandateHook.
- Updating permitted tick bounds does not resize, move, or close existing positions.
- Tick bounds are checked for new liquidity additions; removing liquidity is not restricted by those bounds.
- The current implementation does not provide pooled vault or share-token accounting.

## Limitations and Future Direction

The current MVP establishes enforceable liquidity-management boundaries. It does not yet implement a complete performance-accountability or automated strategy-selection system.

Potential future improvements include:

- LP performance analytics incorporating fees, inventory exposure, impermanent loss, gas costs, and capital utilization.
- Strategy performance comparisons.
- Curator performance history and reporting.
- Automated monitoring and alerts.
- More advanced curator and strategy management.

These are future directions, not implemented MVP features.

## Why Uniswap v4?

Uniswap v4 Hooks provide a way to introduce custom logic into pool operations.

Mandate uses this capability to enforce liquidity-range constraints at the protocol level. Rather than relying only on a user interface or off-chain curator policy, the Hook validates liquidity additions on-chain.

This makes Uniswap v4 a natural foundation for building programmable liquidity-management infrastructure.

## License

This repository uses the MIT License. See [`LICENSE`](LICENSE). The license file retains the original copyright notice from the Foundry v4 template that this project started from.

---

**Built with Uniswap v4.**

*Mandate — Curated liquidity with enforceable boundaries.*