// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";

import {console2} from "forge-std/Script.sol";
import {BaseScript} from "../base/BaseScript.sol";

/// @notice LEGACY COUNTER TEMPLATE. This is not Mandate stage 1.
///         It deploys v4 artifacts through the template Deployers helper.
///         Those addresses are not used by script/01_DeployMandate.s.sol.
///         Mandate stage 1 is script/00_DeployV4.s.sol:DeployV4Script.
contract DeployLocalV4 is BaseScript {
    function run() public {
        require(block.chainid == 31337, "Local deployment only");
        /**
         * Important:
         *
         * This script deploys the Uniswap V4 artifacts to local Anvil network.
         * That said, scripts in this repo will NOT automatically use these deployments,
         * unless you also change the addresses in the `Deployers.sol` file.
         *
         * You can override or modify the following functions with your own deployments:
         * - deployPoolManager()
         * - deployPositionManager()
         * - deployRouter()
         *
         * The template assumes one fixed Permit2 address.
         * Mandate does not. script/00_DeployV4.s.sol deploys Permit2
         * and logs that address for stage 2.
         */

        vm.startBroadcast();
        deployArtifacts();
        vm.stopBroadcast();

        console2.log("Deployed Permit2 at:", address(permit2));
        console2.log("Deployed V4PoolManager at:", address(poolManager));
        console2.log("Deployed V4PositionManager at:", address(positionManager));
        console2.log("Deployed V4SwapRouter at:", address(swapRouter));
    }
}
