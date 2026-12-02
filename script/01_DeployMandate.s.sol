// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";

import {MandateManager} from "../src/MandateManager.sol";
import {MandateHook, IMandateManager} from "../src/MandateHook.sol";

/// @notice Deploys MandateManager, mines and deploys MandateHook, then configures approvals.
///         Each run deploys a new manager. The hook address changes with that manager.
contract DeployMandateScript is Script {
    // CREATE2_FACTORY comes from forge-std Script. Foundry routes `new Contract{salt: ...}`
    // through that proxy during broadcast, and HookMiner uses the same deployer.

    struct Config {
        address curator;
        int24 minTick;
        int24 maxTick;
        address permit2;
        address positionManager;
        address poolManager;
        address token0;
        address token1;
        uint48 permitExpiration;
        uint256 deployerKey;
        address deployer;
    }

    function run() external {
        Config memory config = _loadConfig();
        MandateManager manager = _deployManager(config);
        MandateHook hook = _deployHookAndConfigure(config, manager);
        _requireConfigured(config, manager, hook);
        _log(config, manager, hook);
    }

    function _loadConfig() internal view returns (Config memory config) {
        config.curator = vm.envAddress("CURATOR");
        config.minTick = _envInt24("MIN_TICK");
        config.maxTick = _envInt24("MAX_TICK");
        config.permit2 = vm.envAddress("PERMIT2_ADDRESS");
        config.positionManager = vm.envAddress("POSITION_MANAGER_ADDRESS");
        config.token0 = vm.envAddress("TOKEN0_ADDRESS");
        config.token1 = vm.envAddress("TOKEN1_ADDRESS");

        uint256 expirationRaw = vm.envUint("PERMIT_EXPIRATION");
        require(expirationRaw <= type(uint48).max, "PERMIT_EXPIRATION exceeds uint48");
        require(expirationRaw != type(uint48).max, "PERMIT_EXPIRATION cannot be permanent");
        require(expirationRaw > block.timestamp, "PERMIT_EXPIRATION is not in the future");
        config.permitExpiration = uint48(expirationRaw);

        require(config.curator != address(0), "CURATOR is zero");
        require(config.permit2 != address(0), "PERMIT2_ADDRESS is zero");
        require(config.positionManager != address(0), "POSITION_MANAGER_ADDRESS is zero");
        require(config.token0 != address(0), "TOKEN0_ADDRESS is zero");
        require(config.token1 != address(0), "TOKEN1_ADDRESS is zero");
        require(config.token0 != config.token1, "TOKEN0_ADDRESS and TOKEN1_ADDRESS are the same");
        require(config.minTick < config.maxTick, "MIN_TICK must be less than MAX_TICK");

        require(config.permit2.code.length > 0, "Permit2 has no code");
        require(config.positionManager.code.length > 0, "PositionManager has no code");
        require(config.token0.code.length > 0, "TOKEN0 has no code");
        require(config.token1.code.length > 0, "TOKEN1 has no code");
        require(CREATE2_FACTORY.code.length > 0, "CREATE2 factory is not deployed");

        config.poolManager = _poolManager(config.positionManager);
        require(config.poolManager != address(0), "PositionManager PoolManager is zero");
        require(config.poolManager.code.length > 0, "PoolManager has no code");
        require(
            _permit2(config.positionManager) == config.permit2, "PositionManager Permit2 does not match PERMIT2_ADDRESS"
        );

        config.deployerKey = vm.envUint("PRIVATE_KEY");
        config.deployer = vm.addr(config.deployerKey);
    }

    function _deployManager(Config memory config) internal returns (MandateManager manager) {
        vm.startBroadcast(config.deployerKey);
        manager = new MandateManager(config.curator, config.minTick, config.maxTick);
        require(manager.owner() == config.deployer, "broadcaster is not the manager owner");
        vm.stopBroadcast();
    }

    function _deployHookAndConfigure(Config memory config, MandateManager manager) internal returns (MandateHook hook) {
        uint160 flags = uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        bytes memory constructorArgs = abi.encode(config.poolManager, address(manager));
        (address expectedHook, bytes32 salt) =
            HookMiner.find(CREATE2_FACTORY, flags, type(MandateHook).creationCode, constructorArgs);

        vm.startBroadcast(config.deployerKey);
        hook = new MandateHook{salt: salt}(IPoolManager(config.poolManager), IMandateManager(address(manager)));
        require(address(hook) == expectedHook, "hook address mismatch");
        require(address(hook.mandateManager()) == address(manager), "hook manager mismatch");
        require(address(hook.poolManager()) == config.poolManager, "hook PoolManager mismatch");
        _configure(config, manager, hook);
        vm.stopBroadcast();
    }

    function _configure(Config memory config, MandateManager manager, MandateHook hook) internal {
        manager.configurePositionInfrastructure(
            IPermit2(config.permit2), IPositionManager(config.positionManager), IHooks(address(hook))
        );
        manager.approveToken(config.token0, config.permitExpiration);
        manager.approveToken(config.token1, config.permitExpiration);
    }

    function _requireConfigured(Config memory config, MandateManager manager, MandateHook hook) internal view {
        require(manager.positionInfrastructureConfigured(), "infrastructure was not configured");
        require(address(manager.mandateHook()) == address(hook), "configured hook mismatch");
        require(address(manager.permit2()) == config.permit2, "configured Permit2 mismatch");
        require(address(manager.positionManager()) == config.positionManager, "configured PositionManager mismatch");
        require(manager.tokenApproved(config.token0), "TOKEN0 was not approved");
        require(manager.tokenApproved(config.token1), "TOKEN1 was not approved");
        require(manager.curator() == config.curator, "curator mismatch");
        require(manager.minTick() == config.minTick && manager.maxTick() == config.maxTick, "tick bounds mismatch");
        require(manager.owner() == config.deployer, "broadcaster is not authorized to configure");
    }

    function _log(Config memory config, MandateManager manager, MandateHook hook) internal pure {
        console2.log("Deployer and owner", config.deployer);
        console2.log("Curator", config.curator);
        console2.log("MandateManager", address(manager));
        console2.log("MandateHook", address(hook));
        console2.log("PoolManager", config.poolManager);
        console2.log("Permit2", config.permit2);
        console2.log("PositionManager", config.positionManager);
        console2.log("TOKEN0", config.token0);
        console2.log("TOKEN1", config.token1);
        console2.log("MIN_TICK", int256(config.minTick));
        console2.log("MAX_TICK", int256(config.maxTick));
        console2.log("PERMIT_EXPIRATION", uint256(config.permitExpiration));
    }

    function _envInt24(string memory key) internal view returns (int24 value) {
        int256 raw = vm.envInt(key);
        require(raw >= type(int24).min && raw <= type(int24).max, "tick does not fit in int24");
        return int24(raw);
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
}
