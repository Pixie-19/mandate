
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@openzeppelin/uniswap-hooks/src/base/BaseHook.sol";

import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {
    IPoolManager,
    ModifyLiquidityParams
} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

interface IMandateManager {
    function isTickRangeAllowed(
        int24 tickLower,
        int24 tickUpper
    ) external view returns (bool);
}

contract MandateHook is BaseHook {
    IMandateManager public immutable mandateManager;

    error InvalidTickRange(int24 tickLower, int24 tickUpper);

    constructor(
        IPoolManager _poolManager,
        IMandateManager _mandateManager
    ) BaseHook(_poolManager) {
        mandateManager = _mandateManager;
    }

    function getHookPermissions()
        public
        pure
        override
        returns (Hooks.Permissions memory)
    {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: true,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: true,
            afterRemoveLiquidity: false,
            beforeSwap: false,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function _beforeAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata params,
        bytes calldata
    ) internal view override returns (bytes4) {
        bool allowed = mandateManager.isTickRangeAllowed(
            params.tickLower,
            params.tickUpper
        );

        if (!allowed) {
            revert InvalidTickRange(
                params.tickLower,
                params.tickUpper
            );
        }

        return BaseHook.beforeAddLiquidity.selector;
    }

    function _beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        bytes calldata
    ) internal pure override returns (bytes4) {
        // Always allow liquidity removal, even when paused.
        return BaseHook.beforeRemoveLiquidity.selector;
    }
}
