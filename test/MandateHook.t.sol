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
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {EasyPosm} from "./utils/libraries/EasyPosm.sol";
import {BaseTest} from "./utils/BaseTest.sol";

import {MandateManager} from "../src/MandateManager.sol";
import "../src/MandateHook.sol";

interface IERC721Owner {
    function ownerOf(uint256 tokenId) external view returns (address);
}

contract MandateHookTest is BaseTest {
    using EasyPosm for IPositionManager;
    using CurrencyLibrary for Currency;

    Currency currency0;
    Currency currency1;
    PoolKey poolKey;
    address curator;

    MandateManager manager;
    MandateHook hook;

    uint256 initialTokenId;

    int24 constant MIN_TICK = -600;
    int24 constant MAX_TICK = 600;

    function setUp() public {
        deployArtifactsAndLabel();

        (currency0, currency1) = deployCurrencyPair();

        curator = makeAddr("curator");
        manager = new MandateManager(curator, MIN_TICK, MAX_TICK);
        manager.configurePositionInfrastructure(permit2, positionManager);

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

    function testCuratorCanCreateMandatePosition() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        assertGt(tokenId, 0);
        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(manager));
        assertTrue(manager.isMandatePosition(tokenId));
        assertEq(manager.positionTokenIds(0), tokenId);
    }

    function testUnauthorizedUserCannotCreatePosition() public {
        _prepareManagerTokens();

        vm.expectRevert(MandateManager.NotCurator.selector);
        vm.prank(makeAddr("attacker"));
        _createManagerPosition(MIN_TICK, MAX_TICK);
    }

    function testPausedManagerCannotCreatePosition() public {
        _prepareManagerTokens();

        manager.setPaused(true);

        vm.expectRevert(MandateManager.ContractPaused.selector);
        vm.prank(curator);
        _createManagerPosition(MIN_TICK, MAX_TICK);
    }

    function testManagerRejectsOutOfBoundsPosition() public {
        _prepareManagerTokens();

        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidTickRange.selector, int24(-660), int24(300)));

        vm.prank(curator);
        _createManagerPosition(-660, 300);
    }

    function testCuratorCanDecreaseMandatePositionLiquidity() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 initialLiquidity = positionManager.getPositionLiquidity(tokenId);
        uint128 liquidityToRemove = initialLiquidity / 2;

        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        uint256 balance0Before = MockERC20(token0).balanceOf(address(manager));
        uint256 balance1Before = MockERC20(token1).balanceOf(address(manager));

        vm.prank(curator);
        manager.decreasePosition(tokenId, liquidityToRemove, 0, 0);

        uint128 remainingLiquidity = positionManager.getPositionLiquidity(tokenId);

        assertEq(uint256(remainingLiquidity), uint256(initialLiquidity - liquidityToRemove));

        assertGt(MockERC20(token0).balanceOf(address(manager)), balance0Before);
        assertGt(MockERC20(token1).balanceOf(address(manager)), balance1Before);

        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(manager));
    }

    function testUnauthorizedUserCannotDecreasePositionLiquidity() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        vm.expectRevert(MandateManager.NotCurator.selector);
        vm.prank(makeAddr("attacker"));

        manager.decreasePosition(tokenId, 50e18, 0, 0);
    }

    function testCannotDecreaseUnknownPosition() public {
        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidPosition.selector, uint256(999999)));

        vm.prank(curator);
        manager.decreasePosition(999999, 1, 0, 0);
    }

    function testCuratorCanDecreaseLiquidityWhenPaused() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 initialLiquidity = positionManager.getPositionLiquidity(tokenId);

        manager.setPaused(true);

        vm.prank(curator);
        manager.decreasePosition(tokenId, initialLiquidity / 2, 0, 0);

        assertEq(uint256(positionManager.getPositionLiquidity(tokenId)), uint256(initialLiquidity / 2));
    }

    function testCuratorCanCollectPositionFees() public {
        // 1. Fund Mandate and approve the position infrastructure.
        _prepareManagerTokens();

        // 2. Create a position owned by MandateManager.
        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 liquidityBefore = positionManager.getPositionLiquidity(tokenId);

        // 3. Record Mandate's token0 balance before the swap.
        address token0 = Currency.unwrap(currency0);

        uint256 balanceBefore = MockERC20(token0).balanceOf(address(manager));

        // 4. Execute a swap through the pool to generate LP fees.
        swapRouter.swapExactTokensForTokens({
            amountIn: 1e18,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        // 5. Let the curator collect the accrued fees.
        vm.prank(curator);
        manager.collectPositionFees(tokenId, 0, 0);

        // 6. Verify that Mandate received token0.
        uint256 balanceAfter = MockERC20(token0).balanceOf(address(manager));

        assertGt(balanceAfter, balanceBefore, "Mandate should receive fees");

        // 7. Verify that the position's liquidity did not change.
        assertEq(
            uint256(positionManager.getPositionLiquidity(tokenId)),
            uint256(liquidityBefore),
            "Position liquidity should remain unchanged"
        );

        // 8. Verify that Mandate still owns the NFT.
        assertEq(
            IERC721Owner(address(positionManager)).ownerOf(tokenId),
            address(manager),
            "Mandate should retain NFT ownership"
        );
    }

    function testCreatePositionRequiresInfrastructure() public {
        MandateManager unconfiguredManager =
            new MandateManager(curator, MIN_TICK, MAX_TICK);

        vm.expectRevert(MandateManager.InfrastructureNotConfigured.selector);
        vm.prank(curator);

        unconfiguredManager.createPosition(
            poolKey,
            MIN_TICK,
            MAX_TICK,
            100e18,
            1e18,
            1e18
        );
    }

    function testCreatePositionRejectsNativeCurrency() public {
        PoolKey memory nativePoolKey = PoolKey(
            Currency.wrap(address(0)),
            currency1,
            3000,
            60,
            IHooks(address(hook))
        );

        vm.expectRevert(MandateManager.NativeCurrencyNotSupported.selector);
        vm.prank(curator);

        manager.createPosition(
            nativePoolKey,
            MIN_TICK,
            MAX_TICK,
            100e18,
            1e18,
            1e18
        );
    }

    function testCreatePositionRejectsUnapprovedToken() public {
        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        MockERC20(token0).transfer(address(manager), 1_000_000 ether);
        MockERC20(token1).transfer(address(manager), 1_000_000 ether);

        manager.approveToken(token0);

        vm.expectRevert(
            abi.encodeWithSelector(
                MandateManager.TokenNotApproved.selector,
                token1
            )
        );
        vm.prank(curator);

        _createManagerPosition(MIN_TICK, MAX_TICK);
    }

    function testCreatePositionRejectsInvalidTickSpacing() public {
        PoolKey memory invalidSpacingKey = PoolKey(
            currency0,
            currency1,
            3000,
            0,
            IHooks(address(hook))
        );

        _prepareManagerTokens();

        vm.expectRevert(MandateManager.InvalidTickSpacing.selector);
        vm.prank(curator);

        manager.createPosition(
            invalidSpacingKey,
            MIN_TICK,
            MAX_TICK,
            100e18,
            1e18,
            1e18
        );
    }

    function testCreatePositionRejectsMisalignedTicks() public {
        _prepareManagerTokens();

        vm.expectRevert(
            abi.encodeWithSelector(
                MandateManager.InvalidTickRange.selector,
                int24(-599),
                int24(300)
            )
        );
        vm.prank(curator);

        _createManagerPosition(-599, 300);
    }

    function testCreatePositionRejectsZeroLiquidity() public {
        _prepareManagerTokens();

        vm.expectRevert(MandateManager.InvalidLiquidity.selector);
        vm.prank(curator);

        manager.createPosition(
            poolKey,
            MIN_TICK,
            MAX_TICK,
            0,
            1e18,
            1e18
        );
    }


    function _prepareManagerTokens() internal {
        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        MockERC20(token0).transfer(address(manager), 1_000_000 ether);
        MockERC20(token1).transfer(address(manager), 1_000_000 ether);

        manager.approveToken(token0);
        manager.approveToken(token1);
    }

    function _createManagerPosition(int24 tickLower, int24 tickUpper) internal returns (uint256 tokenId) {
        uint128 liquidityAmount = 100e18;

        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            liquidityAmount
        );

        tokenId = manager.createPosition(
            poolKey, tickLower, tickUpper, liquidityAmount, amount0Expected + 1, amount1Expected + 1
        );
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

