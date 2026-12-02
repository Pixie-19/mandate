// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";
import {PositionInfo} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {MandateManager} from "../src/MandateManager.sol";

interface IPositionOwner {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @notice Simulates tick-range enforcement against the existing Anvil position.
/// @dev This script never calls vm.startBroadcast. The manager probe and the PositionManager
///      probe are expected to revert, and a state snapshot is restored before the final reads.
///      Do not add --broadcast. A successful mint is treated as a failure.
contract DemoTickEnforcementScript is Script {
    uint256 internal constant TOKEN_ID = 1;
    uint256 internal constant NEXT_TOKEN_ID = 2;
    uint128 internal constant EXPECTED_LIQUIDITY = 99_000_000_000_000_000_000;
    int24 internal constant BOUND_LOWER = -600;
    int24 internal constant BOUND_UPPER = 600;
    int24 internal constant MANAGER_TICK_LOWER = -660;
    int24 internal constant MANAGER_TICK_UPPER = 300;
    int24 internal constant HOOK_TICK_LOWER = -1200;
    int24 internal constant HOOK_TICK_UPPER = 600;
    uint24 internal constant LP_FEE = 3000;
    int24 internal constant TICK_SPACING = 60;

    address internal constant CURRENCY0 = 0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9;
    address internal constant CURRENCY1 = 0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9;
    address internal constant EXPECTED_HOOK = 0x4EFe8a7F71a77065256771CDe9CaBae4434B0a00;

    function run() external {
        MandateManager manager = MandateManager(vm.envAddress("MANDATE_MANAGER_ADDRESS"));
        require(address(manager) != address(0), "MANDATE_MANAGER_ADDRESS is zero");
        require(address(manager).code.length > 0, "MandateManager has no code");

        IPositionManager positionManager = manager.positionManager();
        require(address(positionManager) != address(0), "PositionManager is zero");
        require(address(positionManager).code.length > 0, "PositionManager has no code");

        (bool positionOk, PoolKey memory poolKey) = _requireLivePosition(manager, positionManager);

        console2.log("Manager and hook InvalidTickRange selectors are the same");
        console2.logBytes4(MandateManager.InvalidTickRange.selector);
        console2.log("The call target distinguishes the manager from the hook");

        uint256 snapshotId = vm.snapshotState();
        bool managerPassed = positionOk && _simulateManagerRejection(manager, poolKey);
        bool hookPassed = positionOk && _simulateHookRejection(manager, positionManager, poolKey);
        require(vm.revertToState(snapshotId), "could not restore the simulation snapshot");

        bool unchanged = _requireUnchanged(manager, positionManager);
        if (!positionOk || !managerPassed || !hookPassed || !unchanged) {
            revert("tick enforcement demonstration failed");
        }
    }

    /// @dev Token 1 is already on chain. This function only reads it.
    function _requireLivePosition(MandateManager manager, IPositionManager positionManager)
        internal
        view
        returns (bool ok, PoolKey memory poolKey)
    {
        console2.log("Check A: existing in-range position");

        PositionInfo info;
        (poolKey, info) = positionManager.getPoolAndPositionInfo(TOKEN_ID);
        address owner = IPositionOwner(address(positionManager)).ownerOf(TOKEN_ID);
        uint128 liquidity = positionManager.getPositionLiquidity(TOKEN_ID);
        address poolManager = address(positionManager.poolManager());

        console2.log("MandateManager", address(manager));
        console2.log("PositionManager", address(positionManager));
        console2.log("PoolManager", poolManager);
        console2.log("MandateHook", address(poolKey.hooks));
        console2.log("Owner of token 1", owner);
        console2.log("Registered", manager.isMandatePosition(TOKEN_ID));
        console2.log("Liquidity", uint256(liquidity));
        console2.log("Tick lower", int256(info.tickLower()));
        console2.log("Tick upper", int256(info.tickUpper()));
        console2.log("Paused", manager.paused());

        if (owner != address(manager) || !manager.isMandatePosition(TOKEN_ID) || liquidity != EXPECTED_LIQUIDITY) {
            console2.log("FAIL existing position does not match token 1");
            return (false, poolKey);
        }
        if (info.tickLower() != BOUND_LOWER || info.tickUpper() != BOUND_UPPER) {
            console2.log("FAIL token 1 is not the -600 to 600 position");
            return (false, poolKey);
        }
        if (
            Currency.unwrap(poolKey.currency0) != CURRENCY0 || Currency.unwrap(poolKey.currency1) != CURRENCY1
                || poolKey.fee != LP_FEE || poolKey.tickSpacing != TICK_SPACING
                || address(poolKey.hooks) != EXPECTED_HOOK || address(manager.mandateHook()) != EXPECTED_HOOK
        ) {
            console2.log("FAIL pool key does not match the deployed Mandate pool");
            return (false, poolKey);
        }
        if (manager.minTick() != BOUND_LOWER || manager.maxTick() != BOUND_UPPER) {
            console2.log("FAIL manager bounds are not -600 and 600");
            return (false, poolKey);
        }
        if (manager.paused()) {
            console2.log("FAIL manager is paused, so range checks are masked by ContractPaused");
            return (false, poolKey);
        }
        if (address(MandateHook(EXPECTED_HOOK).poolManager()) != poolManager) {
            console2.log("FAIL hook PoolManager does not match PositionManager");
            return (false, poolKey);
        }

        console2.log("PASS existing in-range position");
        console2.log("Token 1 is already on chain. This script did not create it.");
        return (true, poolKey);
    }

    /// @dev createPosition rejects -660, 300 before nextTokenId or modifyLiquidities.
    function _simulateManagerRejection(MandateManager manager, PoolKey memory poolKey) internal returns (bool) {
        console2.log("Check B: MandateManager validation");

        vm.prank(manager.curator());
        try manager.createPosition(
            poolKey, MANAGER_TICK_LOWER, MANAGER_TICK_UPPER, 1, 1, 1, block.timestamp + 1 hours
        ) returns (
            uint256
        ) {
            console2.log("FAIL createPosition succeeded for an out-of-range pair");
            return false;
        } catch (bytes memory reason) {
            if (!_isExactTickRange(reason, MANAGER_TICK_LOWER, MANAGER_TICK_UPPER)) {
                console2.log("FAIL manager revert was not InvalidTickRange(-660, 300)");
                if (reason.length >= 4) console2.logBytes4(_selector(reason));
                return false;
            }
            (int24 tickLower, int24 tickUpper) = _decodeTickRange(reason);
            console2.log("Manager revert selector");
            console2.logBytes4(_selector(reason));
            console2.log("Decoded tickLower", int256(tickLower));
            console2.log("Decoded tickUpper", int256(tickUpper));
            console2.log("PASS MandateManager.InvalidTickRange");
            console2.log("This runs in MandateManager before PositionManager and does not reach the hook");
            return true;
        }
    }

    /// @dev Same action encoding as test/MandateHook.t.sol::_expectMintToRevert.
    ///      The NFT mint inside PositionManager is rolled back because the hook reverts.
    function _simulateHookRejection(MandateManager manager, IPositionManager positionManager, PoolKey memory poolKey)
        internal
        returns (bool)
    {
        console2.log("Check C: MandateHook validation");

        if (manager.paused() || !manager.isTickRangeAllowed(BOUND_LOWER, BOUND_UPPER)) {
            console2.log("FAIL in-range predicate is not open, so a hook revert would not prove the bounds");
            return false;
        }
        if (manager.isTickRangeAllowed(HOOK_TICK_LOWER, HOOK_TICK_UPPER)) {
            console2.log("FAIL isTickRangeAllowed(-1200, 600) returned true");
            return false;
        }

        uint128 liquidity = 100e18;
        (uint256 amount0, uint256 amount1) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(HOOK_TICK_LOWER),
            TickMath.getSqrtPriceAtTick(HOOK_TICK_UPPER),
            liquidity
        );

        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR), uint8(Actions.SWEEP), uint8(Actions.SWEEP)
        );
        // Foundry rejects address(this) in a script because that contract is ephemeral.
        // The test uses its own address as both caller and recipient. The curator fills that role here.
        // The hook reverts before settlement, so this address needs no token balance.
        address recipient = manager.curator();
        console2.log("Simulated mint caller and recipient", recipient);

        bytes[] memory params = new bytes[](4);
        params[0] = abi.encode(
            poolKey,
            HOOK_TICK_LOWER,
            HOOK_TICK_UPPER,
            liquidity,
            amount0 + 1,
            amount1 + 1,
            recipient,
            Constants.ZERO_BYTES
        );
        params[1] = abi.encode(poolKey.currency0, poolKey.currency1);
        params[2] = abi.encode(poolKey.currency0, recipient);
        params[3] = abi.encode(poolKey.currency1, recipient);

        vm.prank(recipient);
        (bool success, bytes memory reason) = address(positionManager)
            .call(abi.encodeCall(IPositionManager.modifyLiquidities, (abi.encode(actions, params), block.timestamp)));

        if (success) {
            console2.log("FAIL PositionManager mint succeeded; no NFT is kept");
            return false;
        }
        if (reason.length >= 4 && _selector(reason) == MandateHook.InvalidTickRange.selector) {
            console2.log("FAIL hook error was not wrapped, so beforeAddLiquidity was not identified");
            console2.logBytes4(_selector(reason));
            return false;
        }

        (bool decoded, int24 tickLower, int24 tickUpper) = _decodeHookCallback(reason, address(poolKey.hooks));
        if (!decoded) {
            console2.log("FAIL wrapped revert did not identify MandateHook.beforeAddLiquidity");
            if (reason.length >= 4) console2.logBytes4(_selector(reason));
            return false;
        }

        console2.log("Outer revert selector");
        console2.logBytes4(_selector(reason));
        console2.log("Hook revert selector");
        console2.logBytes4(MandateHook.InvalidTickRange.selector);
        console2.log("Decoded tickLower", int256(tickLower));
        console2.log("Decoded tickUpper", int256(tickUpper));
        console2.log("PASS MandateHook.InvalidTickRange inside beforeAddLiquidity");
        console2.log("The PositionManager call reverted, so the simulated mint was discarded");
        return true;
    }

    function _requireUnchanged(MandateManager manager, IPositionManager positionManager) internal view returns (bool) {
        console2.log("Check D: state after the simulations");

        address owner = IPositionOwner(address(positionManager)).ownerOf(TOKEN_ID);
        uint128 liquidity = positionManager.getPositionLiquidity(TOKEN_ID);
        uint256 nextTokenId = positionManager.nextTokenId();
        (bool token2Exists,) =
            address(positionManager).staticcall(abi.encodeCall(IPositionOwner.ownerOf, (NEXT_TOKEN_ID)));

        if (owner != address(manager)) {
            console2.log("FAIL token 1 owner changed");
            return false;
        }
        if (!manager.isMandatePosition(TOKEN_ID)) {
            console2.log("FAIL token 1 is no longer registered");
            return false;
        }
        if (liquidity != EXPECTED_LIQUIDITY) {
            console2.log("FAIL token 1 liquidity changed");
            console2.log(uint256(liquidity));
            return false;
        }
        if (nextTokenId != NEXT_TOKEN_ID || token2Exists) {
            console2.log("FAIL nextTokenId advanced or token 2 exists");
            console2.log(nextTokenId);
            return false;
        }
        if (manager.paused()) {
            console2.log("FAIL manager pause state changed");
            return false;
        }
        if (manager.curator() == address(0) || manager.minTick() != BOUND_LOWER || manager.maxTick() != BOUND_UPPER) {
            console2.log("FAIL curator or tick bounds changed");
            return false;
        }

        console2.log("PASS token 1 is unchanged, nextTokenId is still 2, and the manager is unpaused");
        return true;
    }

    /// @dev Unwrap PositionManager's revert until the hook's beforeAddLiquidity error is found.
    function _decodeHookCallback(bytes memory reason, address hook)
        internal
        pure
        returns (bool decoded, int24 tickLower, int24 tickUpper)
    {
        bytes memory current = reason;
        for (uint256 depth = 0; depth < 4; depth++) {
            if (current.length < 4 || _selector(current) != CustomRevert.WrappedError.selector) {
                return (false, 0, 0);
            }

            (address target, bytes4 fnSelector, bytes memory inner, bytes memory details) =
                abi.decode(_skipSelector(current), (address, bytes4, bytes, bytes));

            if (target == hook && fnSelector == IHooks.beforeAddLiquidity.selector) {
                if (details.length < 4 || bytes4(details) != Hooks.HookCallFailed.selector) return (false, 0, 0);
                if (!_isExactTickRange(inner, HOOK_TICK_LOWER, HOOK_TICK_UPPER)) return (false, 0, 0);
                (tickLower, tickUpper) = _decodeTickRange(inner);
                return (true, tickLower, tickUpper);
            }

            current = inner;
        }
        return (false, 0, 0);
    }

    function _isExactTickRange(bytes memory reason, int24 expectedLower, int24 expectedUpper)
        internal
        pure
        returns (bool)
    {
        if (reason.length < 68 || _selector(reason) != MandateHook.InvalidTickRange.selector) return false;
        (int24 tickLower, int24 tickUpper) = _decodeTickRange(reason);
        return tickLower == expectedLower && tickUpper == expectedUpper;
    }

    function _decodeTickRange(bytes memory reason) internal pure returns (int24 tickLower, int24 tickUpper) {
        (tickLower, tickUpper) = abi.decode(_skipSelector(reason), (int24, int24));
    }

    function _selector(bytes memory reason) internal pure returns (bytes4 selector) {
        assembly {
            selector := mload(add(reason, 32))
        }
    }

    function _skipSelector(bytes memory reason) internal pure returns (bytes memory payload) {
        require(reason.length >= 4, "revert data has no selector");
        payload = new bytes(reason.length - 4);
        for (uint256 i = 0; i < payload.length; i++) {
            payload[i] = reason[i + 4];
        }
    }
}
