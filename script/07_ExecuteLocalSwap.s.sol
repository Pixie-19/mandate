// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

contract ExecuteLocalSwapScript is Script {
    function run() external {
        uint256 traderKey = vm.envUint("PRIVATE_KEY");
        address token0 = vm.envAddress("TOKEN0_ADDRESS");
        address token1 = vm.envAddress("TOKEN1_ADDRESS");
        address hook = vm.envAddress("MANDATE_HOOK_ADDRESS");
        address helper = vm.envAddress("SWAP_HELPER_ADDRESS");
        address poolManager = vm.envAddress("POOL_MANAGER_ADDRESS");

        require(token0 < token1, "Tokens are not sorted");
        require(helper.code.length > 0, "Swap helper has no code");

        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(token0),
            currency1: Currency.wrap(token1),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(hook)
        });

        SwapParams memory params = SwapParams({
            zeroForOne: true,
            amountSpecified: -int256(10_000_000_000_000_000),
            sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
        });

        PoolSwapTest.TestSettings memory settings =
            PoolSwapTest.TestSettings({
                takeClaims: false,
                settleUsingBurn: false
            });

        vm.startBroadcast(traderKey);

        PoolSwapTest(helper).swap(key, params, settings, bytes(""));

        vm.stopBroadcast();

        console2.log("Swap executed");
        console2.log("PoolManager", poolManager);
        console2.log("Swap helper", helper);
        console2.log("Token0 sold: 0.01 TK0");
        console2.log("Direction: TK0 -> TK1");
    }
}
