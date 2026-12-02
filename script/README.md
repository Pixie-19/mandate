# Mandate deployment

Stage 1 deploys Uniswap v4 infrastructure. Stage 2 deploys and configures Mandate. Stage 3 initializes a pool on that hook and creates the first position through MandateManager. Stage 4 decreases liquidity or collects fees on that position. Stage 5 pauses the manager and checks that pause policy. Before stage 6, the owner unpauses the manager. Stage 6 simulates tick-range enforcement and does not send transactions.

The stage 1 and stage 2 broadcaster becomes the MandateManager owner and the PoolManager owner. Use the same account for both of those stages. Stages 3 and 4 are signed by the curator configured in stage 2. Stage 5 and the unpause before stage 6 are signed by the owner. `RPC_URL` is a forge command argument. Stages 1 and 2 read `PRIVATE_KEY`. Stages 3 and 4 read `PRIVATE_KEY_CURATOR`. Stage 5 reads `PRIVATE_KEY_OWNER`. Stage 6 reads `MANDATE_MANAGER_ADDRESS` and does not broadcast.

The Mandate demo is `script/00_DeployV4.s.sol` through `script/05_DemoTickEnforcement.s.sol`. The files in `script/legacy/` are the original Counter template. They are a different workflow. Do not run them as part of this demo.

