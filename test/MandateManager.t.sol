// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {MandateManager} from "../src/MandateManager.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";

contract MockApprovalToken {
    bool public shouldSucceed = true;
    bool public omitReturnData;
    bool public revertOnApprove;
    bool public requireZeroAllowance;
    address public lastSpender;
    uint256 public lastAmount;
    mapping(address => uint256) public allowance;

    function setApprovalResult(bool success) external {
        shouldSucceed = success;
    }

    function setOmitReturnData(bool omit) external {
        omitReturnData = omit;
    }

    function setRevertOnApprove(bool shouldRevert) external {
        revertOnApprove = shouldRevert;
    }

    function setRequireZeroAllowance(bool required) external {
        requireZeroAllowance = required;
    }

    function setAllowance(address spender, uint256 amount) external {
        allowance[spender] = amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        if (revertOnApprove) revert("approve failed");

        // Some tokens reject a change away from a nonzero allowance.
        if (requireZeroAllowance && allowance[spender] != 0 && amount != 0) {
            return false;
        }

        if (!shouldSucceed) return false;

        allowance[spender] = amount;
        lastSpender = spender;
        lastAmount = amount;

        if (omitReturnData) {
            assembly {
                return(0, 0)
            }
        }

        return true;
    }
}

// A stand-in for MandateHook. It only needs the manager getter used during configuration.
contract MockMandateHook {
    address public immutable mandateManager;

    constructor(address manager) {
        mandateManager = manager;
    }
}

contract MockRescueToken {
    mapping(address => uint256) public balanceOf;
    bool public transferReturnsFalse;
    bool public omitReturnData;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function setTransferReturnsFalse(bool shouldFail) external {
        transferReturnsFalse = shouldFail;
    }

    function setOmitReturnData(bool omit) external {
        omitReturnData = omit;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");

        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;

        if (omitReturnData) {
            assembly {
                return(0, 0)
            }
        }

        return !transferReturnsFalse;
    }
}

contract MockPermit2ForManagerTest {
    error Permit2ApproveFailed();

    bool public revertOnApprove;
    address public lastToken;
    address public lastSpender;
    uint160 public lastAmount;
    uint48 public lastExpiration;
    uint256 public approveCalls;

    mapping(address token => mapping(address spender => uint160 amount)) public allowedAmount;
    mapping(address token => mapping(address spender => uint48 expiration)) public allowedExpiration;

    function setRevertOnApprove(bool shouldRevert) external {
        revertOnApprove = shouldRevert;
    }

    function approve(address token, address spender, uint160 amount, uint48 expiration) external {
        if (revertOnApprove) revert Permit2ApproveFailed();

        lastToken = token;
        lastSpender = spender;
        lastAmount = amount;
        lastExpiration = expiration;
        allowedAmount[token][spender] = amount;
        allowedExpiration[token][spender] = expiration;
        approveCalls++;
    }
}

