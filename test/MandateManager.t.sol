// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {MandateManager} from "../src/MandateManager.sol";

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
}
