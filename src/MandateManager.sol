// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

interface IMandateERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IMandateERC721 {
    function ownerOf(uint256 tokenId) external view returns (address);
}

contract MandateManager {
    address public owner;
    address public curator;

    int24 public minTick;
    int24 public maxTick;

    bool public paused;

    IPermit2 public permit2;
    IPositionManager public positionManager;

    bool public positionInfrastructureConfigured;

    mapping(address => bool) public tokenApproved;
    mapping(uint256 => bool) public isMandatePosition;

    uint256[] public positionTokenIds;

    event CuratorUpdated(address indexed oldCurator, address indexed newCurator);
    event TickBoundsUpdated(int24 minTick, int24 maxTick);
    event PauseUpdated(bool paused);

    event PositionInfrastructureConfigured(address indexed permit2, address indexed positionManager);

    event TokenApproved(address indexed token);

    event PositionCreated(
        uint256 indexed tokenId, address indexed curator, int24 tickLower, int24 tickUpper, uint256 liquidity
    );
    event PositionLiquidityDecreased(uint256 indexed tokenId, address indexed curator, uint128 liquidityRemoved);
    event PositionFeesCollected(uint256 indexed tokenId, address indexed curator);

    error NotOwner();
    error NotCurator();
    error InvalidAddress();
    error InvalidTickBounds();
    error ContractPaused();
    error InfrastructureAlreadyConfigured();
    error InfrastructureNotConfigured();
    error TokenApprovalFailed(address token);
    error TokenAlreadyApproved(address token);
    error TokenNotApproved(address token);
    error InvalidTickRange(int24 tickLower, int24 tickUpper);
    error InvalidTickSpacing();
    error InvalidLiquidity();
    error NativeCurrencyNotSupported();
    error InvalidPosition(uint256 tokenId);
    error InsufficientPositionLiquidity();

    constructor(address initialCurator, int24 initialMinTick, int24 initialMaxTick) {
        if (initialCurator == address(0)) revert InvalidAddress();

        if (initialMinTick >= initialMaxTick) {
            revert InvalidTickBounds();
        }

        owner = msg.sender;
        curator = initialCurator;
        minTick = initialMinTick;
        maxTick = initialMaxTick;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyCurator() {
        if (msg.sender != curator) revert NotCurator();
        if (paused) revert ContractPaused();
        _;
    }

    function updateCurator(address newCurator) external onlyOwner {
        if (newCurator == address(0)) revert InvalidAddress();

        address oldCurator = curator;
        curator = newCurator;

        emit CuratorUpdated(oldCurator, newCurator);
    }

    function updateTickBounds(int24 newMinTick, int24 newMaxTick) external onlyOwner {
        if (newMinTick >= newMaxTick) revert InvalidTickBounds();

        minTick = newMinTick;
        maxTick = newMaxTick;

        emit TickBoundsUpdated(newMinTick, newMaxTick);
    }

    function setPaused(bool shouldPause) external onlyOwner {
        paused = shouldPause;
        emit PauseUpdated(shouldPause);
    }

    // Configure the Uniswap infrastructure once.
    function configurePositionInfrastructure(IPermit2 permit2Address, IPositionManager positionManagerAddress)
        external
        onlyOwner
    {
        if (positionInfrastructureConfigured) {
            revert InfrastructureAlreadyConfigured();
        }

        if (address(permit2Address) == address(0) || address(positionManagerAddress) == address(0)) {
            revert InvalidAddress();
        }

        permit2 = permit2Address;
        positionManager = positionManagerAddress;
        positionInfrastructureConfigured = true;

        emit PositionInfrastructureConfigured(address(permit2Address), address(positionManagerAddress));
    }

    // Allow Permit2 and PositionManager to use this manager's tokens.
    function approveToken(address token) external onlyOwner {
        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        if (token == address(0)) revert InvalidAddress();

        if (tokenApproved[token]) {
            revert TokenAlreadyApproved(token);
        }

        bool success = IMandateERC20(token).approve(address(permit2), type(uint256).max);

        if (!success) revert TokenApprovalFailed(token);

        permit2.approve(token, address(positionManager), type(uint160).max, type(uint48).max);

        tokenApproved[token] = true;

        emit TokenApproved(token);
    }

    // Only the curator can create positions owned by MandateManager.
    function createPosition(
        PoolKey calldata key,
        int24 tickLower,
        int24 tickUpper,
        uint256 liquidity,
        uint256 amount0Max,
        uint256 amount1Max
    ) external onlyCurator returns (uint256 tokenId) {
        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        address token0 = Currency.unwrap(key.currency0);
        address token1 = Currency.unwrap(key.currency1);

        // This first version supports ERC-20 pairs, not native ETH.
        if (token0 == address(0) || token1 == address(0)) {
            revert NativeCurrencyNotSupported();
        }

        if (!tokenApproved[token0]) {
            revert TokenNotApproved(token0);
        }

        if (!tokenApproved[token1]) {
            revert TokenNotApproved(token1);
        }

        if (key.tickSpacing <= 0) revert InvalidTickSpacing();

        if (
            tickLower >= tickUpper || tickLower < minTick || tickUpper > maxTick || tickLower % key.tickSpacing != 0
                || tickUpper % key.tickSpacing != 0
        ) {
            revert InvalidTickRange(tickLower, tickUpper);
        }

        if (liquidity == 0) revert InvalidLiquidity();

        // Mint the position NFT, settle token debts, and return leftovers.
        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR), uint8(Actions.SWEEP), uint8(Actions.SWEEP)
        );

        bytes[] memory params = new bytes[](4);

        params[0] = abi.encode(key, tickLower, tickUpper, liquidity, amount0Max, amount1Max, address(this), bytes(""));

        params[1] = abi.encode(key.currency0, key.currency1);
        params[2] = abi.encode(key.currency0, address(this));
        params[3] = abi.encode(key.currency1, address(this));

        // The manager is both the payer and the NFT recipient.
        tokenId = positionManager.nextTokenId();

        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 5 minutes);

        positionTokenIds.push(tokenId);
        isMandatePosition[tokenId] = true;

        emit PositionCreated(tokenId, msg.sender, tickLower, tickUpper, liquidity);
    }

    function decreasePosition(uint256 tokenId, uint128 liquidityToRemove, uint256 amount0Min, uint256 amount1Min)
        external
    {
        // Only the current curator can manage Mandate positions.
        if (msg.sender != curator) revert NotCurator();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        // Only positions created and recorded by Mandate are allowed.
        if (!isMandatePosition[tokenId]) {
            revert InvalidPosition(tokenId);
        }

        // Verify that Mandate still owns the NFT.
        if (IMandateERC721(address(positionManager)).ownerOf(tokenId) != address(this)) {
            revert InvalidPosition(tokenId);
        }

        // Read the actual liquidity currently held by this position.
        uint128 currentLiquidity = positionManager.getPositionLiquidity(tokenId);

        if (liquidityToRemove == 0 || liquidityToRemove > currentLiquidity) {
            revert InsufficientPositionLiquidity();
        }

        // Retrieve the original pool currencies from the NFT.
        (PoolKey memory key,) = positionManager.getPoolAndPositionInfo(tokenId);

        // Decrease liquidity and take both resulting currencies
        // directly into the MandateManager contract.
        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));

        bytes[] memory params = new bytes[](2);

        params[0] = abi.encode(tokenId, liquidityToRemove, amount0Min, amount1Min, bytes(""));

        params[1] = abi.encode(key.currency0, key.currency1, address(this));

        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 5 minutes);

        emit PositionLiquidityDecreased(tokenId, msg.sender, liquidityToRemove);
    }

    function collectPositionFees(
        uint256 tokenId,
        uint256 amount0Min,
        uint256 amount1Min
    ) external {
        if (msg.sender != curator) revert NotCurator();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        if (!isMandatePosition[tokenId]) {
            revert InvalidPosition(tokenId);
        }

        if (IMandateERC721(address(positionManager)).ownerOf(tokenId) != address(this)) {
            revert InvalidPosition(tokenId);
        }

        // Retrieve the pool currencies associated with this position.
        (PoolKey memory key,) = positionManager.getPoolAndPositionInfo(tokenId);

        // Zero-liquidity decrease collects accrued fees without
        // intentionally removing any of the position's liquidity.
        bytes memory actions = abi.encodePacked(
            uint8(Actions.DECREASE_LIQUIDITY),
            uint8(Actions.TAKE_PAIR)
        );

        bytes[] memory params = new bytes[](2);

        params[0] = abi.encode(
            tokenId,
            uint128(0),
            amount0Min,
            amount1Min,
            bytes("")
        );

        params[1] = abi.encode(
            key.currency0,
            key.currency1,
            address(this)
        );

        positionManager.modifyLiquidities(
            abi.encode(actions, params),
            block.timestamp + 5 minutes
        );

        emit PositionFeesCollected(tokenId, msg.sender);
    }

    function isTickRangeAllowed(int24 tickLower, int24 tickUpper) external view returns (bool) {
        return !paused && tickLower < tickUpper && tickLower >= minTick && tickUpper <= maxTick;
    }
}
