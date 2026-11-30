// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";

import {EasyPosm} from "./utils/libraries/EasyPosm.sol";
import {BaseTest} from "./utils/BaseTest.sol";

import {MandateManager} from "../src/MandateManager.sol";
import {MandateHook} from "../src/MandateHook.sol";

contract MandateHookTest is BaseTest {
    using EasyPosm for IPositionManager;
    using CurrencyLibrary for Currency;

    Currency currency0;
    Currency currency1;
    PoolKey poolKey;

    MandateManager manager;
    MandateHook hook;

    uint256 initialTokenId;

    int24 constant MIN_TICK = -600;
    int24 constant MAX_TICK = 600;

    function setUp() public {
        deployArtifactsAndLabel();

        (currency0, currency1) = deployCurrencyPair();

        manager = new MandateManager(makeAddr("curator"), MIN_TICK, MAX_TICK);

        address flags =
            address(uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG) ^ (0x4444 << 144));

        bytes memory constructorArgs = abi.encode(poolManager, manager);

        deployCodeTo("MandateHook.sol:MandateHook", constructorArgs, flags);

        hook = MandateHook(flags);

        poolKey = PoolKey(currency0, currency1, 3000, 60, IHooks(address(hook)));

        poolManager.initialize(poolKey, Constants.SQRT_PRICE_1_1);

        // Initial position uses the exact permitted boundaries.
        initialTokenId = _mintPosition(MIN_TICK, MAX_TICK);
    }

    // An in-range liquidity position should be accepted.
    function testAllowedRangeCanBeAdded() public {
        uint256 tokenId = _mintPosition(-300, 300);

        assertGt(tokenId, 0);
    }

    // A position below the configured minimum must be rejected.
    function testRejectsRangeBelowMinimum() public {
        _expectMintToRevert(-1200, 600);
    }

    // A position above the configured maximum must be rejected.
    function testRejectsRangeAboveMaximum() public {
        _expectMintToRevert(-600, 1200);
    }

    // Liquidity removal must remain possible.
    function testLiquidityCanStillBeRemoved() public {
        positionManager.decreaseLiquidity(
            initialTokenId, 1e18, 0, 0, address(this), block.timestamp, Constants.ZERO_BYTES
        );

        assertEq(positionManager.getPositionLiquidity(initialTokenId), uint128(99e18));
    }

    // Helper for minting a valid position.
    function _mintPosition(int24 tickLower, int24 tickUpper) internal returns (uint256 tokenId) {
        uint128 liquidityAmount = 100e18;

        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            liquidityAmount
        );

        (tokenId,) = positionManager.mint(
            poolKey,
            tickLower,
            tickUpper,
            liquidityAmount,
            amount0Expected + 1,
            amount1Expected + 1,
            address(this),
            block.timestamp,
            Constants.ZERO_BYTES
        );
    }

    // Attempts an out-of-range mint and checks the underlying hook error.
    function _expectMintToRevert(int24 tickLower, int24 tickUpper) internal {
        uint128 liquidityAmount = 100e18;

        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            liquidityAmount
        );

        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR), uint8(Actions.SWEEP), uint8(Actions.SWEEP)
        );

        bytes[] memory params = new bytes[](4);

        params[0] = abi.encode(
            poolKey,
            tickLower,
            tickUpper,
            liquidityAmount,
            amount0Expected + 1,
            amount1Expected + 1,
            address(this),
            Constants.ZERO_BYTES
        );

        params[1] = abi.encode(currency0, currency1);
        params[2] = abi.encode(currency0, address(this));
        params[3] = abi.encode(currency1, address(this));

        // Call PositionManager directly so we can inspect its wrapped revert.
        (bool success, bytes memory revertData) = address(positionManager)
            .call(abi.encodeCall(IPositionManager.modifyLiquidities, (abi.encode(actions, params), block.timestamp)));

        assertFalse(success, "Out-of-range mint unexpectedly succeeded");

        assertTrue(
            _containsSelector(revertData, MandateHook.InvalidTickRange.selector),
            "Expected InvalidTickRange error inside wrapped revert"
        );
    }

    // Searches revert data for the hook's custom error selector.
    function _containsSelector(bytes memory data, bytes4 selector) internal pure returns (bool) {
        if (data.length < 4) {
            return false;
        }

        for (uint256 i = 0; i <= data.length - 4; i++) {
            if (
                data[i] == selector[0] && data[i + 1] == selector[1] && data[i + 2] == selector[2]
                    && data[i + 3] == selector[3]
            ) {
                return true;
            }
        }

        return false;
    }
}

