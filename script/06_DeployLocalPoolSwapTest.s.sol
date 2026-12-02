// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";

contract DeployLocalPoolSwapTest is Script {
    function run() external {
        address poolManager = vm.envAddress("POOL_MANAGER_ADDRESS");
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");

        require(poolManager.code.length > 0, "PoolManager has no code");

        vm.startBroadcast(deployerKey);
        PoolSwapTest swapHelper = new PoolSwapTest(IPoolManager(poolManager));
        vm.stopBroadcast();

        console2.log("PoolManager", poolManager);
        console2.log("PoolSwapTest", address(swapHelper));
    }
}