`script/06_DeployLocalPoolSwapTest.s.sol` and `script/07_ExecuteLocalSwap.s.sol` are an optional, local-only extension. They run one swap against the stage 3 pool so the position earns a fee that the curator then collects. They are documented in [Local swap and fee-collection demonstration](#local-swap-and-fee-collection-demonstration-optional) and are not numbered as stages. Script file numbers are one lower than stage numbers (`00` is stage 1, `05` is stage 6), so calling these files stages 6 and 7 would clash with the stage numbering above.

## Environment

| Variable | Used by | Meaning |
|---|---|---|
| `RPC_URL` | forge command | Chain RPC. Anvil is `http://127.0.0.1:8545`. |
| `PRIVATE_KEY` | stages 1 and 2 | Owner broadcaster. Pass the same key to `--private-key`. This account owns PoolManager and MandateManager. |
| `PRIVATE_KEY_CURATOR` | stages 3 and 4 | Private key of `MandateManager.curator()`. Pass the same key to `--private-key` on those broadcasts. |
| `PRIVATE_KEY_OWNER` | stage 5 and the unpause before stage 6 | Same account as `PRIVATE_KEY`. Pass it to `--private-key` for the stage 5 broadcast and the unpause transaction. |
| `MANDATE_MANAGER_ADDRESS` | stages 3, 4, 5, and 6 | MandateManager logged by stage 2. Stage 6 uses this variable and no private key. |
| `CURATOR` | stage 2 | Non-zero curator. This address creates and manages positions. |
| `MIN_TICK` | stage 2 | Lower tick bound. Must be less than `MAX_TICK` and fit in `int24`. |
| `MAX_TICK` | stage 2 | Upper tick bound. |
| `PERMIT2_ADDRESS` | stage 2 | Permit2 logged by stage 1. |
| `POSITION_MANAGER_ADDRESS` | stage 2 | PositionManager logged by stage 1. Its `poolManager()` is the PoolManager passed to the hook. |
| `TOKEN0_ADDRESS` | stage 2 | ERC-20 with deployed code. |
| `TOKEN1_ADDRESS` | stage 2 | A different ERC-20 with deployed code. |
| `PERMIT_EXPIRATION` | stage 2 | Unix timestamp after the current block and below `type(uint48).max`. |

## Anvil

```powershell
anvil
```

> **WARNING: the private keys below are public.**
>
> Anvil's default accounts and private keys are the same on every machine. Anvil prints them every time it starts. They are publicly known, so anyone can sign as these accounts. They are development keys for a disposable local Anvil chain, and nothing else.
>
> - Use them **only** with a local Anvil chain that you start yourself and can throw away.
> - **Never** use these keys, or any funds or assets associated with these addresses, on a public testnet or on mainnet. Any asset sent to these addresses on a public network can be taken by anyone.
> - Do not reuse them for any real wallet, deployment, or test of a public network. Use your own freshly generated keys there, and keep them out of this repository, shell history, and screenshots.
>
> The examples in this document use them only because the local chain has no real value.

Anvil's default account 0 is `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`. Its private key is `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`. Account 1 is `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`. Its private key is `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d`. The stage 2 example uses account 1 as the curator, and stage 3 signs with that key. Anvil includes the CREATE2 factory at `0x4e59b44847b379578588920cA78FbF26c0B4956C`. The scripts revert if that factory has no code.

## Permit2

PositionManager stores the Permit2 address given to its constructor. It does not require the canonical Permit2 address `0x000000000022D473030F116dDEE9F6B43aC78BA3`.

Stage 1 deploys the hookmate Permit2 bytecode through the CREATE2 factory. That transaction persists on Anvil. Copy the logged `Permit2` address into `PERMIT2_ADDRESS`. Do not substitute the canonical address unless that address already contains Permit2 code.

Rerunning stage 1 reuses Permit2, PoolManager, and PositionManager when their CREATE2 addresses already have code. A different broadcaster changes the PoolManager address because the broadcaster is its owner.

## Stage 1

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"

forge script script/00_DeployV4.s.sol:DeployV4Script --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast
```

Record `Permit2` and `PositionManager`.

## Tokens required before stage 2

Stage 2 approves two existing ERC-20 contracts. It does not deploy them. On a fresh Anvil, deploy two test tokens and record their addresses. For example:

```powershell
forge create lib/uniswap-hooks/lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol:MockERC20 --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast --constructor-args "Token0" "TK0" 18
forge create lib/uniswap-hooks/lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol:MockERC20 --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast --constructor-args "Token1" "TK1" 18
```

## Stage 2

```powershell
$env:PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
$env:CURATOR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
$env:MIN_TICK = "-600"
$env:MAX_TICK = "600"
$env:PERMIT2_ADDRESS = "<Permit2 from stage 1>"
$env:POSITION_MANAGER_ADDRESS = "<PositionManager from stage 1>"
$env:TOKEN0_ADDRESS = "<token from forge create>"
$env:TOKEN1_ADDRESS = "<token from forge create>"
$env:PERMIT_EXPIRATION = "1893456000"

forge script script/01_DeployMandate.s.sol:DeployMandateScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast
```

`-600` and `600` match the test fixture. Any `int24` range with `MIN_TICK < MAX_TICK` is accepted by the constructor. `1893456000` is 1 January 2030, which is finite and in the future relative to a normal Anvil clock. The logged `MandateManager` and `MandateHook` addresses are the ones stage 3 will use.

Each stage 2 run deploys a new manager and a new hook. The hook is mined with only `BEFORE_ADD_LIQUIDITY_FLAG` and `BEFORE_REMOVE_LIQUIDITY_FLAG`, and its constructor arguments are the PoolManager and the new manager.

## Legacy Counter template

`script/legacy/` is not the Mandate deployment. Those scripts belonged to the original Counter example and were moved out of the numbered Mandate path:

| File | What it still does |
|---|---|
| `script/legacy/00_DeployHook.s.sol` | Deploys `src/Counter.sol`. |
| `script/legacy/01_CreatePoolAndAddLiquidity.s.sol` | Mints through PositionManager against the template hook address, which is unset. |
| `script/legacy/02_AddLiquidity.s.sol` | Mints more liquidity the same way. |
| `script/legacy/03_Swap.s.sol` | Swaps against that unset hook. |
| `script/legacy/00_DeployLocalV4.s.sol` | Deploys v4 artifacts through the template helper. Stage 2 does not read those addresses. |

Mandate stage 1 is `script/00_DeployV4.s.sol:DeployV4Script`. The legacy local v4 script is not a substitute. Its Permit2 comment describes the template assumption. Stage 1 deploys Permit2 and logs the address stage 2 must use.

## Stage 3

Stage 3 reads the contracts deployed by stages 1 and 2. It sorts the two token addresses itself, so `TOKEN0_ADDRESS` and `TOKEN1_ADDRESS` can be supplied in either order. The lower address becomes `currency0`.

The pool fee is fixed in the script at `3000` (0.30%), the same static fee the Mandate tests use. MandateHook has no dynamic-fee flag, so the fee has to be static. Uniswap v4 does not derive tick spacing from that fee.

`INITIAL_SQRT_PRICE_X96` is the Q64.96 square root of the token1/token0 price. `79228162514264337593543950336` is `2^96`, which is a price of 1.

`TICK_SPACING` must be from 1 through 32767. Both position ticks must be multiples of it, and the range must sit inside the `MIN_TICK` and `MAX_TICK` stored on MandateManager. The example below uses `60`, which divides the stage 2 example bounds of `-600` and `600`.

### Environment

| Variable | Meaning |
|---|---|
| `RPC_URL` | Chain RPC, passed to forge. Anvil is `http://127.0.0.1:8545`. |
| `PRIVATE_KEY_CURATOR` | Private key of `MandateManager.curator()`. This account signs every stage 3 transaction. |
| `MANDATE_MANAGER_ADDRESS` | MandateManager logged by stage 2. |
| `MANDATE_HOOK_ADDRESS` | MandateHook logged by stage 2. |
| `POOL_MANAGER_ADDRESS` | PoolManager logged by stage 1. The hook and PositionManager must both point at it. |
| `TOKEN0_ADDRESS` | ERC-20 approved in stage 2. |
| `TOKEN1_ADDRESS` | The other ERC-20 approved in stage 2. |
| `INITIAL_SQRT_PRICE_X96` | Starting sqrt price, as a Q64.96 integer inside Uniswap's price bounds. |
| `TICK_SPACING` | Positive tick spacing for the new pool. |
| `POSITION_TICK_LOWER` | Lower tick of the position. Multiple of `TICK_SPACING`, and at least the manager's minimum. |
| `POSITION_TICK_UPPER` | Upper tick of the position. Multiple of `TICK_SPACING`, and at most the manager's maximum. |
| `LIQUIDITY` | Liquidity to mint. Must fit in `int128`. |
| `AMOUNT0_MAX` | Maximum token0 the position may spend. Must be greater than the estimated deposit. |
| `AMOUNT1_MAX` | Maximum token1 the position may spend. Must be greater than the estimated deposit. |
| `DEADLINE` | Unix timestamp after the current block. PositionManager rejects the call after this time. |

### Balances and the curator

`createPosition` spends MandateManager's own token balances. PositionManager pulls them through Permit2. Stage 2 already approved each token to the stage 1 Permit2 and gave PositionManager a finite Permit2 allowance. Stage 3 checks those allowances and does not approve tokens again. An allowance at `type(uint48).max` is rejected.

The solmate `MockERC20` from the stage 2 example exposes `mint(address,uint256)` with no access control. For each token, the script checks whether the manager holds at least `AMOUNT0_MAX` or `AMOUNT1_MAX`. If it holds less, the script first tries to mint the shortfall to the manager, then reads the manager's balance again. If the balance is still too low, it calculates the remaining shortfall and transfers only that remainder from the curator. If the token has no `mint` function, or the mint reverts, nothing is minted, so the curator must hold the full original shortfall.

For the example liquidity of `100e18` on ticks `-600` to `600` at price 1, a cap of 10 ether (`10000000000000000000`) on each token is enough. The script prints the estimated deposit and reverts when a cap is too small. The curator account also needs gas. Anvil account 1 is funded.

Sign with the curator. `PRIVATE_KEY_CURATOR` has to be the key for the curator address passed to stage 2. Pass that same key to `--private-key`.

### Command

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY_CURATOR = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"
$env:MANDATE_HOOK_ADDRESS = "<MandateHook from stage 2>"
$env:POOL_MANAGER_ADDRESS = "<PoolManager from stage 1>"
$env:TOKEN0_ADDRESS = "<token from forge create>"
$env:TOKEN1_ADDRESS = "<token from forge create>"
$env:INITIAL_SQRT_PRICE_X96 = "79228162514264337593543950336"
$env:TICK_SPACING = "60"
$env:POSITION_TICK_LOWER = "-600"
$env:POSITION_TICK_UPPER = "600"
$env:LIQUIDITY = "100000000000000000000"
$env:AMOUNT0_MAX = "10000000000000000000"
$env:AMOUNT1_MAX = "10000000000000000000"
$env:DEADLINE = "1893456000"

forge script script/02_CreateMandatePosition.s.sol:CreateMandatePositionScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_CURATOR --broadcast --slow
```

`1893456000` is 1 January 2030. It matches the stage 2 example permit expiration and is after a normal Anvil clock. The script sends three kinds of transactions, in this order: token funding, `PoolManager.initialize` when the pool is still empty, then `MandateManager.createPosition`. `--slow` waits for each receipt before sending the next transaction. On Anvil, submitting those transactions together can leave the position transaction queued.

Running the script again reuses an initialized pool when its sqrt price matches. When MandateManager already holds a position for this pool and tick range, the script verifies that position and does not create another one. To find it, the script scans at most 1,024 registered positions. If it finds a matching position within that limit, it verifies and reuses it. Positions beyond the 1,024th registry entry are not checked, so a matching position past that limit would not be found.

### Verify the position

The script reverts unless `ownerOf(tokenId)` is MandateManager, `isMandatePosition(tokenId)` is true, and the position's pool hook is MandateHook. The log includes the token id, both sorted currencies, the ticks, the liquidity, and the deadline.

To check the same facts from the shell, use the token id printed by the script:

```powershell
cast call $env:MANDATE_MANAGER_ADDRESS "isMandatePosition(uint256)(bool)" <tokenId> --rpc-url $env:RPC_URL
cast call <PositionManager logged by the script> "ownerOf(uint256)(address)" <tokenId> --rpc-url $env:RPC_URL
```

`isMandatePosition` returns `true`. `ownerOf` returns `MANDATE_MANAGER_ADDRESS`.

## Stage 4

Stage 4 manages the position created in stage 3. It calls `MandateManager.decreasePosition` or `MandateManager.collectPositionFees`. It reads the position from the chain, so it needs the token id logged by stage 3. On the local Anvil run that token id is `1`.

`ACTION` is the word `decrease` or the word `collect`. `LIQUIDITY_TO_REMOVE` is read only for `decrease`. Both actions use zero minimums in this local script. `DEADLINE` must be after the current block. `1893456000` is 1 January 2030, the same timestamp used in the earlier stages.

The curator signs the transaction. Pass `PRIVATE_KEY_CURATOR` to `--private-key` as well.

### Environment

| Variable | Meaning |
|---|---|
| `RPC_URL` | Chain RPC, passed to forge. Anvil is `http://127.0.0.1:8545`. |
| `PRIVATE_KEY_CURATOR` | Private key of `MandateManager.curator()`. |
| `MANDATE_MANAGER_ADDRESS` | MandateManager logged by stage 2. |
| `POSITION_TOKEN_ID` | Mandate position NFT. The local stage 3 run created token id `1`. |
| `ACTION` | `decrease` or `collect`. |
| `LIQUIDITY_TO_REMOVE` | Liquidity to remove. Required for `decrease`. Must be nonzero and no greater than the position's current liquidity. |
| `DEADLINE` | Unix timestamp after the current block. |

### Decrease

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY_CURATOR = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"
$env:POSITION_TOKEN_ID = "1"
$env:ACTION = "decrease"
$env:LIQUIDITY_TO_REMOVE = "1000000000000000000"
$env:DEADLINE = "1893456000"

forge script script/03_ManageMandatePosition.s.sol:ManageMandatePositionScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_CURATOR --broadcast
```

`1000000000000000000` is 1 ether of liquidity. The local stage 3 position was minted with 100 ether of liquidity, so this sample fits. The script logs the liquidity before the call and reverts unless the position liquidity falls by exactly `LIQUIDITY_TO_REMOVE`. Withdrawn tokens are paid to MandateManager.

### Collect

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY_CURATOR = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"
$env:POSITION_TOKEN_ID = "1"
$env:ACTION = "collect"
$env:DEADLINE = "1893456000"

forge script script/03_ManageMandatePosition.s.sol:ManageMandatePositionScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_CURATOR --broadcast
```

`collect` does not read `LIQUIDITY_TO_REMOVE`. The script logs each token balance before and after the transaction. It reports received tokens only when a balance increases. A fresh local pool has no swap fees, so both balances can stay the same after a successful call. Position liquidity stays the same.

The decrease and collect commands above pass `0` for `amount0Min` and `amount1Min`. Those zeros are demo settings. They disable the principal floor so the local call does not depend on a price quote. They are not recommended production slippage settings. `decreasePosition` and `collectPositionFees` accept the minimums the caller supplies. A production curator should set minimums that match the withdrawal they are willing to accept.

## Stage 5

Stage 5 pauses MandateManager and checks the pause policy. The owner signs `setPaused(true)`. If the manager is already paused, that transaction is skipped. The script then leaves the manager paused. It does not unpause, and it does not change the curator, tick bounds, approvals, infrastructure, or position liquidity.

Warning: after this script, `createPosition`, `updateTickBounds`, and `approveToken` stay blocked until the owner sends `setPaused(false)`.

`createPosition`, `approveToken`, `decreasePosition`, `collectPositionFees`, and `revokeTokenApproval` begin with `nonReentrant`, which writes storage before the function body. A static call fails on that write and has no `ContractPaused` selector, so it cannot prove the pause policy. The script calls those functions outside the broadcast and requires a specific revert. The reverted call keeps none of its storage changes. `updateTickBounds` and `updateCurator` are static calls because the checked error happens before they write storage.

The checks are:

| Operation | Expected revert | What the probe avoids |
|---|---|---|
| `createPosition` | `ContractPaused` | The curator passes `onlyCurator`'s sender check. The same modifier then reverts because the manager is paused. This is not a curator authorization failure. |
| `updateTickBounds` | `ContractPaused` | Static call. The current bounds are read back afterward. |
| `approveToken` | `ContractPaused` | The pause check is before any allowance write. |
| `decreasePosition` | `DeadlineExpired` | The deadline is the current timestamp, so PositionManager is not called. |
| `collectPositionFees` | `DeadlineExpired` | Same deadline gate. Fees are not collected. |
| `revokeTokenApproval` | `InvalidAddress` | `address(0)` reverts before an allowance is cleared. |
| `updateCurator` | `InvalidAddress` | Static call with `address(0)`. The curator is not assigned. |

`DeadlineExpired` and `InvalidAddress` are the evidence that pause did not reject those calls. The script does not treat a selector-less failure as proof.

### Command

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY_OWNER = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"

forge script script/04_DemoEmergencyPause.s.sol:DemoEmergencyPauseScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_OWNER --broadcast
```

`PRIVATE_KEY_OWNER` is the stage 1 and stage 2 broadcaster. Set `MANDATE_MANAGER_ADDRESS` to the MandateManager logged by stage 2. Do not reuse an address from another deployment. Pass the same owner key to `--private-key`. The log ends with a summary line for each check.

## Unpause before Stage 6

Stage 5 leaves the manager paused. Stage 6 requires it to be unpaused. While it is paused, `createPosition` reverts with `ContractPaused` before the tick check, and `isTickRangeAllowed` is false for every range, so a hook revert would not prove the tick bounds.

The owner sends `setPaused(false)`. This is a real transaction. It is separate from stage 6.

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY_OWNER = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"

cast send $env:MANDATE_MANAGER_ADDRESS "setPaused(bool)" false --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_OWNER
```

Confirm the result before continuing:

```powershell
cast call $env:MANDATE_MANAGER_ADDRESS "paused()(bool)" --rpc-url $env:RPC_URL
```

The call returns `false`. Curator, tick bounds, approvals, and position liquidity stay as they were.

## Stage 6

Stage 6 reads the existing position and simulates two rejected mints. It does not create another position, and it does not change the existing position NFT (position token id `1`) or the manager configuration. The simulations are discarded, and the script's final check reads position token id `1`, `nextTokenId`, the pause state, and the tick bounds again. It does not read token balances.

Warning: do not add `--broadcast`. This script has no broadcast section. Adding `--broadcast` is not part of the demonstration. The PositionManager probe is a reverting simulation; a successful mint would be reported as a failure. Do not pass `--private-key`. No account signs this script.

Run the unpause section above first. `DemoTickEnforcementScript._requireLivePosition` fails when `paused()` is true.

`MANDATE_MANAGER_ADDRESS` must be the manager logged by stage 2. The script does not accept a different manager just because that variable is set. `DemoTickEnforcementScript` still compares the live pool with constants from one deployment. This stage is deployment-specific until those constants are removed from the script.

The script currently requires all of the following:

| Check | Value hardcoded in `script/05_DemoTickEnforcement.s.sol` |
|---|---|
| Position token id | `1` |
| Next token id | `2`, and token 2 must not exist |
| Liquidity | `99000000000000000000` |
| Position ticks and manager bounds | `-600` to `600` |
| Pool fee | `3000` |
| Tick spacing | `60` |
| Token / currency0 | `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9` |
| Token / currency1 | `0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9` |
| MandateHook | `0x4EFe8a7F71a77065256771CDe9CaBae4434B0a00` |

Those token and hook addresses are not general Anvil results. They are the constants in the script. A different deployer nonce, a repeated stage 2 deployment, or a different token order produces different addresses, and check A fails.

The sample commands in stages 3 and 4 do line up with the position shape: stage 3 mints token id `1` with liquidity `100000000000000000000` on ticks `-600` to `600`, fee `3000`, and spacing `60`. One stage 4 decrease of `1000000000000000000` leaves `99000000000000000000`. Skipping that decrease, running it twice, or choosing other ticks leaves a position the script will reject. The hook and token addresses still have to equal the constants above.

Check A reads token 1. It must be owned by MandateManager, registered, and hold that liquidity on those ticks. That position is the on-chain in-range evidence. The script does not mint it again.

Check B simulates `createPosition` with ticks `-660` and `300`. The expected revert is `MandateManager.InvalidTickRange`. That rejection happens in the manager before `PositionManager`, so it does not demonstrate the hook.

Check C simulates the direct `PositionManager` mint from `test/MandateHook.t.sol`, using ticks `-1200` and `600` and the same `MINT_POSITION`, `SETTLE_PAIR`, `SWEEP`, `SWEEP` encoding. Foundry does not allow `address(this)` in a script, so the curator is the simulated caller and NFT recipient. The hook reverts before settlement, so that account needs no token balance. The expected revert is `MandateHook.InvalidTickRange` wrapped inside `beforeAddLiquidity`. The simulation is discarded.

Check D reads token 1 again. `nextTokenId` must still be 2, token 2 must not exist, and the manager must still be unpaused.

`MandateManager.InvalidTickRange` and `MandateHook.InvalidTickRange` share a selector. The script distinguishes them by the call target and, for the hook, by the `WrappedError` around `beforeAddLiquidity`.

### Command

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"

forge script script/05_DemoTickEnforcement.s.sol:DemoTickEnforcementScript --rpc-url $env:RPC_URL
```

Do not add `--broadcast` or `--private-key`. The command only reads the chain. It passes only when the live position matches the constants in the table above.

## Local swap and fee-collection demonstration (optional)

This section shows how a Mandate position earns a swap fee and how the curator collects it. It uses two scripts that come after stage 6 in the `script/` folder:

| File | What it does |
|---|---|
| `script/06_DeployLocalPoolSwapTest.s.sol` | Deploys `PoolSwapTest`, a small swap helper from Uniswap's v4-core test folder. |
| `script/07_ExecuteLocalSwap.s.sol` | Sends one swap through that helper against the stage 3 pool. |

The fee is then collected with the existing stage 4 script (`03_ManageMandatePosition.s.sol`, `ACTION=collect`), which calls `MandateManager.collectPositionFees`.

### What this is, and what it is not

- **It is a local Anvil demonstration.** Every address in it comes from your own Anvil run. Nothing here has been deployed to a public testnet or to mainnet.
- **`PoolSwapTest` is a local, test-only helper. It is not a production router.** It lives in `v4-core/src/test/`. It has no deadline and no minimum-output parameter of its own. The only price protection is the `sqrtPriceLimitX96` in the swap parameters, and script 07 sets that limit to the lowest allowed price, which means there is no practical slippage protection. No production swap router is deployed or used by this repository.
- **It does not test the hook.** `MandateHook` only has `beforeAddLiquidity` and `beforeRemoveLiquidity` enabled. `beforeSwap` and `afterSwap` are `false`, so the hook is never called during a swap. The swap exists to generate a fee for the position, not to exercise hook logic.
- **It does not promise a return.** See [Fee evidence from one local run](#fee-evidence-from-one-local-run).

### Prerequisites

Stages 1 to 3 have been completed on the same Anvil, so that:

- PoolManager (stage 1), MandateHook and MandateManager (stage 2), and the two test tokens exist.
- The stage 3 pool is initialized and MandateManager holds a position on it (token id `1` in the local run).
- The curator is the account that signed stage 3.

The manager does not need to be unpaused for this demonstration. The hook does not run on swaps, and the contract states that pause does not block fee collection. Pausing and unpausing are separate steps (stage 5 and the unpause before stage 6).

### The PoolKey

Script 07 builds the pool key itself. It does not read it from anywhere, so it only reaches the stage 3 pool if these values match what stage 3 used:

| PoolKey field | Value in script 07 | Where it comes from |
|---|---|---|
| `currency0` | `TOKEN0_ADDRESS` (TK0 in the examples) | Environment |
| `currency1` | `TOKEN1_ADDRESS` (TK1 in the examples) | Environment |
| `fee` | `3000` (0.30%) | Fixed in the script. Same as stage 3. |
| `tickSpacing` | `60` | Fixed in the script. Same as the stage 3 example. |
| `hooks` | `MANDATE_HOOK_ADDRESS` | Environment. The MandateHook logged by stage 2. |

Script 07 requires `TOKEN0_ADDRESS < TOKEN1_ADDRESS` and reverts with `Tokens are not sorted` otherwise. Stage 3 sorts the tokens for you, but this script does not. Set `TOKEN0_ADDRESS` to the token with the lower address. In the examples that token is called TK0.

If the tick spacing you used in stage 3 was not `60`, this script would build a key for a pool that does not exist. Change nothing in the script. Use the stage 3 value of `60`.

### The swap

- The script calls `PoolSwapTest.swap` with `zeroForOne: true` and `amountSpecified` of `-10000000000000000`.
- A negative `amountSpecified` means exact input. The script sells exactly `10000000000000000` units of TK0 (0.01 TK0 with 18 decimals) for as much TK1 as the pool gives.
- The amount is written in the script and cannot be changed through an environment variable.
- The "0.01 TK0" label assumes TK0 has 18 decimals. The script always uses the same raw amount and does not read the token's decimals. With tokens of different decimals, the displayed amount can be misleading.
- The pool fee is `3000`, which is 0.30%. The fee is charged on the input side, so for this swap it accrues in TK0.
- The swap runs inside the position's range. The stage 3 position covers ticks `-600` to `600` and the pool starts at price 1, so 0.01 TK0 stays in range.

### Environment

The two new scripts read these variables. `PRIVATE_KEY` is read again, but here it is the key of the account that signs the transaction, which is not necessarily the stage 1 and stage 2 owner.

| Variable | Used by | Meaning |
|---|---|---|
| `RPC_URL` | forge and cast commands | Chain RPC. Anvil is `http://127.0.0.1:8545`. |
| `PRIVATE_KEY` | scripts 06 and 07 | Account that signs the script. In script 06 it is the deployer of `PoolSwapTest`. In script 07 it is the trader whose TK0 is sold. |
| `POOL_MANAGER_ADDRESS` | scripts 06 and 07 | PoolManager logged by stage 1. Script 06 checks it has code. Script 07 reads it only to print it, but the variable must still be set. |
| `TOKEN0_ADDRESS` | script 07 | The lower-address token (TK0). |
| `TOKEN1_ADDRESS` | script 07 | The higher-address token (TK1). |
| `MANDATE_HOOK_ADDRESS` | script 07 | MandateHook logged by stage 2. |
| `SWAP_HELPER_ADDRESS` | script 07 | The `PoolSwapTest` address logged by script 06. Script 07 requires it to have code. |
| `MANDATE_MANAGER_ADDRESS` | cast commands, stage 4 | MandateManager logged by stage 2. |
| `TRADER_ADDRESS` | cast commands only | Address of the trader account. The scripts do not read this. It is a convenience for the commands below. |

Do not copy addresses from this document. Use the ones your own stages 1 to 3 printed.

### Step 1: deploy PoolSwapTest (script 06)

Any funded Anvil account can deploy it. The script only needs a key to sign with and the PoolManager address.

```powershell
$env:RPC_URL = "http://127.0.0.1:8545"
$env:PRIVATE_KEY = "<private key of the account that will deploy PoolSwapTest>"
$env:POOL_MANAGER_ADDRESS = "<PoolManager from stage 1>"

forge script script/06_DeployLocalPoolSwapTest.s.sol:DeployLocalPoolSwapTest --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast
```

The contract in the file is named `DeployLocalPoolSwapTest`, so that is the name after the colon. The script logs `PoolManager` and `PoolSwapTest`. Record the `PoolSwapTest` address:

```powershell
$env:SWAP_HELPER_ADDRESS = "<PoolSwapTest from script 06>"
```

Confirm that it has code:

```powershell
cast code $env:SWAP_HELPER_ADDRESS --rpc-url $env:RPC_URL
```

The result is a long hex string. `0x` alone means nothing is deployed at that address.

### Step 2: give the trader TK0 and a small approval

Script 07 does not mint tokens and does not approve anything. `PoolSwapTest` pays for the swap by calling `transferFrom` on TK0 with the trader as the payer, so the trader must hold at least `10000000000000000` TK0 and must have approved `PoolSwapTest` to spend it. This is an ordinary ERC-20 approval to the helper. It is not the Permit2 approval used by MandateManager.

Use the key of the trader account. The trader can be any funded Anvil account. If the trader is not the account that deployed `PoolSwapTest`, set `PRIVATE_KEY` to the trader's key before step 3, because script 07 signs with `PRIVATE_KEY`.

```powershell
$env:PRIVATE_KEY = "<private key of the trader>"
$env:TRADER_ADDRESS = cast wallet address --private-key $env:PRIVATE_KEY
$env:TOKEN0_ADDRESS = "<lower-address token (TK0)>"
$env:TOKEN1_ADDRESS = "<higher-address token (TK1)>"
$env:MANDATE_HOOK_ADDRESS = "<MandateHook from stage 2>"
$env:MANDATE_MANAGER_ADDRESS = "<MandateManager from stage 2>"

cast balance $env:TRADER_ADDRESS --rpc-url $env:RPC_URL
cast call $env:TOKEN0_ADDRESS "balanceOf(address)(uint256)" $env:TRADER_ADDRESS --rpc-url $env:RPC_URL
```

If the trader holds less than `10000000000000000` TK0 and the tokens are the solmate `MockERC20` from the stage 2 example, you can mint some. That token's `mint(address,uint256)` has no access control, as described in stage 3. Do not assume this works for any other token.

```powershell
cast send $env:TOKEN0_ADDRESS "mint(address,uint256)" $env:TRADER_ADDRESS 10000000000000000 --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY
```

Approve `PoolSwapTest` for exactly the swap amount and no more:

```powershell
cast send $env:TOKEN0_ADDRESS "approve(address,uint256)" $env:SWAP_HELPER_ADDRESS 10000000000000000 --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY
cast call $env:TOKEN0_ADDRESS "allowance(address,address)(uint256)" $env:TRADER_ADDRESS $env:SWAP_HELPER_ADDRESS --rpc-url $env:RPC_URL
```

The allowance call returns `10000000000000000`. Do not approve an unlimited amount for a helper that exists only for local testing.

### Step 3: record balances, then swap (script 07)

Record the balances first. You will compare them with the balances after the swap and after the fee collection.

```powershell
# Trader
cast call $env:TOKEN0_ADDRESS "balanceOf(address)(uint256)" $env:TRADER_ADDRESS --rpc-url $env:RPC_URL
cast call $env:TOKEN1_ADDRESS "balanceOf(address)(uint256)" $env:TRADER_ADDRESS --rpc-url $env:RPC_URL

# MandateManager (the position owner)
cast call $env:TOKEN0_ADDRESS "balanceOf(address)(uint256)" $env:MANDATE_MANAGER_ADDRESS --rpc-url $env:RPC_URL
cast call $env:TOKEN1_ADDRESS "balanceOf(address)(uint256)" $env:MANDATE_MANAGER_ADDRESS --rpc-url $env:RPC_URL
```

Then run the swap. `PRIVATE_KEY` must still be the trader's key.

```powershell
$env:POOL_MANAGER_ADDRESS = "<PoolManager from stage 1>"
$env:SWAP_HELPER_ADDRESS = "<PoolSwapTest from script 06>"

forge script script/07_ExecuteLocalSwap.s.sol:ExecuteLocalSwapScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY --broadcast
```

The contract in the file is `ExecuteLocalSwapScript`. The script sends one transaction. The lines it prints at the end (`Swap executed`, `Token0 sold: 0.01 TK0`, `Direction: TK0 -> TK1`) are fixed text. They do not read any balance. If the swap reverts, the whole script fails and prints nothing, but a printed message is not proof of the amounts. Use the balance checks below.

### Step 4: verify the swap

Read the trader balances again with the same two calls as in step 3.

| Balance | Expected change from the swap |
|---|---|
| Trader TK0 | Down by exactly `10000000000000000`. |
| Trader TK1 | Up by a positive amount, a little less than 0.01 TK1 at a price near 1 after the fee. |
| MandateManager TK0 and TK1 | Unchanged. The fee is not paid out by the swap. |

The fee stays inside the pool as accrued fees on the position. MandateManager has no function that reads the amount owed, so you cannot see the pending fee from the manager. It becomes visible only after the curator collects it.

### Step 5: the curator collects the fee

The curator collects the fee with `MandateManager.collectPositionFees(tokenId, amount0Min, amount1Min, deadline)`. It is the stage 4 collect command. Only the account that is `MandateManager.curator()` can call it. A call from any other account reverts with `NotCurator`.

What the function does:

- It decreases the position by zero liquidity and then runs `TAKE_PAIR` to send the credited fees to MandateManager. This is how v4 pays out fees, and it does not remove any of the position's liquidity.
- The fee tokens arrive in MandateManager's own balance. They are not sent to the curator.
- Pause does not block it. The hook's `beforeRemoveLiquidity` always allows removal.
- The script passes `0` for both minimums. As described in stage 4, those are principal minimums on a zero-liquidity decrease, not fee minimums, and the zeros are a demo setting.
- It emits `PositionFeesCollected(tokenId, curator)`. The event has no amounts, so the balance change is the evidence.

Record the manager balances immediately before collecting. If you have run other steps in between, read them again:

```powershell
cast call $env:TOKEN0_ADDRESS "balanceOf(address)(uint256)" $env:MANDATE_MANAGER_ADDRESS --rpc-url $env:RPC_URL
cast call $env:TOKEN1_ADDRESS "balanceOf(address)(uint256)" $env:MANDATE_MANAGER_ADDRESS --rpc-url $env:RPC_URL
```

Then run the stage 4 collect command. The stage 4 script reads the curator's key from `PRIVATE_KEY_CURATOR`. It does not read `PRIVATE_KEY`, so the trader's or deployer's key left in `PRIVATE_KEY` from the earlier steps is not used. The script derives the address from that key and reverts with `PRIVATE_KEY_CURATOR is not the configured curator` unless it equals `MandateManager.curator()`. In this walkthrough that is the account that signed stage 3. The same variable is passed to `--private-key`.

`RPC_URL` and `MANDATE_MANAGER_ADDRESS` must still be set from the earlier steps. The script also requires `POSITION_TOKEN_ID`, `DEADLINE`, and `ACTION`. It reads `LIQUIDITY_TO_REMOVE` only for `decrease`.

```powershell
$env:PRIVATE_KEY_CURATOR = "<private key of MandateManager.curator()>"
$env:POSITION_TOKEN_ID = "1"
$env:ACTION = "collect"
$env:DEADLINE = "1893456000"

forge script script/03_ManageMandatePosition.s.sol:ManageMandatePositionScript --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY_CURATOR --broadcast
```

`POSITION_TOKEN_ID` is `1` because the local stage 3 run created token id `1`. `DEADLINE` is the same 1 January 2030 timestamp used earlier, and must be after the current Anvil block. The script logs each token balance before and after, and reports received tokens only when a balance rose.

Now read the manager balances a third time with the same two calls and compare:

| Manager balance | Expected after collecting the swap fee |
|---|---|
| TK0 | Up by the fee. The swap sold TK0, so the fee accrued in TK0. |
| TK1 | Unchanged. |

As a rough guide, the pool fee applied to the swapped amount is 0.30% of `10000000000000000`, which is `30000000000000` base units, or 0.00003 TK0. This is an approximation, not a guarantee. The amount actually collected can differ slightly because of pool accounting and rounding, and it depends on how liquidity is distributed. If anyone else had liquidity in the swapped range, the fee would be shared with them. Collecting does not change the position's liquidity.

Collecting a second time was not separately tested, so this document makes no claim about what a second collection would do.

### Step 6: revoke the trader's approval to PoolSwapTest

When the swap is done, remove the trader's approval so the helper can no longer move the trader's TK0. Setting an ERC-20 allowance to `0` revokes it:

```powershell
$env:PRIVATE_KEY = "<private key of the trader>"

cast send $env:TOKEN0_ADDRESS "approve(address,uint256)" $env:SWAP_HELPER_ADDRESS 0 --rpc-url $env:RPC_URL --private-key $env:PRIVATE_KEY
cast call $env:TOKEN0_ADDRESS "allowance(address,address)(uint256)" $env:TRADER_ADDRESS $env:SWAP_HELPER_ADDRESS --rpc-url $env:RPC_URL
```

The allowance call returns `0`. If you approved exactly `10000000000000000` in step 2 and the swap spent it, the allowance is already `0`, because `transferFrom` reduces it. Check it anyway. This is the trader's own ERC-20 allowance. It is separate from `MandateManager.revokeTokenApproval`, which removes the manager's Permit2 approvals and does not touch the trader.

Revoking does not remove the `PoolSwapTest` contract. It stays on the local chain.

### Fee evidence from one local run

**One local-run observation.** In the single local Anvil run behind this demonstration, MandateManager's TK0 balance increased by `29999999999999` base units after `collectPositionFees`. That is approximately 0.000029999999999999 TK0. This number was observed once. This document does not reproduce it, and it is not a guaranteed fee, a yield, an APY, or a promised return.

It is evidence that the mechanism worked on a local chain: a swap through the pool accrued a fee on the Mandate position, and `collectPositionFees` moved it to MandateManager. The observed amount is 1 base unit below the 0.30% figure of `30000000000000` given earlier. That is consistent with pool accounting and rounding, but the cause was not separately investigated.
The number came from one small swap on a local pool with no real trading. In a real pool the fees depend on pool accounting, rounding, and how liquidity is distributed, as well as trading volume, the price path, the position's range, and the fee tier. None of these are modeled here.

### Local Anvil versus public networks

- Everything above ran against a local Anvil chain that you start, reset, and discard. The test tokens are `MockERC20` with an open `mint`, the accounts are Anvil's well-known development accounts, and the chain has no real value.
- None of it is a testnet or mainnet deployment. `PoolSwapTest` is a local test helper, not a router for users. A public deployment needs a production swap path, slippage and deadline protection, real tokens, and securely managed keys. This repository does not currently provide any of these.
- Addresses printed by these scripts are specific to your local chain. They are not the addresses of anything on a public network.
