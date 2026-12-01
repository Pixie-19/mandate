// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {MandateManager} from "../src/MandateManager.sol";

import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";


contract MockApprovalToken {
    bool public shouldSucceed = true;
    address public lastSpender;
    uint256 public lastAmount;

    function setApprovalResult(bool success) external {
        shouldSucceed = success;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        if (!shouldSucceed) return false;

        lastSpender = spender;
        lastAmount = amount;

        return true;
    }
}

contract MockPermit2ForManagerTest {
    address public lastToken;
    address public lastSpender;
    uint160 public lastAmount;
    uint48 public lastExpiration;
    uint256 public approveCalls;

    function approve(
        address token,
        address spender,
        uint160 amount,
        uint48 expiration
    ) external {
        lastToken = token;
        lastSpender = spender;
        lastAmount = amount;
        lastExpiration = expiration;
        approveCalls++;
    }
}

contract MandateManagerTest is Test {
    MandateManager manager;

    address owner = address(this);
    address curator = makeAddr("curator");
    address newCurator = makeAddr("newCurator");
    address attacker = makeAddr("attacker");

    int24 constant MIN_TICK = -600;
    int24 constant MAX_TICK = 600;

    function setUp() public {
        manager = new MandateManager(curator, MIN_TICK, MAX_TICK);
    }

    function testInitialConfiguration() public view {
        assertEq(manager.owner(), owner);
        assertEq(manager.curator(), curator);
        assertEq(manager.minTick(), MIN_TICK);
        assertEq(manager.maxTick(), MAX_TICK);
        assertFalse(manager.paused());
    }

    function testOwnerCanUpdateCurator() public {
        manager.updateCurator(newCurator);

        assertEq(manager.curator(), newCurator);
    }

    function testNonOwnerCannotUpdateCurator() public {
        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.updateCurator(newCurator);
    }

    function testOwnerCanUpdateTickBounds() public {
        manager.updateTickBounds(-1200, 1200);

        assertEq(manager.minTick(), -1200);
        assertEq(manager.maxTick(), 1200);
    }

    function testInvalidTickBoundsAreRejected() public {
        vm.expectRevert(MandateManager.InvalidTickBounds.selector);

        manager.updateTickBounds(600, -600);
    }

    function testOwnerCanPauseAndUnpause() public {
        manager.setPaused(true);
        assertTrue(manager.paused());

        manager.setPaused(false);
        assertFalse(manager.paused());
    }

    function testTickRangeValidation() public view {
        assertTrue(manager.isTickRangeAllowed(-300, 300));
        assertTrue(manager.isTickRangeAllowed(-600, 600));
        assertFalse(manager.isTickRangeAllowed(-900, 300));
        assertFalse(manager.isTickRangeAllowed(-300, 900));
    }


    function testNonOwnerCannotPause() public {
        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.setPaused(true);
    }

    function testNonOwnerCannotUpdateTickBounds() public {
        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.updateTickBounds(-1200, 1200);
    }

    function testZeroAddressCannotBecomeCurator() public {
        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.updateCurator(address(0));
    }

    function testNonOwnerCannotConfigurePositionInfrastructure() public {
        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.configurePositionInfrastructure(
            IPermit2(makeAddr("permit2")),
            IPositionManager(makeAddr("positionManager"))
        );
    }


    function testOwnerCanConfigurePositionInfrastructure() public {
        IPermit2 mockPermit2 = IPermit2(makeAddr("permit2"));
        IPositionManager mockPositionManager = IPositionManager(makeAddr("positionManager"));

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager);

        assertTrue(manager.positionInfrastructureConfigured());
        assertEq(address(manager.permit2()), address(mockPermit2));
        assertEq(address(manager.positionManager()), address(mockPositionManager));
    }

    function testCannotConfigureZeroAddressInfrastructure() public {
        IPermit2 mockPermit2 = IPermit2(makeAddr("permit2"));

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.configurePositionInfrastructure(
            mockPermit2,
            IPositionManager(address(0))
        );
    }

    function testCannotConfigureInfrastructureTwice() public {
        IPermit2 mockPermit2 = IPermit2(makeAddr("permit2"));
        IPositionManager mockPositionManager = IPositionManager(makeAddr("positionManager"));

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager);

        vm.expectRevert(MandateManager.InfrastructureAlreadyConfigured.selector);

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager);
    }


    function _configureMockInfrastructure()
        internal
        returns (MockPermit2ForManagerTest mockPermit2)
    {
        mockPermit2 = new MockPermit2ForManagerTest();

        manager.configurePositionInfrastructure(
            IPermit2(address(mockPermit2)),
            IPositionManager(makeAddr("positionManager"))
        );
    }

    function testApproveTokenRequiresConfiguredInfrastructure() public {
        MockApprovalToken token = new MockApprovalToken();

        vm.expectRevert(MandateManager.InfrastructureNotConfigured.selector);

        manager.approveToken(address(token));
    }

    function testCannotApproveZeroAddressToken() public {
        _configureMockInfrastructure();

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.approveToken(address(0));
    }

    function testNonOwnerCannotApproveToken() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();

        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.approveToken(address(token));
    }

    function testOwnerCanApproveToken() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();

        manager.approveToken(address(token));

        assertTrue(manager.tokenApproved(address(token)));

        assertEq(token.lastSpender(), address(mockPermit2));
        assertEq(token.lastAmount(), type(uint256).max);

        assertEq(mockPermit2.lastToken(), address(token));
        assertEq(mockPermit2.lastSpender(), address(manager.positionManager()));
        assertEq(uint256(mockPermit2.lastAmount()), type(uint160).max);
        assertEq(uint256(mockPermit2.lastExpiration()), type(uint48).max);
        assertEq(mockPermit2.approveCalls(), 1);
    }

    function testCannotApproveSameTokenTwice() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();

        manager.approveToken(address(token));

        vm.expectRevert(
            abi.encodeWithSelector(
                MandateManager.TokenAlreadyApproved.selector,
                address(token)
            )
        );

        manager.approveToken(address(token));
    }

    function testTokenApprovalFailureReverts() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();
        token.setApprovalResult(false);

        vm.expectRevert(
            abi.encodeWithSelector(
                MandateManager.TokenApprovalFailed.selector,
                address(token)
            )
        );

        manager.approveToken(address(token));

        assertFalse(manager.tokenApproved(address(token)));
    }
}
