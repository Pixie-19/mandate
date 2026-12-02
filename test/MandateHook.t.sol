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
import {SlippageCheck} from "@uniswap/v4-periphery/src/libraries/SlippageCheck.sol";
import {PositionInfo} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {EasyPosm} from "./utils/libraries/EasyPosm.sol";
import {BaseTest} from "./utils/BaseTest.sol";

import {MandateManager} from "../src/MandateManager.sol";
import "../src/MandateHook.sol";

interface IERC721Owner {
    function ownerOf(uint256 tokenId) external view returns (address);
    function transferFrom(address from, address to, uint256 tokenId) external;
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

        // The hook must exist before configuration, because the manager asks it who its manager is.
        address flags =
            address(uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG) ^ (0x4444 << 144));

        bytes memory constructorArgs = abi.encode(poolManager, manager);

        deployCodeTo("MandateHook.sol:MandateHook", constructorArgs, flags);

        hook = MandateHook(flags);
        manager.configurePositionInfrastructure(permit2, positionManager, IHooks(address(hook)));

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
        assertEq(address(manager.mandateHook()), address(hook));

        address token0 = Currency.unwrap(currency0);
        (uint160 allowedAmount, uint48 allowedExpiration,) =
            permit2.allowance(address(manager), token0, address(positionManager));
        assertEq(uint256(allowedAmount), uint256(type(uint160).max));
        assertGt(uint256(allowedExpiration), block.timestamp);
    }

    function testRevokeClearsRealPermit2AllowanceAndPositionCanBeCreatedAgain() public {
        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        _prepareManagerTokens();

        manager.revokeTokenApproval(token0);
        manager.revokeTokenApproval(token1);

        assertEq(MockERC20(token0).allowance(address(manager), address(permit2)), 0);
        assertEq(MockERC20(token1).allowance(address(manager), address(permit2)), 0);

        (uint160 amount0,,) = permit2.allowance(address(manager), token0, address(positionManager));
        (uint160 amount1,,) = permit2.allowance(address(manager), token1, address(positionManager));
        assertEq(amount0, 0);
        assertEq(amount1, 0);
        assertFalse(manager.tokenApproved(token0));
        assertFalse(manager.tokenApproved(token1));

        manager.approveToken(token0, uint48(block.timestamp + 30 days));
        manager.approveToken(token1, uint48(block.timestamp + 30 days));

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        assertGt(tokenId, 0);
        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(manager));
    }

    function testCreatePositionThroughDifferentHookReverts() public {
        _prepareManagerTokens();

        PoolKey memory otherHookKey = poolKey;
        otherHookKey.hooks = IHooks(makeAddr("otherHook"));

        vm.expectRevert(
            abi.encodeWithSelector(MandateManager.UnexpectedHook.selector, address(otherHookKey.hooks), address(hook))
        );
        vm.prank(curator);
        manager.createPosition(otherHookKey, MIN_TICK, MAX_TICK, 100e18, 1, 1, _futureDeadline());
    }

    function testCreatePositionWithZeroHookReverts() public {
        _prepareManagerTokens();

        PoolKey memory zeroHookKey = poolKey;
        zeroHookKey.hooks = IHooks(address(0));

        vm.expectRevert(abi.encodeWithSelector(MandateManager.UnexpectedHook.selector, address(0), address(hook)));
        vm.prank(curator);
        manager.createPosition(zeroHookKey, MIN_TICK, MAX_TICK, 100e18, 1, 1, _futureDeadline());
    }

    function testCreatePositionAllowsAnotherPoolUsingTheSameHook() public {
        _prepareManagerTokens();

        // Same configured hook, different fee. This is a different pool, so it must get past the hook check.
        PoolKey memory otherPool = poolKey;
        otherPool.fee = 500;

        vm.prank(curator);
        (bool success, bytes memory revertData) = address(manager)
            .call(
                abi.encodeCall(manager.createPosition, (otherPool, MIN_TICK, MAX_TICK, 100e18, 1, 1, _futureDeadline()))
            );

        assertFalse(success, "Uninitialized pool should not mint");
        assertFalse(
            _containsSelector(revertData, MandateManager.UnexpectedHook.selector),
            "A second pool using the configured hook should not be rejected as an unexpected hook"
        );
    }

    function testDecreaseRejectsPositionWhosePoolUsesAnotherHook() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        PoolKey memory otherHookKey = poolKey;
        otherHookKey.hooks = IHooks(makeAddr("otherHook"));
        _mockPositionPoolKey(tokenId, otherHookKey);

        vm.expectRevert(
            abi.encodeWithSelector(MandateManager.UnexpectedHook.selector, address(otherHookKey.hooks), address(hook))
        );
        vm.prank(curator);
        manager.decreasePosition(tokenId, 1e18, 0, 0, _futureDeadline());
    }

    function testCollectFeesRejectsPositionWhosePoolUsesAnotherHook() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        PoolKey memory otherHookKey = poolKey;
        otherHookKey.hooks = IHooks(makeAddr("otherHook"));
        _mockPositionPoolKey(tokenId, otherHookKey);

        vm.expectRevert(
            abi.encodeWithSelector(MandateManager.UnexpectedHook.selector, address(otherHookKey.hooks), address(hook))
        );
        vm.prank(curator);
        manager.collectPositionFees(tokenId, 0, 0, _futureDeadline());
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
        manager.decreasePosition(tokenId, liquidityToRemove, 0, 0, _futureDeadline());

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

        manager.decreasePosition(tokenId, 50e18, 0, 0, _futureDeadline());
    }

    function testCannotDecreaseUnknownPosition() public {
        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidPosition.selector, uint256(999999)));

        vm.prank(curator);
        manager.decreasePosition(999999, 1, 0, 0, _futureDeadline());
    }

    function testCuratorCanDecreaseLiquidityWhenPaused() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 initialLiquidity = positionManager.getPositionLiquidity(tokenId);

        manager.setPaused(true);

        vm.prank(curator);
        manager.decreasePosition(tokenId, initialLiquidity / 2, 0, 0, _futureDeadline());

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
        manager.collectPositionFees(tokenId, 0, 0, _futureDeadline());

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

    function testCuratorCanCollectPositionFeesWhenPaused() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 liquidityBefore = positionManager.getPositionLiquidity(tokenId);

        address token0 = Currency.unwrap(currency0);
        uint256 balanceBefore = MockERC20(token0).balanceOf(address(manager));

        // Generate LP fees through a swap.
        swapRouter.swapExactTokensForTokens({
            amountIn: 1e18,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        // Pause the manager before collecting fees.
        manager.setPaused(true);

        vm.prank(curator);
        manager.collectPositionFees(tokenId, 0, 0, _futureDeadline());

        uint256 balanceAfter = MockERC20(token0).balanceOf(address(manager));

        assertGt(balanceAfter, balanceBefore, "Fees should be collectible while paused");

        assertEq(
            uint256(positionManager.getPositionLiquidity(tokenId)),
            uint256(liquidityBefore),
            "Collecting fees must not reduce liquidity"
        );
    }

    function testCreatePositionRequiresInfrastructure() public {
        MandateManager unconfiguredManager = new MandateManager(curator, MIN_TICK, MAX_TICK);

        vm.expectRevert(MandateManager.InfrastructureNotConfigured.selector);
        vm.prank(curator);

        unconfiguredManager.createPosition(poolKey, MIN_TICK, MAX_TICK, 100e18, 1e18, 1e18, _futureDeadline());
    }

    function testCreatePositionRejectsNativeCurrency() public {
        PoolKey memory nativePoolKey = PoolKey(Currency.wrap(address(0)), currency1, 3000, 60, IHooks(address(hook)));

        vm.expectRevert(MandateManager.NativeCurrencyNotSupported.selector);
        vm.prank(curator);

        manager.createPosition(nativePoolKey, MIN_TICK, MAX_TICK, 100e18, 1e18, 1e18, _futureDeadline());
    }

    function testCreatePositionRejectsUnapprovedToken() public {
        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        MockERC20(token0).transfer(address(manager), 1_000_000 ether);
        MockERC20(token1).transfer(address(manager), 1_000_000 ether);

        manager.approveToken(token0, uint48(block.timestamp + 30 days));

        vm.expectRevert(abi.encodeWithSelector(MandateManager.TokenNotApproved.selector, token1));
        vm.prank(curator);

        _createManagerPosition(MIN_TICK, MAX_TICK);
    }

    function testCreatePositionRejectsInvalidTickSpacing() public {
        PoolKey memory invalidSpacingKey = PoolKey(currency0, currency1, 3000, 0, IHooks(address(hook)));

        _prepareManagerTokens();

        vm.expectRevert(MandateManager.InvalidTickSpacing.selector);
        vm.prank(curator);

        manager.createPosition(invalidSpacingKey, MIN_TICK, MAX_TICK, 100e18, 1e18, 1e18, _futureDeadline());
    }

    function testCreatePositionRejectsMisalignedTicks() public {
        _prepareManagerTokens();

        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidTickRange.selector, int24(-599), int24(300)));
        vm.prank(curator);

        _createManagerPosition(-599, 300);
    }

    function testCreatePositionRejectsZeroLiquidity() public {
        _prepareManagerTokens();

        vm.expectRevert(MandateManager.InvalidLiquidity.selector);
        vm.prank(curator);

        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, 0, 1e18, 1e18, _futureDeadline());
    }

    function _prepareManagerTokens() internal {
        address token0 = Currency.unwrap(currency0);
        address token1 = Currency.unwrap(currency1);

        MockERC20(token0).transfer(address(manager), 1_000_000 ether);
        MockERC20(token1).transfer(address(manager), 1_000_000 ether);

        manager.approveToken(token0, uint48(block.timestamp + 30 days));
        manager.approveToken(token1, uint48(block.timestamp + 30 days));
    }

    // Makes PositionManager report a different pool key for an existing position.
    // Used to prove decrease and fee collection re-check the hook stored on that position.
    function _mockPositionPoolKey(uint256 tokenId, PoolKey memory reportedKey) internal {
        vm.mockCall(
            address(positionManager),
            abi.encodeWithSelector(IPositionManager.getPoolAndPositionInfo.selector, tokenId),
            abi.encode(reportedKey, PositionInfo.wrap(0))
        );
    }

    function _futureDeadline() internal view returns (uint256) {
        return block.timestamp + 1 hours;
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
            poolKey, tickLower, tickUpper, liquidityAmount, amount0Expected + 1, amount1Expected + 1, _futureDeadline()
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

    function testUnauthorizedUserCannotCollectPositionFees() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        address unauthorizedUser = address(0xBEEF);

        vm.expectRevert(MandateManager.NotCurator.selector);
        vm.prank(unauthorizedUser);
        manager.collectPositionFees(tokenId, 0, 0, _futureDeadline());
    }

    function testOwnerCanRescueAccidentallyTransferredNft() public {
        uint256 tokenId = _mintPosition(-300, 300);
        IERC721Owner(address(positionManager)).transferFrom(address(this), address(manager), tokenId);

        address recipient = makeAddr("nftRecipient");
        manager.setPaused(true);

        vm.expectEmit(true, true, false, true, address(manager));
        emit MandateManager.PositionNFTRescued(tokenId, recipient);

        manager.rescuePositionNFT(tokenId, recipient);

        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), recipient);
        assertFalse(manager.isMandatePosition(tokenId));
    }

    function testCuratorCannotRescueNft() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(curator);

        manager.rescuePositionNFT(1, makeAddr("recipient"));
    }

    function testUnauthorizedAccountCannotRescueNft() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(makeAddr("attacker"));

        manager.rescuePositionNFT(1, makeAddr("recipient"));
    }

    function testRegisteredMandatePositionCannotBeRescued() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        manager.setPaused(true);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.RegisteredPosition.selector, tokenId));

        manager.rescuePositionNFT(tokenId, makeAddr("recipient"));

        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(manager));
    }

    function testNftRescueFailsWhenManagerDoesNotOwnIt() public {
        uint256 tokenId = _mintPosition(-300, 300);

        manager.setPaused(true);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.PositionNotOwned.selector, tokenId));

        manager.rescuePositionNFT(tokenId, makeAddr("recipient"));

        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(this));
    }

    function testNftRescueRejectsZeroRecipient() public {
        uint256 tokenId = _mintPosition(-300, 300);
        IERC721Owner(address(positionManager)).transferFrom(address(this), address(manager), tokenId);
        manager.setPaused(true);

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.rescuePositionNFT(tokenId, address(0));
    }

    function testAmount0MaxAboveUint128Reverts() public {
        _prepareManagerTokens();

        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AmountLimitExceedsUint128.selector, tooLarge));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, 100e18, tooLarge, 1, _futureDeadline());
    }

    function testAmount1MaxAboveUint128Reverts() public {
        _prepareManagerTokens();

        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AmountLimitExceedsUint128.selector, tooLarge));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, 100e18, 1, tooLarge, _futureDeadline());
    }

    function testAmount0MinAboveUint128Reverts() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AmountLimitExceedsUint128.selector, tooLarge));
        vm.prank(curator);
        manager.decreasePosition(tokenId, 1e18, tooLarge, 1, _futureDeadline());
    }

    function testAmount1MinAboveUint128Reverts() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AmountLimitExceedsUint128.selector, tooLarge));
        vm.prank(curator);
        manager.collectPositionFees(tokenId, 1, tooLarge, _futureDeadline());
    }

    function testOneWeiMinimumIsAcceptedWhenDecreasing() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint128 liquidityBefore = positionManager.getPositionLiquidity(tokenId);

        vm.prank(curator);
        manager.decreasePosition(tokenId, liquidityBefore / 2, 1, 1, _futureDeadline());

        assertEq(positionManager.getPositionLiquidity(tokenId), liquidityBefore / 2);
    }

    function testLiquidityAboveUint128Reverts() public {
        _prepareManagerTokens();

        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.expectRevert(abi.encodeWithSelector(MandateManager.LiquidityExceedsInt128.selector, tooLarge));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, tooLarge, 1, 1, _futureDeadline());
    }

    function testLiquidityEqualToInt128MaxPassesValidation() public {
        _prepareManagerTokens();

        uint256 boundary = uint256(uint128(type(int128).max));

        // The manager accepts this exact bound. The pool still cannot fund it, so the call
        // continues into PositionManager and reverts there for an unrelated reason.
        vm.expectCall(address(positionManager), abi.encodeWithSelector(IPositionManager.modifyLiquidities.selector), 1);

        vm.prank(curator);
        try manager.createPosition(
            poolKey, MIN_TICK, MAX_TICK, boundary, type(uint128).max, type(uint128).max, _futureDeadline()
        ) returns (
            uint256
        ) {}
        catch (bytes memory reason) {
            assertFalse(
                _containsSelector(reason, MandateManager.LiquidityExceedsInt128.selector),
                "int128 max must pass manager validation"
            );
        }
    }

    function testLiquidityAboveInt128MaxRevertsBeforePositionManager() public {
        _prepareManagerTokens();

        uint256 tooLarge = uint256(uint128(type(int128).max)) + 1;

        vm.expectCall(address(positionManager), abi.encodeWithSelector(IPositionManager.nextTokenId.selector), 0);
        vm.expectCall(address(positionManager), abi.encodeWithSelector(IPositionManager.modifyLiquidities.selector), 0);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.LiquidityExceedsInt128.selector, tooLarge));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, tooLarge, 1, 1, _futureDeadline());
    }

    function testExpiredCreateDeadlineReverts() public {
        _prepareManagerTokens();

        uint256 expired = block.timestamp - 1;

        vm.expectCall(address(positionManager), bytes(""), 0);
        vm.expectRevert(abi.encodeWithSelector(MandateManager.DeadlineExpired.selector, expired));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, 100e18, 1, 1, expired);
    }

    function testExpiredDecreaseDeadlineRevertsBeforePositionManager() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint256 expired = block.timestamp - 1;

        vm.expectCall(address(positionManager), bytes(""), 0);
        vm.expectRevert(abi.encodeWithSelector(MandateManager.DeadlineExpired.selector, expired));
        vm.prank(curator);
        manager.decreasePosition(tokenId, 1e18, 0, 0, expired);
    }

    function testExpiredCollectDeadlineRevertsBeforePositionManager() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        uint256 expired = block.timestamp - 1;

        vm.expectCall(address(positionManager), bytes(""), 0);
        vm.expectRevert(abi.encodeWithSelector(MandateManager.DeadlineExpired.selector, expired));
        vm.prank(curator);
        manager.collectPositionFees(tokenId, 0, 0, expired);
    }

    function testDeadlineEqualToTimestampIsRejected() public {
        _prepareManagerTokens();

        uint256 deadline = block.timestamp;

        vm.expectCall(address(positionManager), bytes(""), 0);
        vm.expectRevert(abi.encodeWithSelector(MandateManager.DeadlineExpired.selector, deadline));
        vm.prank(curator);
        manager.createPosition(poolKey, MIN_TICK, MAX_TICK, 100e18, 1, 1, deadline);
    }

    function testFutureDeadlineSucceeds() public {
        _prepareManagerTokens();

        uint128 liquidityAmount = 100e18;
        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(MIN_TICK),
            TickMath.getSqrtPriceAtTick(MAX_TICK),
            liquidityAmount
        );

        vm.prank(curator);
        uint256 tokenId = manager.createPosition(
            poolKey, MIN_TICK, MAX_TICK, liquidityAmount, amount0Expected + 1, amount1Expected + 1, block.timestamp + 1
        );

        assertEq(IERC721Owner(address(positionManager)).ownerOf(tokenId), address(manager));
        assertGt(positionManager.getPositionLiquidity(tokenId), 0);
    }

    function testPositionManagerReceivesSuppliedDeadline() public {
        _prepareManagerTokens();

        uint256 deadline = block.timestamp + 45 minutes;
        uint128 liquidityAmount = 100e18;
        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(MIN_TICK),
            TickMath.getSqrtPriceAtTick(MAX_TICK),
            liquidityAmount
        );

        // modifyLiquidities(bytes,uint256) stores the deadline in the second head word.
        vm.expectCall(
            address(positionManager),
            abi.encodePacked(IPositionManager.modifyLiquidities.selector, abi.encode(uint256(0x40), deadline))
        );

        vm.prank(curator);
        manager.createPosition(
            poolKey, MIN_TICK, MAX_TICK, liquidityAmount, amount0Expected + 1, amount1Expected + 1, deadline
        );
    }

    function testDecreaseBelowCallerMinimumReverts() public {
        _prepareManagerTokens();

        vm.prank(curator);
        uint256 tokenId = _createManagerPosition(MIN_TICK, MAX_TICK);

        vm.prank(curator);
        (bool success, bytes memory revertData) = address(manager)
            .call(
                abi.encodeCall(
                    manager.decreasePosition,
                    (tokenId, uint128(1e18), uint256(type(uint128).max), uint256(0), _futureDeadline())
                )
            );

        assertFalse(success, "A decrease below the caller minimum must revert");
        assertTrue(
            _containsSelector(revertData, SlippageCheck.MinimumAmountInsufficient.selector),
            "PositionManager must enforce the caller-supplied minimum"
        );
    }

    function testOwnerCannotRescueNftWhileUnpaused() public {
        uint256 tokenId = _mintPosition(-300, 300);
        IERC721Owner(address(positionManager)).transferFrom(address(this), address(manager), tokenId);

        vm.expectRevert(MandateManager.ContractNotPaused.selector);

        manager.rescuePositionNFT(tokenId, makeAddr("recipient"));
    }
}

