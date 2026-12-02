/**
 * Custom errors a MandateManager write can revert with. Used only to decode revert data.
 * Generated from the compiled Foundry artifacts in out/. Do not edit by hand.
 *
 * MandateManager errors come from out/MandateManager.sol/MandateManager.json.
 * PositionManager, PoolManager, hook-wrapping, slippage, and Permit2 errors are bubbled up
 * from the Uniswap v4 contracts that MandateManager calls, so they can appear in its revert data.
 */
export const mandateManagerErrors = [
  {"type":"error","name":"AmountLimitExceedsUint128","inputs":[{"name":"amount","type":"uint256"}]},
  {"type":"error","name":"ContractNotPaused","inputs":[]},
  {"type":"error","name":"ContractPaused","inputs":[]},
  {"type":"error","name":"DeadlineExpired","inputs":[{"name":"deadline","type":"uint256"}]},
  {"type":"error","name":"InfrastructureAlreadyConfigured","inputs":[]},
  {"type":"error","name":"InfrastructureNotConfigured","inputs":[]},
  {"type":"error","name":"InsufficientPositionLiquidity","inputs":[]},
  {"type":"error","name":"InvalidAddress","inputs":[]},
  {"type":"error","name":"InvalidAmount","inputs":[]},
  {"type":"error","name":"InvalidHook","inputs":[]},
  {"type":"error","name":"InvalidLiquidity","inputs":[]},
  {"type":"error","name":"InvalidPermitExpiration","inputs":[{"name":"expiration","type":"uint48"}]},
  {"type":"error","name":"InvalidPosition","inputs":[{"name":"tokenId","type":"uint256"}]},
  {"type":"error","name":"InvalidTickBounds","inputs":[]},
  {"type":"error","name":"InvalidTickRange","inputs":[{"name":"tickLower","type":"int24"},{"name":"tickUpper","type":"int24"}]},
  {"type":"error","name":"InvalidTickSpacing","inputs":[]},
  {"type":"error","name":"LiquidityExceedsInt128","inputs":[{"name":"liquidity","type":"uint256"}]},
  {"type":"error","name":"NativeCurrencyNotSupported","inputs":[]},
  {"type":"error","name":"NotCurator","inputs":[]},
  {"type":"error","name":"NotOwner","inputs":[]},
  {"type":"error","name":"PositionNotOwned","inputs":[{"name":"tokenId","type":"uint256"}]},
  {"type":"error","name":"Reentrancy","inputs":[]},
  {"type":"error","name":"RegisteredPosition","inputs":[{"name":"tokenId","type":"uint256"}]},
  {"type":"error","name":"TokenAlreadyApproved","inputs":[{"name":"token","type":"address"}]},
  {"type":"error","name":"TokenApprovalFailed","inputs":[{"name":"token","type":"address"}]},
  {"type":"error","name":"TokenNotApproved","inputs":[{"name":"token","type":"address"}]},
  {"type":"error","name":"TokenTransferFailed","inputs":[{"name":"token","type":"address"}]},
  {"type":"error","name":"UnexpectedHook","inputs":[{"name":"providedHook","type":"address"},{"name":"configuredHook","type":"address"}]},
] as const;

export const uniswapErrors = [
  {"type":"error","name":"CurrenciesOutOfOrderOrEqual","inputs":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"}]},
  {"type":"error","name":"CurrencyNotSettled","inputs":[]},
  {"type":"error","name":"ManagerLocked","inputs":[]},
  {"type":"error","name":"PoolNotInitialized","inputs":[]},
  {"type":"error","name":"TickSpacingTooLarge","inputs":[{"name":"tickSpacing","type":"int24"}]},
  {"type":"error","name":"TickSpacingTooSmall","inputs":[{"name":"tickSpacing","type":"int24"}]},
  {"type":"error","name":"DeadlinePassed","inputs":[{"name":"deadline","type":"uint256"}]},
  {"type":"error","name":"NotApproved","inputs":[{"name":"caller","type":"address"}]},
  {"type":"error","name":"MaximumAmountExceeded","inputs":[{"name":"maximumAmount","type":"uint128"},{"name":"amountRequested","type":"uint128"}]},
  {"type":"error","name":"MinimumAmountInsufficient","inputs":[{"name":"minimumAmount","type":"uint128"},{"name":"amountReceived","type":"uint128"}]},
  {"type":"error","name":"WrappedError","inputs":[{"name":"target","type":"address"},{"name":"selector","type":"bytes4"},{"name":"reason","type":"bytes"},{"name":"details","type":"bytes"}]},
  {"type":"error","name":"HookAddressNotValid","inputs":[{"name":"hooks","type":"address"}]},
  {"type":"error","name":"HookCallFailed","inputs":[]},
  {"type":"error","name":"InvalidHookResponse","inputs":[]},
  {"type":"error","name":"AllowanceExpired","inputs":[{"name":"deadline","type":"uint256"}]},
  {"type":"error","name":"InsufficientAllowance","inputs":[{"name":"amount","type":"uint256"}]},
  {"type":"error","name":"InvalidSqrtPrice","inputs":[{"name":"sqrtPriceX96","type":"uint160"}]},
  {"type":"error","name":"ERC20TransferFailed","inputs":[]},
] as const;
