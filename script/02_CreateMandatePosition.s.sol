// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {PositionInfo} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";
import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {MandateManager} from "../src/MandateManager.sol";

/// @notice Solmate MockERC20, the token deployed before stage 2. `mint` is public and has no access control.
interface IStage3ERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function mint(address to, uint256 amount) external;
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IPositionNft {
    function ownerOf(uint256 tokenId) external view returns (address);
    function permit2() external view returns (address);
}

/// @notice Initializes one Mandate pool and creates the first managed position.
/// @dev Transaction sequence, signed by the curator:
///      1. Mint any token shortfall into MandateManager. Solmate MockERC20.mint(address,uint256) is permissionless.
///         When mint is unavailable, the curator transfers the shortfall instead.
///      2. Call PoolManager.initialize when the pool's sqrt price is still zero. A later run skips this.
///      3. Call MandateManager.createPosition. The manager calls PositionManager, which pulls the deposit
///         from the manager through the finite Permit2 allowance created in stage 2.
///      The script does not approve tokens and does not call PositionManager directly.
///      A later run that finds the same pool and tick range verifies that position and does not mint another.
///      For that existing position it checks custody, registration, pool key, hook, and ticks, and logs the live
///      liquidity. It does not compare liquidity with LIQUIDITY or the pool price with INITIAL_SQRT_PRICE_X96.
///      Only a position created by the current run must match LIQUIDITY.
///      The script reads creation-only settings (INITIAL_SQRT_PRICE_X96, LIQUIDITY, AMOUNT0_MAX, AMOUNT1_MAX,
///      DEADLINE) and checks the pause flag, the manager's tick bounds, the deposit estimate, and the token
///      allowances only after it finds no existing position. Those checks are skipped when one exists.
contract CreateMandatePositionScript is Script {
    /// @dev Static pool fee in hundredths of a bip. 3000 is 0.30%, the fee used by the Mandate tests.
    ///      MandateHook has no dynamic-fee flag, so PoolKey.fee must be a static value. v4 does not
    ///      derive tick spacing from the fee; TICK_SPACING is supplied separately and checked below.
    uint24 internal constant LP_FEE = 3000;

    /// @dev Chain id of a local Anvil node. The script refuses to run anywhere else.
    uint256 internal constant LOCAL_ANVIL_CHAIN_ID = 31337;

    /// @dev Selector of Solidity's `Panic(uint256)`, and the panic code for an array index out of bounds.
    bytes4 internal constant PANIC_SELECTOR = 0x4e487b71;
    uint256 internal constant PANIC_ARRAY_OUT_OF_BOUNDS = 0x32;

    struct Config {
        uint256 curatorKey;
        address curator;
        MandateManager manager;
        MandateHook hook;
        IPoolManager poolManager;
        IPositionManager positionManager;
        IPermit2 permit2;
        address token0;
        address token1;
        uint160 sqrtPriceX96;
        int24 tickSpacing;
        int24 tickLower;
        int24 tickUpper;
        uint256 liquidity;
        uint256 amount0Max;
        uint256 amount1Max;
        uint256 deadline;
    }

    function run() external {
        // This script mints test tokens, trusts test-token behavior, and is documented for a disposable chain.
        require(
            block.chainid == LOCAL_ANVIL_CHAIN_ID, "02_CreateMandatePosition is for local Anvil (chain id 31337) only"
        );

        // Phase 1: identify the pool and tick range. Only these inputs are needed to recognize an existing position.
        Config memory config = _loadConfig();
        _validateInfrastructure(config);

        PoolKey memory key = _buildPoolKey(config);
        _validateRange(config, key);

        // Phase 2: look for a registered position on this pool and tick range.
        (bool found, uint256 existingTokenId) = _findMatchingPosition(config, key);
        if (found) {
            // A rerun finds a position that may already have been decreased, collected from, or traded against.
            // Verify what must stay true (custody, registration, pool, hook, ticks) and report the live liquidity.
            // Creation-only settings are not read here: LIQUIDITY, AMOUNT0_MAX, AMOUNT1_MAX, DEADLINE, and
            // INITIAL_SQRT_PRICE_X96. Token approvals and the pause flag are not checked either, because nothing
            // is created. An expired deadline or a revoked approval must not hide an existing position.
            uint128 currentLiquidity = _verifyExistingPosition(config, key, existingTokenId);
            _log(config, key, existingTokenId, true, uint256(currentLiquidity));
            return;
        }

        // Phase 3: no matching position, so this run will create one. Read and validate everything creation needs.
        _loadCreationConfig(config);
        _validateCreation(config, key);

        // The curator signs every stage 3 transaction. The owner key cannot create a position.
        vm.startBroadcast(config.curatorKey);
        _fundManager(config, Currency.unwrap(key.currency0), config.amount0Max);
        _fundManager(config, Currency.unwrap(key.currency1), config.amount1Max);
        _initializePool(config, key);
        uint256 tokenId = config.manager
            .createPosition(
                key,
                config.tickLower,
                config.tickUpper,
                config.liquidity,
                config.amount0Max,
                config.amount1Max,
                config.deadline
            );
        vm.stopBroadcast();

        // A position this run just minted must match this run's settings exactly, including the liquidity.
        uint128 mintedLiquidity = _verifyNewPosition(config, key, tokenId);
        _log(config, key, tokenId, false, uint256(mintedLiquidity));
    }

    function _loadConfig() internal view returns (Config memory config) {
        config.manager = MandateManager(vm.envAddress("MANDATE_MANAGER_ADDRESS"));
        config.hook = MandateHook(vm.envAddress("MANDATE_HOOK_ADDRESS"));
        config.poolManager = IPoolManager(vm.envAddress("POOL_MANAGER_ADDRESS"));
        config.token0 = vm.envAddress("TOKEN0_ADDRESS");
        config.token1 = vm.envAddress("TOKEN1_ADDRESS");

        config.tickSpacing = _envInt24("TICK_SPACING");
        config.tickLower = _envInt24("POSITION_TICK_LOWER");
        config.tickUpper = _envInt24("POSITION_TICK_UPPER");

        config.curatorKey = vm.envUint("PRIVATE_KEY_CURATOR");
        config.curator = vm.addr(config.curatorKey);

        require(address(config.manager) != address(0), "MANDATE_MANAGER_ADDRESS is zero");
        require(address(config.hook) != address(0), "MANDATE_HOOK_ADDRESS is zero");
        require(address(config.poolManager) != address(0), "POOL_MANAGER_ADDRESS is zero");
        require(config.token0 != address(0) && config.token1 != address(0), "native ETH is not a supported currency");
        require(config.token0 != config.token1, "TOKEN0_ADDRESS and TOKEN1_ADDRESS are the same");

        require(address(config.manager).code.length > 0, "MandateManager has no code");
        require(address(config.hook).code.length > 0, "MandateHook has no code");
        require(address(config.poolManager).code.length > 0, "PoolManager has no code");
        require(config.token0.code.length > 0, "TOKEN0 has no code");
        require(config.token1.code.length > 0, "TOKEN1 has no code");

        require(config.tickSpacing > 0, "TICK_SPACING must be positive");
        require(config.tickSpacing <= TickMath.MAX_TICK_SPACING, "TICK_SPACING exceeds the Uniswap maximum");
    }

    /// @notice Reads and validates the settings only a new position needs. Called after no existing position matched.
    function _loadCreationConfig(Config memory config) internal view {
        config.sqrtPriceX96 = _envSqrtPrice();
        config.liquidity = vm.envUint("LIQUIDITY");
        config.amount0Max = vm.envUint("AMOUNT0_MAX");
        config.amount1Max = vm.envUint("AMOUNT1_MAX");
        config.deadline = vm.envUint("DEADLINE");

        require(config.deadline > block.timestamp, "DEADLINE is not in the future");
        require(config.liquidity > 0, "LIQUIDITY is zero");
        require(config.liquidity <= uint256(uint128(type(int128).max)), "LIQUIDITY exceeds int128");
        require(config.amount0Max <= type(uint128).max, "AMOUNT0_MAX exceeds uint128");
        require(config.amount1Max <= type(uint128).max, "AMOUNT1_MAX exceeds uint128");
    }

    function _validateInfrastructure(Config memory config) internal view {
        require(config.curator == config.manager.curator(), "PRIVATE_KEY_CURATOR is not the configured curator");
        require(address(config.hook.mandateManager()) == address(config.manager), "hook mandateManager does not match");
        require(address(config.hook.poolManager()) == address(config.poolManager), "hook poolManager does not match");
        require(address(config.manager.mandateHook()) == address(config.hook), "manager hook does not match");
        require(config.manager.positionInfrastructureConfigured(), "infrastructure is not configured");

        config.positionManager = config.manager.positionManager();
        config.permit2 = config.manager.permit2();

        require(address(config.positionManager) != address(0), "PositionManager is zero");
        require(address(config.positionManager).code.length > 0, "PositionManager has no code");
        require(address(config.permit2) != address(0), "Permit2 is zero");
        require(address(config.permit2).code.length > 0, "Permit2 has no code");
        require(
            address(config.positionManager.poolManager()) == address(config.poolManager),
            "PositionManager poolManager does not match"
        );
        require(
            IPositionNft(address(config.positionManager)).permit2() == address(config.permit2),
            "PositionManager Permit2 does not match the manager"
        );
    }

    function _buildPoolKey(Config memory config) internal pure returns (PoolKey memory key) {
        (address currency0, address currency1) = _sortTokens(config.token0, config.token1);
        key = PoolKey({
            currency0: Currency.wrap(currency0),
            currency1: Currency.wrap(currency1),
            fee: LP_FEE,
            tickSpacing: config.tickSpacing,
            hooks: IHooks(address(config.hook))
        });
        require(Hooks.isValidHookAddress(key.hooks, key.fee), "MandateHook address is not valid for the pool fee");
    }

    /// @notice Checks that the tick range is well formed for this pool. It does not read the manager's mutable policy.
    function _validateRange(Config memory config, PoolKey memory key) internal pure {
        require(config.tickLower < config.tickUpper, "position tick range is empty");
        require(
            config.tickLower % key.tickSpacing == 0 && config.tickUpper % key.tickSpacing == 0,
            "ticks are not multiples of TICK_SPACING"
        );
        require(
            config.tickLower >= TickMath.minUsableTick(key.tickSpacing)
                && config.tickUpper <= TickMath.maxUsableTick(key.tickSpacing),
            "ticks are outside the usable range for TICK_SPACING"
        );
    }

    /// @notice Every check that only matters when this run is about to create a position.
    /// @dev The owner can change the bounds and pause the manager after a position exists. Neither changes whether
    ///      that position exists, so these checks stay off the existing-position path.
    function _validateCreation(Config memory config, PoolKey memory key) internal view {
        require(!config.manager.paused(), "MandateManager is paused");
        require(
            config.tickLower >= config.manager.minTick() && config.tickUpper <= config.manager.maxTick(),
            "ticks are outside the Mandate bounds"
        );
        require(
            config.manager.isTickRangeAllowed(config.tickLower, config.tickUpper),
            "Mandate would reject this tick range"
        );

        _validateDeposit(config);
        _requireSpendable(config, Currency.unwrap(key.currency0), config.amount0Max);
        _requireSpendable(config, Currency.unwrap(key.currency1), config.amount1Max);
    }

    function _validateDeposit(Config memory config) internal pure {
        (uint256 amount0, uint256 amount1) = LiquidityAmounts.getAmountsForLiquidity(
            config.sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(config.tickLower),
            TickMath.getSqrtPriceAtTick(config.tickUpper),
            uint128(config.liquidity)
        );

        console2.log("Estimated token0 deposit", amount0);
        console2.log("Estimated token1 deposit", amount1);

        require(amount0 > 0 || amount1 > 0, "liquidity deposits no tokens at this price");
        // The cap has to clear the estimate. The tests add one wei because the pool can round up.
        if (amount0 > 0) require(config.amount0Max > amount0, "AMOUNT0_MAX is below the token0 deposit");
        if (amount1 > 0) require(config.amount1Max > amount1, "AMOUNT1_MAX is below the token1 deposit");
    }

    function _requireSpendable(Config memory config, address token, uint256 amountMax) internal view {
        require(config.manager.tokenApproved(token), "token is not approved by MandateManager");

        uint256 erc20Allowance = IStage3ERC20(token).allowance(address(config.manager), address(config.permit2));
        require(erc20Allowance > 0 && erc20Allowance >= amountMax, "ERC-20 allowance to Permit2 does not cover the cap");

        (uint160 amount, uint48 expiration,) =
            config.permit2.allowance(address(config.manager), token, address(config.positionManager));
        require(amount > 0 && uint256(amount) >= amountMax, "Permit2 allowance does not cover the cap");
        require(expiration > block.timestamp, "Permit2 allowance is expired");
        require(expiration != type(uint48).max, "Permit2 allowance is permanent");
    }

    function _findMatchingPosition(Config memory config, PoolKey memory key)
        internal
        view
        returns (bool found, uint256 tokenId)
    {
        // The public array exposes an index getter and no length getter. Stop at the first missing index,
        // and only when the failure is the getter's out-of-bounds revert. Any other failure is an error.
        for (uint256 index = 0; index < 1024; index++) {
            (bool ok, bytes memory data) =
                address(config.manager).staticcall(abi.encodeWithSignature("positionTokenIds(uint256)", index));
            if (!ok) {
                if (_isRegistryEnd(data)) return (false, 0);

                console2.log("positionTokenIds failed at index", index);
                console2.logBytes(data);
                revert("positionTokenIds failed for a reason other than index out of bounds");
            }
            require(data.length >= 32, "positionTokenIds returned fewer than 32 bytes");

            uint256 candidate = abi.decode(data, (uint256));
            if (!config.manager.isMandatePosition(candidate)) continue;

            (PoolKey memory existingKey, PositionInfo info) = config.positionManager.getPoolAndPositionInfo(candidate);
            if (!_samePool(existingKey, key)) continue;
            if (info.tickLower() != config.tickLower || info.tickUpper() != config.tickUpper) continue;
            return (true, candidate);
        }

        revert("too many Mandate positions to scan");
    }

    /// @notice True when the failed `positionTokenIds(index)` call means "index is past the end of the registry".
    /// @dev Checked against the compiled MandateManager (solc 0.8.30, via_ir off): a public array getter reverts with
    ///      empty return data when the index is out of bounds. Indexing the same array inside a function gives
    ///      `Panic(0x32)` instead, and the getter does too under some other compiler settings. Both are accepted.
    ///      Any other revert data (a different panic code, an error string, a custom error, or truncated data) is
    ///      not an end-of-registry signal.
    function _isRegistryEnd(bytes memory data) internal pure returns (bool) {
        if (data.length == 0) return true;
        if (data.length != 36 || bytes4(data) != PANIC_SELECTOR) return false;

        uint256 code;
        assembly ("memory-safe") {
            code := mload(add(data, 36))
        }
        return code == PANIC_ARRAY_OUT_OF_BOUNDS;
    }

    function _fundManager(Config memory config, address token, uint256 required) internal {
        if (required == 0) return;

        uint256 balance = IStage3ERC20(token).balanceOf(address(config.manager));
        if (balance >= required) {
            console2.log("Manager balance already sufficient");
            console2.log(token);
            return;
        }

        uint256 shortfall = required - balance;
        (bool minted,) =
            token.call(abi.encodeWithSignature("mint(address,uint256)", address(config.manager), shortfall));

        // Read the balance again. The mint can fail, revert, or credit less than requested. Only the balance shows
        // what the manager now holds, and the curator must cover only what is still missing.
        uint256 balanceAfterMint = IStage3ERC20(token).balanceOf(address(config.manager));
        if (balanceAfterMint >= required) {
            console2.log("Minted token shortfall to MandateManager", balanceAfterMint - balance);
            console2.log(token);
            return;
        }
        if (minted && balanceAfterMint > balance) {
            console2.log("Minted part of the token shortfall to MandateManager", balanceAfterMint - balance);
            console2.log(token);
        }

        uint256 remainingShortfall = required - balanceAfterMint;
        uint256 curatorBalance = IStage3ERC20(token).balanceOf(config.curator);
        require(
            curatorBalance >= remainingShortfall, "manager is short and the token could not be minted or transferred"
        );

        (bool sent, bytes memory data) = token.call(
            abi.encodeWithSignature("transfer(address,uint256)", address(config.manager), remainingShortfall)
        );
        require(sent, "token transfer to MandateManager failed");
        if (data.length > 0) require(abi.decode(data, (bool)), "token transfer returned false");
        require(IStage3ERC20(token).balanceOf(address(config.manager)) >= required, "manager balance is still short");

        console2.log("Transferred token shortfall to MandateManager", remainingShortfall);
        console2.log(token);
    }

    function _initializePool(Config memory config, PoolKey memory key) internal returns (int24 tick) {
        uint160 currentPrice = _currentSqrtPrice(config.poolManager, key);
        if (currentPrice != 0) {
            require(currentPrice == config.sqrtPriceX96, "pool is already initialized at a different price");
            console2.log("Reusing initialized pool");
            console2.log("sqrtPriceX96", uint256(currentPrice));
            return TickMath.getTickAtSqrtPrice(currentPrice);
        }

        tick = config.poolManager.initialize(key, config.sqrtPriceX96);
        console2.log("Initialized pool");
        console2.log("Pool tick", int256(tick));
        console2.log("sqrtPriceX96", uint256(config.sqrtPriceX96));
    }

    /// @notice Verifies a position this run just created. Strict: it also requires the initial liquidity.
    /// @return liquidity The position's liquidity, which equals the LIQUIDITY setting.
    function _verifyNewPosition(Config memory config, PoolKey memory key, uint256 tokenId)
        internal
        view
        returns (uint128 liquidity)
    {
        _verifyPositionIdentity(config, key, tokenId);

        liquidity = config.positionManager.getPositionLiquidity(tokenId);
        require(uint256(liquidity) == config.liquidity, "position liquidity does not match LIQUIDITY");
    }

    /// @notice Verifies a position that already existed before this run.
    /// @dev Checks only facts that decreasing, collecting, or swapping cannot change. It does not compare
    ///      liquidity with LIQUIDITY or the pool price with INITIAL_SQRT_PRICE_X96, because stage 4 changes
    ///      the former and swaps change the latter. A fully decreased position has liquidity zero and still passes.
    /// @return liquidity The position's actual current liquidity.
    function _verifyExistingPosition(Config memory config, PoolKey memory key, uint256 tokenId)
        internal
        view
        returns (uint128 liquidity)
    {
        _verifyPositionIdentity(config, key, tokenId);

        liquidity = config.positionManager.getPositionLiquidity(tokenId);
    }

    /// @dev Shared by both paths: custody, registration, pool key, hook, and tick bounds.
    function _verifyPositionIdentity(Config memory config, PoolKey memory key, uint256 tokenId) internal view {
        require(tokenId != 0, "token id is zero");
        require(
            IPositionNft(address(config.positionManager)).ownerOf(tokenId) == address(config.manager),
            "ownerOf(tokenId) is not MandateManager"
        );
        require(config.manager.isMandatePosition(tokenId), "token is not a Mandate position");

        (PoolKey memory storedKey, PositionInfo info) = config.positionManager.getPoolAndPositionInfo(tokenId);
        require(address(storedKey.hooks) == address(config.hook), "position pool does not use MandateHook");
        require(_samePool(storedKey, key), "position pool does not match the configured PoolKey");
        require(
            info.tickLower() == config.tickLower && info.tickUpper() == config.tickUpper, "position ticks do not match"
        );
    }

    /// @param liquidity For a new position, the verified initial liquidity. For an existing position, its actual
    ///        current liquidity, which can differ from the LIQUIDITY setting.
    function _log(Config memory config, PoolKey memory key, uint256 tokenId, bool existing, uint256 liquidity)
        internal
        pure
    {
        if (existing) {
            console2.log("Existing Mandate position; not creating another");
        } else {
            console2.log("Created Mandate position");
        }

        console2.log("Curator", config.curator);
        console2.log("MandateManager", address(config.manager));
        console2.log("MandateHook", address(config.hook));
        console2.log("PoolManager", address(config.poolManager));
        console2.log("PositionManager", address(config.positionManager));
        console2.log("Permit2", address(config.permit2));
        console2.log("Currency0", Currency.unwrap(key.currency0));
        console2.log("Currency1", Currency.unwrap(key.currency1));
        console2.log("LP fee", uint256(key.fee));
        console2.log("Tick spacing", int256(key.tickSpacing));
        console2.log("Tick lower", int256(config.tickLower));
        console2.log("Tick upper", int256(config.tickUpper));
        if (existing) {
            // The amount caps and deadline from this run's environment were not used to create anything.
            console2.log("Current liquidity (actual, may differ from the LIQUIDITY setting)", liquidity);
        } else {
            console2.log("Liquidity", liquidity);
            console2.log("Amount0 max", config.amount0Max);
            console2.log("Amount1 max", config.amount1Max);
            console2.log("Deadline", config.deadline);
        }
        console2.log("Token id", tokenId);
        console2.log("Verified ownerOf(tokenId) is MandateManager");
        console2.log("Verified isMandatePosition");
        console2.log("Verified position hook", address(key.hooks));
        if (!existing) console2.log("Verified initial liquidity equals LIQUIDITY");
    }

    function _currentSqrtPrice(IPoolManager poolManager, PoolKey memory key)
        internal
        view
        returns (uint160 sqrtPriceX96)
    {
        (sqrtPriceX96,,,) = StateLibrary.getSlot0(poolManager, key.toId());
    }

    function _sortTokens(address tokenA, address tokenB) internal pure returns (address currency0, address currency1) {
        if (tokenA < tokenB) return (tokenA, tokenB);
        return (tokenB, tokenA);
    }

    function _samePool(PoolKey memory left, PoolKey memory right) internal pure returns (bool) {
        return Currency.unwrap(left.currency0) == Currency.unwrap(right.currency0)
            && Currency.unwrap(left.currency1) == Currency.unwrap(right.currency1) && left.fee == right.fee
            && left.tickSpacing == right.tickSpacing && address(left.hooks) == address(right.hooks);
    }

    function _envInt24(string memory key) internal view returns (int24 value) {
        int256 raw = vm.envInt(key);
        require(raw >= type(int24).min && raw <= type(int24).max, "value does not fit in int24");
        return int24(raw);
    }

    function _envSqrtPrice() internal view returns (uint160 sqrtPriceX96) {
        uint256 raw = vm.envUint("INITIAL_SQRT_PRICE_X96");
        require(raw <= type(uint160).max, "INITIAL_SQRT_PRICE_X96 exceeds uint160");
        require(
            raw >= TickMath.MIN_SQRT_PRICE && raw < TickMath.MAX_SQRT_PRICE,
            "INITIAL_SQRT_PRICE_X96 is outside the Uniswap price range"
        );
        sqrtPriceX96 = uint160(raw);
    }
}
