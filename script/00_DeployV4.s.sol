// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {Permit2Deployer} from "hookmate/artifacts/Permit2.sol";
import {V4PoolManagerDeployer} from "hookmate/artifacts/V4PoolManager.sol";
import {V4PositionManagerDeployer} from "hookmate/artifacts/V4PositionManager.sol";

/// @notice Fresh-chain deployment of Permit2, PoolManager, and PositionManager.
///         Rerunning the script reuses a contract when the same CREATE2 address already has code.
///         PositionManager stores the Permit2 address it is constructed with. It does not require
///         the canonical Permit2 address, so this script deploys the hookmate Permit2 bytecode.
contract DeployV4Script is Script {
    // Distinct salts keep the three deployments stable across reruns.
    // CREATE2_FACTORY is the deterministic proxy provided by forge-std Script.
    // Anvil includes that proxy by default.
    bytes32 internal constant PERMIT2_SALT = bytes32(uint256(1));
    bytes32 internal constant POOL_MANAGER_SALT = bytes32(uint256(2));
    bytes32 internal constant POSITION_MANAGER_SALT = bytes32(uint256(3));

    // Same local PositionManager arguments as test/utils/Deployers.sol.
    uint256 internal constant UNSUBSCRIBE_GAS_LIMIT = 300_000;

    function run() external {
        require(CREATE2_FACTORY.code.length > 0, "CREATE2 factory is not deployed");

        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        vm.startBroadcast(deployerKey);
        address permit2 = _deploy("Permit2", Permit2Deployer.initcode(), PERMIT2_SALT);
        address poolManager = _deploy(
            "PoolManager", abi.encodePacked(V4PoolManagerDeployer.initcode(), abi.encode(deployer)), POOL_MANAGER_SALT
        );
        address positionManager = _deploy(
            "PositionManager",
            abi.encodePacked(
                V4PositionManagerDeployer.initcode(),
                abi.encode(poolManager, permit2, UNSUBSCRIBE_GAS_LIMIT, address(0), address(0))
            ),
            POSITION_MANAGER_SALT
        );
        vm.stopBroadcast();

        require(_poolManager(positionManager) == poolManager, "PositionManager PoolManager mismatch");
        require(_permit2(positionManager) == permit2, "PositionManager Permit2 mismatch");
        require(_owner(poolManager) == deployer, "broadcaster is not the PoolManager owner");

        console2.log("Deployer", deployer);
        console2.log("Permit2", permit2);
        console2.log("PoolManager", poolManager);
        console2.log("PositionManager", positionManager);
        console2.log("PositionManager unsubscribe gas", UNSUBSCRIBE_GAS_LIMIT);
        console2.log("Position descriptor", address(0));
        console2.log("WETH", address(0));
    }

    function _deploy(string memory name, bytes memory initcode, bytes32 salt) internal returns (address deployed) {
        deployed = vm.computeCreate2Address(salt, keccak256(initcode), CREATE2_FACTORY);

        if (deployed.code.length > 0) {
            console2.log("Reusing", name);
            console2.log(deployed);
            return deployed;
        }

        (bool success, bytes memory returndata) = CREATE2_FACTORY.call(abi.encodePacked(salt, initcode));
        require(success, string.concat(name, " CREATE2 deployment failed"));
        require(deployed.code.length > 0, string.concat(name, " CREATE2 deployment produced no code"));

        if (returndata.length >= 32) {
            address returned = address(uint160(uint256(bytes32(returndata))));
            require(returned == deployed, "CREATE2 address mismatch");
        }
    }

    function _poolManager(address positionManager) internal view returns (address) {
        (bool success, bytes memory data) = positionManager.staticcall(abi.encodeWithSignature("poolManager()"));
        require(success && data.length >= 32, "poolManager() call failed");
        return abi.decode(data, (address));
    }

    function _permit2(address positionManager) internal view returns (address) {
        (bool success, bytes memory data) = positionManager.staticcall(abi.encodeWithSignature("permit2()"));
        require(success && data.length >= 32, "permit2() call failed");
        return abi.decode(data, (address));
    }

    function _owner(address poolManager) internal view returns (address) {
        (bool success, bytes memory data) = poolManager.staticcall(abi.encodeWithSignature("owner()"));
        require(success && data.length >= 32, "owner() call failed");
        return abi.decode(data, (address));
    }
}
