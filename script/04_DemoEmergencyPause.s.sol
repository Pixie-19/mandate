// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {MandateManager} from "../src/MandateManager.sol";

/// @notice Pauses MandateManager and checks the pause policy without changing the position.
/// @dev The owner signs setPaused(true) when the manager is not already paused. The script then
///      leaves the manager paused. Probes are not broadcast.
///      createPosition, approveToken, decreasePosition, collectPositionFees, and revokeTokenApproval
///      start with nonReentrant, which writes storage before the function body. A staticcall dies on
///      that write and cannot reveal ContractPaused or a later error. Those probes are ordinary calls
///      outside broadcast. Each one is expected to revert, and the reverted frame keeps its storage
///      changes. updateTickBounds and updateCurator are staticcalls because their relevant checks
///      happen before any storage write.
contract DemoEmergencyPauseScript is Script {
    function run() external {
        MandateManager manager = MandateManager(vm.envAddress("MANDATE_MANAGER_ADDRESS"));
        uint256 ownerKey = vm.envUint("PRIVATE_KEY_OWNER");
        address owner = vm.addr(ownerKey);

        require(address(manager) != address(0), "MANDATE_MANAGER_ADDRESS is zero");
        require(address(manager).code.length > 0, "MandateManager has no code");
        require(owner == manager.owner(), "PRIVATE_KEY_OWNER is not the manager owner");

        address curator = manager.curator();
        int24 minTick = manager.minTick();
        int24 maxTick = manager.maxTick();
        bool alreadyPaused = manager.paused();

        console2.log("MandateManager", address(manager));
        console2.log("Owner", owner);
        console2.log("Curator", curator);
        console2.log("Min tick", int256(minTick));
        console2.log("Max tick", int256(maxTick));
        console2.log("Paused before", alreadyPaused);

        if (!alreadyPaused) {
            vm.startBroadcast(ownerKey);
            manager.setPaused(true);
            vm.stopBroadcast();
            console2.log("Broadcast setPaused(true)");
        } else {
            console2.log("Manager is already paused; setPaused was not sent");
        }

        require(manager.paused(), "manager is not paused after the pause step");
        console2.log("Paused after", manager.paused());

        _requireCreatePositionPaused(manager, curator);
        _requireTickBoundsPaused(manager, owner, minTick, maxTick);
        _requireApproveTokenPaused(manager, owner);
        _requireDecreaseNotBlockedByPause(manager, curator);
        _requireCollectNotBlockedByPause(manager, curator);
        _requireRevokeNotBlockedByPause(manager, owner);
        _requireUpdateCuratorNotBlockedByPause(manager, owner, curator);

        require(manager.paused(), "manager did not stay paused");
        require(manager.curator() == curator, "curator changed");
        require(manager.minTick() == minTick && manager.maxTick() == maxTick, "tick bounds changed");
        require(manager.owner() == owner, "owner changed");

        console2.log("Summary");
        console2.log("Paused state: verified true, and the manager stays paused");
        console2.log("createPosition: verified ContractPaused");
        console2.log("updateTickBounds: verified ContractPaused");
        console2.log("approveToken: verified ContractPaused");
        console2.log("decreasePosition: verified DeadlineExpired, not ContractPaused; liquidity was not changed");
        console2.log("collectPositionFees: verified DeadlineExpired, not ContractPaused; fees were not collected");
        console2.log("revokeTokenApproval: verified InvalidAddress, not ContractPaused; approvals were not changed");
        console2.log(
            "updateCurator: verified InvalidAddress by staticcall, not ContractPaused; curator was not changed"
        );
    }

    /// @dev onlyCurator reverts with ContractPaused before createPosition reads its arguments.
    function _requireCreatePositionPaused(MandateManager manager, address curator) internal {
        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(address(1)),
            currency1: Currency.wrap(address(2)),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(manager.mandateHook()))
        });

        vm.prank(curator);
        try manager.createPosition(key, 0, 60, 1, 1, 1, block.timestamp + 1 hours) returns (uint256) {
            revert("createPosition succeeded while paused");
        } catch (bytes memory reason) {
            _requireSelector(reason, MandateManager.ContractPaused.selector, "createPosition");
        }

        console2.log("Verified createPosition reverts with ContractPaused");
    }

    /// @dev The pause check is before the tick write, so a staticcall can return ContractPaused.
    function _requireTickBoundsPaused(MandateManager manager, address owner, int24 minTick, int24 maxTick) internal {
        vm.prank(owner);
        (bool ok, bytes memory reason) =
            address(manager).staticcall(abi.encodeCall(manager.updateTickBounds, (minTick, maxTick)));
        require(!ok, "updateTickBounds staticcall succeeded while paused");
        _requireSelector(reason, MandateManager.ContractPaused.selector, "updateTickBounds");
        require(manager.minTick() == minTick && manager.maxTick() == maxTick, "tick bounds changed");

        console2.log("Verified updateTickBounds reverts with ContractPaused");
    }

    /// @dev nonReentrant writes before the pause check, so this is a reverting call rather than a staticcall.
    ///      ContractPaused is before any allowance write. The reverted call does not approve a token.
    function _requireApproveTokenPaused(MandateManager manager, address owner) internal {
        vm.prank(owner);
        try manager.approveToken(address(0), uint48(block.timestamp + 1 days)) {
            revert("approveToken succeeded while paused");
        } catch (bytes memory reason) {
            _requireSelector(reason, MandateManager.ContractPaused.selector, "approveToken");
        }

        console2.log("Verified approveToken reverts with ContractPaused");
    }

    /// @dev The curator passes the sender check while paused. An expired deadline reverts before
    ///      PositionManager is called, so this probe does not remove liquidity.
    function _requireDecreaseNotBlockedByPause(MandateManager manager, address curator) internal {
        uint256 expired = block.timestamp;
        vm.prank(curator);
        try manager.decreasePosition(0, 1, 0, 0, expired) {
            revert("decreasePosition succeeded");
        } catch (bytes memory reason) {
            _requireSelector(reason, MandateManager.DeadlineExpired.selector, "decreasePosition");
        }

        console2.log("Verified decreasePosition reverts with DeadlineExpired, not ContractPaused");
    }

    /// @dev Same deadline gate as decreasePosition. The probe reverts before fee collection.
    function _requireCollectNotBlockedByPause(MandateManager manager, address curator) internal {
        uint256 expired = block.timestamp;
        vm.prank(curator);
        try manager.collectPositionFees(0, 0, 0, expired) {
            revert("collectPositionFees succeeded");
        } catch (bytes memory reason) {
            _requireSelector(reason, MandateManager.DeadlineExpired.selector, "collectPositionFees");
        }

        console2.log("Verified collectPositionFees reverts with DeadlineExpired, not ContractPaused");
    }

    /// @dev Revoke has no pause check. address(0) reverts with InvalidAddress before any allowance write.
    function _requireRevokeNotBlockedByPause(MandateManager manager, address owner) internal {
        vm.prank(owner);
        try manager.revokeTokenApproval(address(0)) {
            revert("revokeTokenApproval succeeded");
        } catch (bytes memory reason) {
            _requireSelector(reason, MandateManager.InvalidAddress.selector, "revokeTokenApproval");
        }

        console2.log("Verified revokeTokenApproval reverts with InvalidAddress, not ContractPaused");
    }

    /// @dev A staticcall with address(0) reaches InvalidAddress and does not assign the curator.
    ///      A staticcall with the current curator would fail on the storage write and return no selector.
    function _requireUpdateCuratorNotBlockedByPause(MandateManager manager, address owner, address curator) internal {
        vm.prank(owner);
        (bool ok, bytes memory reason) =
            address(manager).staticcall(abi.encodeCall(manager.updateCurator, (address(0))));
        require(!ok, "updateCurator staticcall succeeded");
        _requireSelector(reason, MandateManager.InvalidAddress.selector, "updateCurator");
        require(manager.curator() == curator, "curator changed");

        console2.log("Verified updateCurator staticcall reverts with InvalidAddress, not ContractPaused");
    }

    function _requireSelector(bytes memory reason, bytes4 expected, string memory label) internal pure {
        require(reason.length >= 4, string.concat(label, " revert had no selector"));

        bytes4 got;
        assembly {
            got := mload(add(reason, 32))
        }

        require(got == expected, string.concat(label, " revert selector did not match"));
    }
}