// A stand-in with contract code, for tests that only need an address that is not an externally owned account.
contract MockPositionManagerForManagerTest {
    function poolManager() external pure returns (address) {
        return address(0);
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

    IHooks validHook;

    function setUp() public {
        manager = new MandateManager(curator, MIN_TICK, MAX_TICK);
        validHook = IHooks(address(new MockMandateHook(address(manager))));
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

    function testUpdateTickBoundsRevertsWhilePaused() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.ContractPaused.selector);

        manager.updateTickBounds(-1200, 1200);

        assertEq(manager.minTick(), MIN_TICK);
        assertEq(manager.maxTick(), MAX_TICK);
    }

    function testUpdateTickBoundsSucceedsAfterUnpause() public {
        manager.setPaused(true);
        manager.setPaused(false);

        manager.updateTickBounds(-1200, 1200);

        assertEq(manager.minTick(), -1200);
        assertEq(manager.maxTick(), 1200);
    }

    function testUpdateCuratorSucceedsWhilePaused() public {
        manager.setPaused(true);

        manager.updateCurator(newCurator);

        assertEq(manager.curator(), newCurator);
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
            IPermit2(makeAddr("permit2")), IPositionManager(makeAddr("positionManager")), validHook
        );
    }

    function testOwnerCanConfigurePositionInfrastructure() public {
        IPermit2 mockPermit2 = _deployedPermit2();
        IPositionManager mockPositionManager = _deployedPositionManager();

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager, validHook);

        assertTrue(manager.positionInfrastructureConfigured());
        assertEq(address(manager.permit2()), address(mockPermit2));
        assertEq(address(manager.positionManager()), address(mockPositionManager));
        assertEq(address(manager.mandateHook()), address(validHook));
    }

    function testCannotConfigureZeroAddressInfrastructure() public {
        IPermit2 mockPermit2 = IPermit2(makeAddr("permit2"));

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.configurePositionInfrastructure(mockPermit2, IPositionManager(address(0)), validHook);
    }

    function testCannotConfigureEoaAsPermit2() public {
        address eoaPermit2 = makeAddr("eoaPermit2");
        assertEq(eoaPermit2.code.length, 0);
        // Deploy before expectRevert, because a deployment would consume the expected revert.
        IPositionManager realPositionManager = _deployedPositionManager();

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AddressHasNoCode.selector, eoaPermit2));

        manager.configurePositionInfrastructure(IPermit2(eoaPermit2), realPositionManager, validHook);

        // A rejected configuration changes nothing, so a correct one can still be made.
        assertFalse(manager.positionInfrastructureConfigured());
        assertEq(address(manager.permit2()), address(0));
        assertEq(address(manager.positionManager()), address(0));
        assertEq(address(manager.mandateHook()), address(0));

        manager.configurePositionInfrastructure(_deployedPermit2(), _deployedPositionManager(), validHook);
        assertTrue(manager.positionInfrastructureConfigured());
    }

    function testCannotConfigureEoaAsPositionManager() public {
        address eoaPositionManager = makeAddr("eoaPositionManager");
        assertEq(eoaPositionManager.code.length, 0);
        // Deploy before expectRevert, because a deployment would consume the expected revert.
        IPermit2 realPermit2 = _deployedPermit2();

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AddressHasNoCode.selector, eoaPositionManager));

        manager.configurePositionInfrastructure(realPermit2, IPositionManager(eoaPositionManager), validHook);

        assertFalse(manager.positionInfrastructureConfigured());
        assertEq(address(manager.permit2()), address(0));
        assertEq(address(manager.positionManager()), address(0));
        assertEq(address(manager.mandateHook()), address(0));

        manager.configurePositionInfrastructure(_deployedPermit2(), _deployedPositionManager(), validHook);
        assertTrue(manager.positionInfrastructureConfigured());
    }

    function testCannotConfigureZeroHook() public {
        vm.expectRevert(MandateManager.InvalidHook.selector);

        manager.configurePositionInfrastructure(
            IPermit2(makeAddr("permit2")), IPositionManager(makeAddr("positionManager")), IHooks(address(0))
        );
    }

    function testCannotConfigureHookForDifferentManager() public {
        IHooks otherManagerHook = IHooks(address(new MockMandateHook(makeAddr("otherManager"))));

        vm.expectRevert(MandateManager.InvalidHook.selector);

        manager.configurePositionInfrastructure(
            IPermit2(makeAddr("permit2")), IPositionManager(makeAddr("positionManager")), otherManagerHook
        );
    }

    function testCannotConfigureHookThatIsNotAContract() public {
        vm.expectRevert(MandateManager.InvalidHook.selector);

        manager.configurePositionInfrastructure(
            IPermit2(makeAddr("permit2")),
            IPositionManager(makeAddr("positionManager")),
            IHooks(makeAddr("emptyAccount"))
        );
    }

    function testCannotConfigureInfrastructureTwice() public {
        IPermit2 mockPermit2 = _deployedPermit2();
        IPositionManager mockPositionManager = _deployedPositionManager();

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager, validHook);

        vm.expectRevert(MandateManager.InfrastructureAlreadyConfigured.selector);

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager, validHook);
    }

    function testConfigureInfrastructureSucceedsWhilePaused() public {
        IPermit2 mockPermit2 = _deployedPermit2();
        IPositionManager mockPositionManager = _deployedPositionManager();

        manager.setPaused(true);

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager, validHook);

        assertTrue(manager.positionInfrastructureConfigured());
        assertEq(address(manager.permit2()), address(mockPermit2));
        assertEq(address(manager.positionManager()), address(mockPositionManager));
        assertEq(address(manager.mandateHook()), address(validHook));

        vm.expectRevert(MandateManager.InfrastructureAlreadyConfigured.selector);

        manager.configurePositionInfrastructure(mockPermit2, mockPositionManager, validHook);
    }

    function _configureMockInfrastructure() internal returns (MockPermit2ForManagerTest mockPermit2) {
        mockPermit2 = new MockPermit2ForManagerTest();

        manager.configurePositionInfrastructure(IPermit2(address(mockPermit2)), _deployedPositionManager(), validHook);
    }

    function _deployedPermit2() internal returns (IPermit2) {
        return IPermit2(address(new MockPermit2ForManagerTest()));
    }

    function _deployedPositionManager() internal returns (IPositionManager) {
        return IPositionManager(address(new MockPositionManagerForManagerTest()));
    }

    function _validExpiration() internal view returns (uint48) {
        return uint48(block.timestamp + 7 days);
    }

    function testApproveTokenRequiresConfiguredInfrastructure() public {
        MockApprovalToken token = new MockApprovalToken();

        vm.expectRevert(MandateManager.InfrastructureNotConfigured.selector);

        manager.approveToken(address(token), _validExpiration());
    }

    function testCannotApproveZeroAddressToken() public {
        _configureMockInfrastructure();

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.approveToken(address(0), _validExpiration());
    }

    function testCannotApproveEoaAsToken() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        address eoaToken = makeAddr("eoaToken");
        assertEq(eoaToken.code.length, 0);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AddressHasNoCode.selector, eoaToken));

        manager.approveToken(eoaToken, _validExpiration());

        // Nothing was recorded, and Permit2 was never asked to approve anything.
        assertFalse(manager.tokenApproved(eoaToken));
        assertEq(mockPermit2.approveCalls(), 0);
    }

    function testNonOwnerCannotApproveToken() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();

        vm.prank(attacker);
        vm.expectRevert(MandateManager.NotOwner.selector);

        manager.approveToken(address(token), _validExpiration());
    }

    function testApproveTokenRevertsWhilePaused() public {
        _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();

        manager.setPaused(true);

        vm.expectRevert(MandateManager.ContractPaused.selector);

        manager.approveToken(address(token), _validExpiration());

        assertFalse(manager.tokenApproved(address(token)));
    }

    function testApproveTokenSucceedsAfterUnpause() public {
        _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();

        manager.setPaused(true);
        manager.setPaused(false);

        manager.approveToken(address(token), _validExpiration());

        assertTrue(manager.tokenApproved(address(token)));
    }

    function testRevokeTokenApprovalSucceedsWhilePaused() public {
        _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();

        manager.approveToken(address(token), _validExpiration());
        manager.setPaused(true);

        manager.revokeTokenApproval(address(token));

        assertFalse(manager.tokenApproved(address(token)));
    }

    function testOwnerCanApproveToken() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        uint48 expiration = _validExpiration();

        manager.approveToken(address(token), expiration);

        assertTrue(manager.tokenApproved(address(token)));

        assertEq(token.lastSpender(), address(mockPermit2));
        assertEq(token.lastAmount(), type(uint256).max);
        assertEq(token.allowance(address(mockPermit2)), type(uint256).max);

        assertEq(mockPermit2.lastToken(), address(token));
        assertEq(mockPermit2.lastSpender(), address(manager.positionManager()));
        assertEq(uint256(mockPermit2.lastAmount()), type(uint160).max);
        assertEq(uint256(mockPermit2.lastExpiration()), uint256(expiration));
        assertEq(mockPermit2.approveCalls(), 1);
    }

    function testPermit2ApprovalFailureRollsBackERC20Approval() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        mockPermit2.setRevertOnApprove(true);

        // The ERC-20 approval to Permit2 happens first. When Permit2 then reverts, the whole call is undone.
        vm.expectRevert(MockPermit2ForManagerTest.Permit2ApproveFailed.selector);

        manager.approveToken(address(token), _validExpiration());

        assertEq(token.allowance(address(mockPermit2)), 0);
        assertFalse(manager.tokenApproved(address(token)));
    }

    function testCannotApproveSameTokenTwice() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();

        manager.approveToken(address(token), _validExpiration());

        vm.expectRevert(abi.encodeWithSelector(MandateManager.TokenAlreadyApproved.selector, address(token)));

        manager.approveToken(address(token), _validExpiration());
    }

    function testTokenApprovalFailureReverts() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();
        token.setApprovalResult(false);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.TokenApprovalFailed.selector, address(token)));

        manager.approveToken(address(token), _validExpiration());

        assertFalse(manager.tokenApproved(address(token)));
    }

    function testApproveAcceptsTokenThatReturnsNoData() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        token.setOmitReturnData(true);

        manager.approveToken(address(token), _validExpiration());

        assertTrue(manager.tokenApproved(address(token)));
        assertEq(token.allowance(address(mockPermit2)), type(uint256).max);
    }

    function testRevertingTokenApprovalReverts() public {
        _configureMockInfrastructure();

        MockApprovalToken token = new MockApprovalToken();
        token.setRevertOnApprove(true);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.TokenApprovalFailed.selector, address(token)));

        manager.approveToken(address(token), _validExpiration());

        assertFalse(manager.tokenApproved(address(token)));
    }

    function testApproveClearsNonzeroAllowanceBeforeReplacingIt() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        token.setRequireZeroAllowance(true);
        token.setAllowance(address(mockPermit2), 1);

        manager.approveToken(address(token), _validExpiration());

        assertEq(token.allowance(address(mockPermit2)), type(uint256).max);
        assertTrue(manager.tokenApproved(address(token)));
    }

    function testInvalidPermitExpirationIsRejected() public {
        _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();

        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidPermitExpiration.selector, uint48(0)));
        manager.approveToken(address(token), 0);

        vm.expectRevert(
            abi.encodeWithSelector(MandateManager.InvalidPermitExpiration.selector, uint48(block.timestamp))
        );
        manager.approveToken(address(token), uint48(block.timestamp));

        vm.warp(1000);
        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidPermitExpiration.selector, uint48(999)));
        manager.approveToken(address(token), 999);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.InvalidPermitExpiration.selector, type(uint48).max));
        manager.approveToken(address(token), type(uint48).max);

        assertFalse(manager.tokenApproved(address(token)));
    }

    function testOwnerCanRevokeAndApproveAgain() public {
        MockPermit2ForManagerTest mockPermit2 = _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        uint48 expiration = _validExpiration();

        manager.approveToken(address(token), expiration);

        assertEq(token.allowance(address(mockPermit2)), type(uint256).max);
        assertEq(
            uint256(mockPermit2.allowedAmount(address(token), address(manager.positionManager()))),
            uint256(type(uint160).max)
        );
        assertEq(
            uint256(mockPermit2.allowedExpiration(address(token), address(manager.positionManager()))),
            uint256(expiration)
        );

        manager.revokeTokenApproval(address(token));

        assertEq(token.allowance(address(mockPermit2)), 0);
        assertEq(mockPermit2.allowedAmount(address(token), address(manager.positionManager())), 0);
        assertFalse(manager.tokenApproved(address(token)));

        uint48 renewedExpiration = uint48(block.timestamp + 3 days);
        manager.approveToken(address(token), renewedExpiration);

        assertTrue(manager.tokenApproved(address(token)));
        assertEq(token.allowance(address(mockPermit2)), type(uint256).max);
        assertEq(
            uint256(mockPermit2.allowedAmount(address(token), address(manager.positionManager()))),
            uint256(type(uint160).max)
        );
        assertEq(
            uint256(mockPermit2.allowedExpiration(address(token), address(manager.positionManager()))),
            uint256(renewedExpiration)
        );
    }

    function testNonOwnerCannotRevokeTokenApproval() public {
        _configureMockInfrastructure();
        MockApprovalToken token = new MockApprovalToken();
        manager.approveToken(address(token), _validExpiration());

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(curator);
        manager.revokeTokenApproval(address(token));

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(attacker);
        manager.revokeTokenApproval(address(token));

        assertTrue(manager.tokenApproved(address(token)));
    }

    function testOwnerCanRescueTokensWhilePaused() public {
        MockRescueToken token = new MockRescueToken();
        address recipient = makeAddr("recipient");
        uint256 amount = 25 ether;

        token.mint(address(manager), 100 ether);
        manager.setPaused(true);

        vm.expectEmit(true, true, false, true, address(manager));
        emit MandateManager.TokensRescued(address(token), recipient, amount);

        manager.rescueERC20(address(token), recipient, amount);

        assertEq(token.balanceOf(recipient), amount);
        assertEq(token.balanceOf(address(manager)), 75 ether);
    }

    function testOwnerCanRescueTokenThatReturnsNoData() public {
        MockRescueToken token = new MockRescueToken();
        address recipient = makeAddr("recipient");

        token.mint(address(manager), 10 ether);
        token.setOmitReturnData(true);
        manager.setPaused(true);

        manager.rescueERC20(address(token), recipient, 4 ether);

        assertEq(token.balanceOf(recipient), 4 ether);
        assertEq(token.balanceOf(address(manager)), 6 ether);
    }

    function testOwnerCannotRescueTokensWhileUnpaused() public {
        MockRescueToken token = new MockRescueToken();
        token.mint(address(manager), 10 ether);

        vm.expectRevert(MandateManager.ContractNotPaused.selector);

        manager.rescueERC20(address(token), makeAddr("recipient"), 1 ether);
    }

    function testCuratorCannotRescueTokens() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(curator);

        manager.rescueERC20(makeAddr("token"), makeAddr("recipient"), 1 ether);
    }

    function testUnauthorizedAccountCannotRescueTokens() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.NotOwner.selector);
        vm.prank(attacker);

        manager.rescueERC20(makeAddr("token"), makeAddr("recipient"), 1 ether);
    }

    function testRescueRejectsZeroTokenAddress() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.rescueERC20(address(0), makeAddr("recipient"), 1 ether);
    }

    function testCannotRescueEoaAsToken() public {
        address eoaToken = makeAddr("eoaToken");
        assertEq(eoaToken.code.length, 0);

        manager.setPaused(true);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.AddressHasNoCode.selector, eoaToken));

        manager.rescueERC20(eoaToken, makeAddr("recipient"), 1 ether);
    }

    function testRescueRejectsZeroRecipient() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.InvalidAddress.selector);

        manager.rescueERC20(makeAddr("token"), address(0), 1 ether);
    }

    function testRescueRejectsZeroAmount() public {
        manager.setPaused(true);

        vm.expectRevert(MandateManager.InvalidAmount.selector);

        manager.rescueERC20(makeAddr("token"), makeAddr("recipient"), 0);
    }

    function testTokenTransferFailureReverts() public {
        MockRescueToken token = new MockRescueToken();
        token.mint(address(manager), 10 ether);
        token.setTransferReturnsFalse(true);
        manager.setPaused(true);

        vm.expectRevert(abi.encodeWithSelector(MandateManager.TokenTransferFailed.selector, address(token)));

        manager.rescueERC20(address(token), makeAddr("recipient"), 1 ether);

        assertEq(token.balanceOf(address(manager)), 10 ether);
        assertEq(token.balanceOf(makeAddr("recipient")), 0);
    }
}
