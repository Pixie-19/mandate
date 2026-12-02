// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";

import {MandateManager} from "../src/MandateManager.sol";

interface IPositionOwner {
    function ownerOf(uint256 tokenId) external view returns (address);
}

interface IBalanceOf {
    function balanceOf(address account) external view returns (uint256);
}

/// @notice Decreases liquidity or collects fees on an existing Mandate position.
/// @dev The curator signs one transaction. The script calls MandateManager and leaves PositionManager
///      to the manager. `decrease` removes liquidity. `collect` asks the manager to take accrued fees.
///      A zero-fee local pool can succeed and still leave both token balances unchanged.
contract ManageMandatePositionScript is Script {
    bytes32 internal constant DECREASE_ACTION = keccak256("decrease");
    bytes32 internal constant COLLECT_ACTION = keccak256("collect");

    struct Config {
        uint256 curatorKey;
        address curator;
        MandateManager manager;
        IPositionManager positionManager;
        uint256 tokenId;
        uint256 deadline;
        bool decrease;
        uint128 liquidityToRemove;
        address token0;
        address token1;
    }

    function run() external {
        Config memory config = _loadConfig();
        _requireRegisteredPosition(config);

        uint128 liquidityBefore = config.positionManager.getPositionLiquidity(config.tokenId);
        console2.log("Position liquidity before", uint256(liquidityBefore));
        console2.log("Token0", config.token0);
        console2.log("Token1", config.token1);

        if (config.decrease) {
            _decrease(config, liquidityBefore);
        } else {
            _collect(config, liquidityBefore);
        }
    }

    function _loadConfig() internal view returns (Config memory config) {
        config.manager = MandateManager(vm.envAddress("MANDATE_MANAGER_ADDRESS"));
        config.tokenId = vm.envUint("POSITION_TOKEN_ID");
        config.deadline = vm.envUint("DEADLINE");
        config.curatorKey = vm.envUint("PRIVATE_KEY_CURATOR");
        config.curator = vm.addr(config.curatorKey);

        bytes32 action = keccak256(bytes(vm.envString("ACTION")));
        if (action == DECREASE_ACTION) {
            config.decrease = true;
        } else if (action == COLLECT_ACTION) {
            config.decrease = false;
        } else {
            revert("ACTION must be decrease or collect");
        }

        require(address(config.manager) != address(0), "MANDATE_MANAGER_ADDRESS is zero");
        require(address(config.manager).code.length > 0, "MandateManager has no code");
        require(config.tokenId != 0, "POSITION_TOKEN_ID is zero");
        require(config.deadline > block.timestamp, "DEADLINE is not in the future");
        require(config.curator == config.manager.curator(), "PRIVATE_KEY_CURATOR is not the configured curator");
        require(config.manager.positionInfrastructureConfigured(), "infrastructure is not configured");

        config.positionManager = config.manager.positionManager();
        require(address(config.positionManager) != address(0), "PositionManager is zero");
        require(address(config.positionManager).code.length > 0, "PositionManager has no code");

        if (config.decrease) {
            uint256 liquidityRaw = vm.envUint("LIQUIDITY_TO_REMOVE");
            require(liquidityRaw != 0, "LIQUIDITY_TO_REMOVE is zero");
            require(liquidityRaw <= type(uint128).max, "LIQUIDITY_TO_REMOVE exceeds uint128");
            config.liquidityToRemove = uint128(liquidityRaw);
        }
    }

    function _requireRegisteredPosition(Config memory config) internal view {
        require(config.manager.isMandatePosition(config.tokenId), "token is not a Mandate position");
        require(
            IPositionOwner(address(config.positionManager)).ownerOf(config.tokenId) == address(config.manager),
            "ownerOf(tokenId) is not MandateManager"
        );

        (PoolKey memory key,) = config.positionManager.getPoolAndPositionInfo(config.tokenId);
        require(address(key.hooks) == address(config.manager.mandateHook()), "position pool does not use MandateHook");
        require(address(key.hooks).code.length > 0, "position hook has no code");

        config.token0 = Currency.unwrap(key.currency0);
        config.token1 = Currency.unwrap(key.currency1);
        require(config.token0 != address(0) && config.token1 != address(0), "native ETH is not a supported currency");
        require(config.token0.code.length > 0 && config.token1.code.length > 0, "position token has no code");
    }

    function _decrease(Config memory config, uint128 liquidityBefore) internal {
        require(config.liquidityToRemove <= liquidityBefore, "LIQUIDITY_TO_REMOVE exceeds current liquidity");

        console2.log("Decreasing liquidity", uint256(config.liquidityToRemove));
        console2.log("Amount0 minimum", uint256(0));
        console2.log("Amount1 minimum", uint256(0));
        console2.log("Deadline", config.deadline);

        vm.startBroadcast(config.curatorKey);
        config.manager.decreasePosition(config.tokenId, config.liquidityToRemove, 0, 0, config.deadline);
        vm.stopBroadcast();

        uint128 liquidityAfter = config.positionManager.getPositionLiquidity(config.tokenId);
        require(
            liquidityAfter == liquidityBefore - config.liquidityToRemove,
            "position liquidity did not decrease by LIQUIDITY_TO_REMOVE"
        );

        console2.log("Position liquidity after", uint256(liquidityAfter));
        console2.log("Liquidity removed", uint256(liquidityBefore - liquidityAfter));
        console2.log("Curator", config.curator);
        console2.log("MandateManager", address(config.manager));
        console2.log("Token id", config.tokenId);
    }

    function _collect(Config memory config, uint128 liquidityBefore) internal {
        uint256 balance0Before = IBalanceOf(config.token0).balanceOf(address(config.manager));
        uint256 balance1Before = IBalanceOf(config.token1).balanceOf(address(config.manager));

        console2.log("Token0 balance before", balance0Before);
        console2.log("Token1 balance before", balance1Before);
        console2.log("Amount0 minimum", uint256(0));
        console2.log("Amount1 minimum", uint256(0));
        console2.log("Deadline", config.deadline);

        vm.startBroadcast(config.curatorKey);
        config.manager.collectPositionFees(config.tokenId, 0, 0, config.deadline);
        vm.stopBroadcast();

        uint256 balance0After = IBalanceOf(config.token0).balanceOf(address(config.manager));
        uint256 balance1After = IBalanceOf(config.token1).balanceOf(address(config.manager));
        uint128 liquidityAfter = config.positionManager.getPositionLiquidity(config.tokenId);

        console2.log("collectPositionFees transaction completed");
        console2.log("Token0 balance after", balance0After);
        console2.log("Token1 balance after", balance1After);
        console2.log("Position liquidity after", uint256(liquidityAfter));
        require(liquidityAfter == liquidityBefore, "fee collection changed position liquidity");

        bool received0 = balance0After > balance0Before;
        bool received1 = balance1After > balance1Before;
        if (received0) console2.log("Token0 received", balance0After - balance0Before);
        if (received1) console2.log("Token1 received", balance1After - balance1Before);
        if (received0 || received1) {
            console2.log("MandateManager received tokens from fee collection");
        } else {
            console2.log("No manager token balance increased, so this run does not show collected fees");
        }

        console2.log("Curator", config.curator);
        console2.log("MandateManager", address(config.manager));
        console2.log("Token id", config.tokenId);
    }
}
