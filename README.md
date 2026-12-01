# Mandate

**Performance-accountable liquidity management for Uniswap v4.**

Mandate is an on-chain liquidity management protocol built around Uniswap v4 Hooks. It introduces a curator-controlled approach to concentrated liquidity, where a designated curator can create and manage liquidity positions within predefined tick boundaries.

The goal is to make liquidity management more transparent, constrained, and eventually performance-accountable.

> **Current stage:** Core hook and position-management prototype. Advanced curator competition and performance evaluation are planned, not yet implemented.

## The Problem

Liquidity providers on Uniswap face several challenges:

- Concentrated liquidity positions can become inactive or less effective as market prices move.
- Active liquidity management requires monitoring and frequent adjustments.
- Delegating liquidity management to a curator introduces trust and accountability concerns.
- There is no built-in mechanism in a basic LP workflow for evaluating competing curators against a common benchmark.

Mandate explores how on-chain permissions and measurable performance can improve this process.

## How Mandate Works

Mandate introduces two main components:

1. **MandateHook:** Enforces configured tick boundaries when liquidity is added to the hooked pool.
2. **MandateManager:** Controls curator permissions and manages Uniswap v4 liquidity positions through the PositionManager.

The owner configures the curator, permitted tick range, and position-management infrastructure. The curator can create positions within those boundaries, reduce liquidity, and collect position fees.

Position NFTs are held by MandateManager rather than being transferred to the curator.

## Current Features

- Uniswap v4 Hook integration.
- Before-add-liquidity and before-remove-liquidity callbacks.
- Configurable minimum and maximum tick boundaries.
- Curator-controlled liquidity position creation.
- Position NFT custody by MandateManager.
- Permit2 and Uniswap v4 PositionManager integration.
- Token approval management.
- Curator authorization for position operations.
- Owner-controlled curator and tick-bound updates.
- Emergency pause mechanism.
- Liquidity reduction and fee collection remain possible while paused.
- Validation for invalid tick ranges, unsupported native currency, and invalid positions.

## Architecture

### MandateHook

The hook uses Uniswap v4 liquidity callbacks:

- `beforeAddLiquidity`: Checks whether the requested tick range is permitted.
- `beforeRemoveLiquidity`: Allows liquidity removal, including when the manager is paused.

The hook delegates tick-range validation to MandateManager.

**Important scope:** Tick-range enforcement applies to liquidity additions in the hooked pool. It is not restricted exclusively to positions created through MandateManager.

### MandateManager

The manager handles:

- Owner and curator roles.
- Tick-bound configuration.
- Pause and unpause.
- Permit2 and PositionManager configuration.
- ERC-20 approvals.
- Position creation and NFT custody.
- Liquidity reduction.
- Position fee collection.

### Position Lifecycle

1. The owner configures the Uniswap infrastructure and approves supported tokens.
2. The curator creates a position within the configured tick boundaries.
3. MandateManager receives and holds the position NFT.
4. The curator can reduce the position's liquidity.
5. The curator can collect accrued position fees.
6. The manager retains custody of the position and receives the resulting tokens.

## Technology Stack

- Solidity
- Foundry
- Uniswap v4 Core
- Uniswap v4 Periphery / PositionManager
- Uniswap v4 Hooks
- Permit2
- Hookmate router and deployment utilities
- OpenZeppelin Uniswap Hooks

## Repository Structure

```text
mandate/
├── src/
│   ├── MandateHook.sol
│   └── MandateManager.sol
├── test/
│   ├── MandateHook.t.sol
│   ├── MandateManager.t.sol
│   ├── Counter.t.sol
│   └── utils/
├── script/
├── lib/
├── foundry.toml
└── README.md
```

## Getting Started

### Prerequisites

- Foundry
- Git
- Solidity compiler support through Foundry

### Clone the repository

```bash
git clone https://github.com/Pixie-19/mandate.git
cd mandate
```

### Run the tests

```bash
forge test -vv
```

### Run coverage

```bash
forge coverage --report summary
```

## Testing

The current Foundry test suite contains **47 passing tests** across four test suites.

Coverage includes:

- Hook tick-range enforcement.
- Curator and owner authorization.
- Position creation and NFT custody.
- Liquidity reduction and fee collection.
- Pause behavior.
- Token approvals and infrastructure configuration.
- Invalid tick ranges and unsupported position configurations.

Run the complete suite with:

```bash
forge test
```

## Current Limitations

The current implementation is an early protocol prototype.

- The manager uses individual position NFTs rather than pooled LP shares.
- The current implementation supports ERC-20 pairs, not native ETH positions.
- Tick-range enforcement applies to liquidity additions in the hooked pool, not exclusively to Mandate-owned positions.
- Automated rebalancing is not implemented yet.
- Curator performance tracking and benchmark evaluation are planned.
- Challenger bonds, shadow evaluation, and curator replacement are planned.
- A frontend and testnet deployment have not yet been verified.

## Roadmap

### Phase 1 — Core Protocol

- [x] Implement MandateHook.
- [x] Implement tick-range enforcement.
- [x] Implement owner and curator permissions.
- [x] Integrate PositionManager and Permit2.
- [x] Implement position creation and NFT custody.
- [x] Implement liquidity reduction.
- [x] Implement position fee collection.
- [ ] Implement position rebalancing.
- [ ] Expand security and edge-case testing.

### Phase 2 — Performance Accountability

- [ ] Track curator position performance.
- [ ] Establish a benchmark liquidity strategy.
- [ ] Evaluate challenger strategies in shadow mode.
- [ ] Introduce challenger bonds.
- [ ] Implement curator replacement based on sustained performance.

### Phase 3 — Demonstration

- [ ] Build a frontend.
- [ ] Integrate and demonstrate curator operations.
- [ ] Prepare deployment and demonstration documentation.
- [ ] Record a project demo.

## Vision

Mandate aims to move liquidity management beyond passive LP positions toward transparent, constrained, and performance-accountable liquidity strategies.

Instead of trusting a curator solely on reputation, the long-term vision is to make curator performance measurable and competition enforceable on-chain.

---

**Repository:** https://github.com/Pixie-19/mandate  
**Project:** Mandate 