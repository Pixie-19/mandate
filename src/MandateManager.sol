// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPermit2} from "permit2/src/interfaces/IPermit2.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

interface IMandateERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IMandateERC721 {
    function ownerOf(uint256 tokenId) external view returns (address);
    function transferFrom(address from, address to, uint256 tokenId) external;
}

contract MandateManager {
    address public owner;
    address public curator;

    int24 public minTick;
    int24 public maxTick;

    bool public paused;

    IPermit2 public permit2;
    IPositionManager public positionManager;

    // The only Uniswap hook this manager is willing to use.
    // Every pool operated by the curator must point at this hook.
    IHooks public mandateHook;

    bool public positionInfrastructureConfigured;

    mapping(address => bool) public tokenApproved;
    mapping(uint256 => bool) public isMandatePosition;

    uint256[] public positionTokenIds;

    event CuratorUpdated(address indexed oldCurator, address indexed newCurator);
    event TickBoundsUpdated(int24 minTick, int24 maxTick);
    event PauseUpdated(bool paused);

    event PositionInfrastructureConfigured(
        address indexed permit2, address indexed positionManager, address indexed mandateHook
    );

    event TokenApproved(address indexed token, uint48 permitExpiration);
    event TokenApprovalRevoked(address indexed token);

    event PositionCreated(
        uint256 indexed tokenId, address indexed curator, int24 tickLower, int24 tickUpper, uint256 liquidity
    );
    event PositionLiquidityDecreased(uint256 indexed tokenId, address indexed curator, uint128 liquidityRemoved);
    event PositionFeesCollected(uint256 indexed tokenId, address indexed curator);

    event TokensRescued(address indexed token, address indexed recipient, uint256 amount);
    event PositionNFTRescued(uint256 indexed tokenId, address indexed recipient);

    error NotOwner();
    error NotCurator();
    error InvalidAddress();
    // An account with no contract code was given where a contract is required. A low-level call to such an
    // address succeeds and returns no data, which would look like a token that returns nothing.
    error AddressHasNoCode(address account);
    error InvalidTickBounds();
    error ContractPaused();
    error ContractNotPaused();
    error InvalidAmount();
    error TokenTransferFailed(address token);
    error RegisteredPosition(uint256 tokenId);
    error PositionNotOwned(uint256 tokenId);
    error Reentrancy();
    error InfrastructureAlreadyConfigured();
    error InfrastructureNotConfigured();
    error InvalidHook();
    error UnexpectedHook(address providedHook, address configuredHook);
    error TokenApprovalFailed(address token);
    error TokenAlreadyApproved(address token);
    error TokenNotApproved(address token);
    error InvalidPermitExpiration(uint48 expiration);
    error InvalidTickRange(int24 tickLower, int24 tickUpper);
    error InvalidTickSpacing();
    error InvalidLiquidity();
    error LiquidityExceedsInt128(uint256 liquidity);
    error AmountLimitExceedsUint128(uint256 amount);
    error NativeCurrencyNotSupported();
    error InvalidPosition(uint256 tokenId);
    error InsufficientPositionLiquidity();
    error DeadlineExpired(uint256 deadline);

    // Selector of the public getter MandateHook.mandateManager().
    bytes4 private constant MANDATE_MANAGER_SELECTOR = bytes4(keccak256("mandateManager()"));

    // Set for the duration of a call that moves tokens or NFTs.
    bool private locked;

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

    // A token transfer can call back into this contract. The lock makes that callback revert.
    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    function updateCurator(address newCurator) external onlyOwner {
        if (newCurator == address(0)) revert InvalidAddress();

        address oldCurator = curator;
        curator = newCurator;

        emit CuratorUpdated(oldCurator, newCurator);
    }

    function updateTickBounds(int24 newMinTick, int24 newMaxTick) external onlyOwner {
        if (paused) revert ContractPaused();
        if (newMinTick >= newMaxTick) revert InvalidTickBounds();

        minTick = newMinTick;
        maxTick = newMaxTick;

        emit TickBoundsUpdated(newMinTick, newMaxTick);
    }

    function setPaused(bool shouldPause) external onlyOwner {
        paused = shouldPause;
        emit PauseUpdated(shouldPause);
    }

    // Configure Permit2, PositionManager, and the MandateHook once.
    // The hook must be the MandateHook deployed for this manager.
    function configurePositionInfrastructure(
        IPermit2 permit2Address,
        IPositionManager positionManagerAddress,
        IHooks mandateHookAddress
    ) external onlyOwner {
        if (positionInfrastructureConfigured) {
            revert InfrastructureAlreadyConfigured();
        }

        if (address(permit2Address) == address(0) || address(positionManagerAddress) == address(0)) {
            revert InvalidAddress();
        }

        _validateMandateHook(mandateHookAddress);

        // Both are called later, and a call to an account with no code succeeds without doing anything.
        _requireContract(address(permit2Address));
        _requireContract(address(positionManagerAddress));

        permit2 = permit2Address;
        positionManager = positionManagerAddress;
        mandateHook = mandateHookAddress;
        positionInfrastructureConfigured = true;

        emit PositionInfrastructureConfigured(
            address(permit2Address), address(positionManagerAddress), address(mandateHookAddress)
        );
    }

    // Allow Permit2 and PositionManager to spend this manager's tokens until permitExpiration.
    // permitExpiration is a unix timestamp. It must be in the future, and it cannot be the
    // maximum uint48 value, which would be a permanent approval.
    function approveToken(address token, uint48 permitExpiration) external nonReentrant onlyOwner {
        if (paused) revert ContractPaused();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        if (token == address(0)) revert InvalidAddress();

        // The approve call below treats an empty return as success, which is how tokens that return no data behave.
        // An account with no code also returns nothing, so it has to be rejected here, before any call is made.
        _requireContract(token);

        if (tokenApproved[token]) {
            revert TokenAlreadyApproved(token);
        }

        _validatePermitExpiration(permitExpiration);

        // Permit2 pulls tokens with transferFrom, so the token allowance points at Permit2.
        // Some tokens revert unless a nonzero allowance is cleared before it is changed.
        _forceApproveERC20(token, address(permit2), type(uint256).max);

        // The amount stays at Permit2's maximum. The expiration is what makes the approval finite.
        permit2.approve(token, address(positionManager), type(uint160).max, permitExpiration);

        tokenApproved[token] = true;

        emit TokenApproved(token, permitExpiration);
    }

    // Removes the token allowance and the Permit2 allowance.
    // tokenApproved flips back to false only after both calls succeed.
    function revokeTokenApproval(address token) external nonReentrant onlyOwner {
        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        if (token == address(0)) revert InvalidAddress();

        if (!tokenApproved[token]) {
            revert TokenNotApproved(token);
        }

        _forceApproveERC20(token, address(permit2), 0);

        // Amount 0 means PositionManager can no longer pull this token through Permit2.
        // A timestamp of now is stored as written. Passing 0 would be rewritten to now by Permit2.
        permit2.approve(token, address(positionManager), 0, uint48(block.timestamp));

        tokenApproved[token] = false;

        emit TokenApprovalRevoked(token);
    }

    // Only the curator can create positions owned by MandateManager.
    /// @param deadline Time until which PositionManager may execute the mint. Must be after block.timestamp.
    function createPosition(
        PoolKey calldata key,
        int24 tickLower,
        int24 tickUpper,
        uint256 liquidity,
        uint256 amount0Max,
        uint256 amount1Max,
        uint256 deadline
    ) external nonReentrant onlyCurator returns (uint256 tokenId) {
        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        // Reject a stale deadline before reading or calling PositionManager.
        _requireFutureDeadline(deadline);

        // The curator can choose the pool, but not the hook.
        // Another pool is allowed only when it uses the configured MandateHook.
        _requireConfiguredHook(key.hooks);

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
        // PositionManager passes this value to PoolManager.modifyLiquidity, which casts it to int128.
        // Reject a larger value before the action is encoded or PositionManager is called.
        if (liquidity > uint256(uint128(type(int128).max))) revert LiquidityExceedsInt128(liquidity);
        _requireUint128Amount(amount0Max);
        _requireUint128Amount(amount1Max);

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

        positionManager.modifyLiquidities(abi.encode(actions, params), deadline);

        positionTokenIds.push(tokenId);
        isMandatePosition[tokenId] = true;

        emit PositionCreated(tokenId, msg.sender, tickLower, tickUpper, liquidity);
    }

    /// @notice Remove liquidity from a Mandate position. Both tokens are paid to this contract.
    /// @param amount0Min Minimum token0 principal to receive. Zero disables that output floor.
    /// @param amount1Min Minimum token1 principal to receive. Zero disables that output floor.
    /// @param deadline Time until which PositionManager may execute the decrease. Must be after block.timestamp.
    function decreasePosition(
        uint256 tokenId,
        uint128 liquidityToRemove,
        uint256 amount0Min,
        uint256 amount1Min,
        uint256 deadline
    ) external nonReentrant {
        // Only the current curator can manage Mandate positions.
        // Pause does not block this path, so liquidity can be removed in an emergency.
        if (msg.sender != curator) revert NotCurator();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        // Reject a stale deadline before ownerOf, liquidity reads, or modifyLiquidities.
        _requireFutureDeadline(deadline);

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
        _requireConfiguredHook(key.hooks);
        // The decrease decoder loads these minimums into uint128 slots.
        _requireUint128Amount(amount0Min);
        _requireUint128Amount(amount1Min);

        // Decrease liquidity and take both resulting currencies
        // directly into the MandateManager contract.
        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));

        bytes[] memory params = new bytes[](2);

        params[0] = abi.encode(tokenId, liquidityToRemove, amount0Min, amount1Min, bytes(""));

        params[1] = abi.encode(key.currency0, key.currency1, address(this));

        positionManager.modifyLiquidities(abi.encode(actions, params), deadline);

        emit PositionLiquidityDecreased(tokenId, msg.sender, liquidityToRemove);
    }

    /// @notice Collect accrued fees by decreasing zero liquidity.
    /// @dev amount0Min and amount1Min are principal minimums on that zero-liquidity decrease, not fee minimums.
    ///      Principal output is zero, so a nonzero minimum normally reverts inside PositionManager.
    ///      TAKE_PAIR sends the full fee credit to this contract.
    /// @param deadline Time until which PositionManager may execute the call. Must be after block.timestamp.
    function collectPositionFees(uint256 tokenId, uint256 amount0Min, uint256 amount1Min, uint256 deadline)
        external
        nonReentrant
    {
        // Pause does not block fee collection.
        if (msg.sender != curator) revert NotCurator();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        // Reject a stale deadline before ownerOf or modifyLiquidities.
        _requireFutureDeadline(deadline);

        if (!isMandatePosition[tokenId]) {
            revert InvalidPosition(tokenId);
        }

        if (IMandateERC721(address(positionManager)).ownerOf(tokenId) != address(this)) {
            revert InvalidPosition(tokenId);
        }

        // Retrieve the pool currencies associated with this position.
        (PoolKey memory key,) = positionManager.getPoolAndPositionInfo(tokenId);
        _requireConfiguredHook(key.hooks);
        _requireUint128Amount(amount0Min);
        _requireUint128Amount(amount1Min);

        // Zero-liquidity decrease collects accrued fees without
        // intentionally removing any of the position's liquidity.
        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));

        bytes[] memory params = new bytes[](2);

        params[0] = abi.encode(tokenId, uint128(0), amount0Min, amount1Min, bytes(""));

        params[1] = abi.encode(key.currency0, key.currency1, address(this));

        positionManager.modifyLiquidities(abi.encode(actions, params), deadline);

        emit PositionFeesCollected(tokenId, msg.sender);
    }

    // Sends ERC-20 tokens held by this contract to a chosen recipient.
    // Available only to the owner, and only while the manager is paused.
    function rescueERC20(address token, address recipient, uint256 amount) external nonReentrant onlyOwner {
        if (!paused) revert ContractNotPaused();
        if (token == address(0) || recipient == address(0)) revert InvalidAddress();
        if (amount == 0) revert InvalidAmount();

        // A transfer to an account with no code would succeed with no return data and move nothing.
        _requireContract(token);

        _safeTransferERC20(token, recipient, amount);

        emit TokensRescued(token, recipient, amount);
    }

    // Sends an NFT that was transferred here by mistake.
    // Registered Mandate positions stay in this contract.
    function rescuePositionNFT(uint256 tokenId, address recipient) external nonReentrant onlyOwner {
        if (!paused) revert ContractNotPaused();
        if (recipient == address(0)) revert InvalidAddress();

        if (!positionInfrastructureConfigured) {
            revert InfrastructureNotConfigured();
        }

        if (isMandatePosition[tokenId]) {
            revert RegisteredPosition(tokenId);
        }

        IMandateERC721 positions = IMandateERC721(address(positionManager));

        if (positions.ownerOf(tokenId) != address(this)) {
            revert PositionNotOwned(tokenId);
        }

        positions.transferFrom(address(this), recipient, tokenId);

        emit PositionNFTRescued(tokenId, recipient);
    }

    // A usable hook is a deployed MandateHook whose manager is this contract.
    // address(0), an empty account, and a hook built for someone else are rejected.
    function _validateMandateHook(IHooks hook) internal view {
        if (address(hook) == address(0)) revert InvalidHook();

        (bool success, bytes memory data) = address(hook).staticcall(abi.encodeWithSelector(MANDATE_MANAGER_SELECTOR));

        // An empty account, or a contract without this getter, returns nothing useful.
        if (!success || data.length != 32) revert InvalidHook();

        if (abi.decode(data, (address)) != address(this)) revert InvalidHook();
    }

    // Rejects an externally owned account, a destroyed contract, or any other address with no code.
    // This does not change how a contract's return data is read, so a token that returns no data is still accepted.
    function _requireContract(address account) internal view {
        if (account.code.length == 0) revert AddressHasNoCode(account);
    }

    // Permit2 treats expiration 0 as "this block", so 0 is not a future deadline.
    // type(uint48).max is about 8.9 million years, which is a permanent approval.
    function _validatePermitExpiration(uint48 expiration) internal view {
        if (expiration <= block.timestamp || expiration == type(uint48).max) {
            revert InvalidPermitExpiration(expiration);
        }
    }

    // Sets an ERC-20 allowance. A token that returns true, or returns no data, is accepted.
    // A token that returns false or reverts is rejected.
    // If a nonzero allowance cannot be replaced, the allowance is cleared and the approval is retried.
    function _forceApproveERC20(address token, address spender, uint256 amount) internal {
        if (_trySafeApprove(token, spender, amount)) return;

        if (amount != 0 && _trySafeApprove(token, spender, 0) && _trySafeApprove(token, spender, amount)) {
            return;
        }

        revert TokenApprovalFailed(token);
    }

    function _trySafeApprove(address token, address spender, uint256 amount) internal returns (bool) {
        (bool success, bytes memory data) =
            token.call(abi.encodeWithSelector(IMandateERC20.approve.selector, spender, amount));

        if (!success) return false;
        if (data.length == 0) return true;
        if (data.length != 32) return false;

        // A boolean true is the word 1. Anything else, including false, is not a successful approval.
        return abi.decode(data, (uint256)) == 1;
    }

    // Accepts a normal boolean return and a token that returns no data.
    // A false return or a reverted call both fail the rescue.
    function _safeTransferERC20(address token, address to, uint256 amount) internal {
        (bool success, bytes memory data) =
            token.call(abi.encodeWithSelector(IMandateERC20.transfer.selector, to, amount));

        if (!success) revert TokenTransferFailed(token);
        if (data.length == 0) return;
        if (data.length == 32 && abi.decode(data, (bool))) return;

        revert TokenTransferFailed(token);
    }

    // A deadline at or before the current timestamp can no longer protect this transaction.
    function _requireFutureDeadline(uint256 deadline) internal view {
        if (deadline <= block.timestamp) revert DeadlineExpired(deadline);
    }

    // PositionManager's action decoder copies amount limits into uint128 variables.
    // A larger uint256 would not be the value the slippage check uses, so reject it first.
    function _requireUint128Amount(uint256 amount) internal pure {
        if (amount > type(uint128).max) revert AmountLimitExceedsUint128(amount);
    }

    // Every position action must use the hook stored at configuration.
    function _requireConfiguredHook(IHooks hook) internal view {
        if (address(hook) != address(mandateHook)) {
            revert UnexpectedHook(address(hook), address(mandateHook));
        }
    }

    function isTickRangeAllowed(int24 tickLower, int24 tickUpper) external view returns (bool) {
        return !paused && tickLower < tickUpper && tickLower >= minTick && tickUpper <= maxTick;
    }
}
