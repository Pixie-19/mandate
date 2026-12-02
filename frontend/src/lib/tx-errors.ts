import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, decodeErrorResult, type Hex } from "viem";

import { mandateManagerCallAbi } from "@/abi/mandate-manager-write";
import { anvil } from "@/config/chains";
import { isNetworkFailure } from "@/lib/errors";

export type TxFailureKind =
  | "rejected" // the user declined in the wallet
  | "wrong-chain"
  | "not-connected"
  | "gas" // not enough native balance to pay for gas
  | "rpc" // the node could not be reached
  | "contract" // a decoded custom error from the contracts
  | "reverted" // reverted, with no usable reason
  | "unknown";

export type TxFailure = {
  kind: TxFailureKind;
  title: string;
  detail: string;
  /** The decoded Solidity error name, when there is one. */
  errorName?: string;
};

type Args = readonly unknown[] | undefined;

function arg(args: Args, index: number): string {
  const value = args?.[index];
  return value === undefined ? "?" : String(value);
}

/** Plain-language text for each custom error the manager, hook, or Uniswap can raise on these calls. */
function explainContractError(name: string, args: Args): string {
  switch (name) {
    case "NotCurator":
      return "Only the current curator can send this transaction.";
    case "NotOwner":
      return "Only the current owner can send this transaction.";
    case "ContractPaused":
      return "MandateManager is paused. Creating positions, updating tick bounds, and approving tokens are blocked while paused. Decreasing, collecting, and revoking approvals still work.";
    case "ContractNotPaused":
      return "MandateManager is not paused.";
    case "InvalidAddress":
      return "The zero address is not allowed here.";
    case "InvalidTickBounds":
      return "The minimum tick must be lower than the maximum tick.";
    case "TokenAlreadyApproved":
      return `Token ${arg(args, 0)} is already approved. Revoke it first if you want to approve it again with a new expiration.`;
    case "InvalidPermitExpiration":
      return `The Permit2 expiration (${arg(args, 0)}) must be after the current block time and cannot be the maximum uint48 value, which would never expire.`;
    case "TokenApprovalFailed":
      return `Token ${arg(args, 0)} rejected the approve call. It may not be a standard ERC-20.`;
    case "InfrastructureNotConfigured":
      return "The manager has no PositionManager configured yet. The owner must configure position infrastructure first.";
    case "DeadlineExpired":
      return `The deadline (${arg(args, 0)}) is not after the current block time. Choose a later deadline.`;
    case "DeadlinePassed":
      return `PositionManager rejected the deadline (${arg(args, 0)}) as already passed.`;
    case "InvalidPosition":
      return `Position #${arg(args, 0)} is not a registered Mandate position, or MandateManager no longer holds its NFT.`;
    case "InsufficientPositionLiquidity":
      return "Liquidity to remove must be more than zero and no more than the position currently holds.";
    case "InvalidTickRange":
      return `The tick range ${arg(args, 0)} to ${arg(args, 1)} is invalid. It must be ordered, inside the Mandate bounds, and aligned to the tick spacing.`;
    case "InvalidTickSpacing":
      return "Tick spacing must be greater than zero.";
    case "InvalidLiquidity":
      return "Liquidity must be greater than zero.";
    case "LiquidityExceedsInt128":
      return "Liquidity is too large. It must fit in a signed 128-bit integer.";
    case "AmountLimitExceedsUint128":
      return "An amount limit is too large. It must fit in an unsigned 128-bit integer.";
    case "NativeCurrencyNotSupported":
      return "Native ETH is not supported. Use two ERC-20 tokens.";
    case "TokenNotApproved":
      return `Token ${arg(args, 0)} is not approved by MandateManager. The owner must approve it first.`;
    case "UnexpectedHook":
      return `The pool uses hook ${arg(args, 0)}, but MandateManager only works with ${arg(args, 1)}.`;
    case "Reentrancy":
      return "A reentrant call was blocked.";
    case "PoolNotInitialized":
      return "That pool has not been initialized. MandateManager cannot initialize pools.";
    case "MaximumAmountExceeded":
      return `The position needs more tokens than the maximum allowed (limit ${arg(args, 0)}, needed ${arg(args, 1)}). Raise amount maximums.`;
    case "MinimumAmountInsufficient":
      return `The call returned fewer tokens than the minimum you set (minimum ${arg(args, 0)}, received ${arg(args, 1)}).`;
    case "InsufficientAllowance":
    case "AllowanceExpired":
      return "Permit2 would not let PositionManager pull the manager's tokens. The token approval is missing or expired.";
    case "ERC20TransferFailed":
      return "A token transfer failed. MandateManager may not hold enough of the token.";
    case "CurrencyNotSettled":
      return "The pool operation did not settle its token balances.";
    case "Error":
      return `The call reverted with the message: ${arg(args, 0)}`;
    case "Panic":
      return `The call hit a Solidity panic (code ${arg(args, 0)}).`;
    default:
      return `The contracts reverted with ${name}${args && args.length ? `(${args.map(String).join(", ")})` : ""}.`;
  }
}

/** A Uniswap v4 pool reverts with WrappedError when a hook reverts. Decode the hook's own error inside it. */
function explainWrapped(args: Args): { name: string; text: string } {
  const reason = args?.[2];
  if (typeof reason === "string" && reason.startsWith("0x") && reason.length >= 10) {
    try {
      const inner = decodeErrorResult({ abi: mandateManagerCallAbi, data: reason as Hex });
      return {
        name: inner.errorName,
        text: `The Mandate hook rejected the operation. ${explainContractError(inner.errorName, inner.args)}`,
      };
    } catch {
      return { name: "WrappedError", text: `A pool hook reverted with data ${reason}.` };
    }
  }
  return { name: "WrappedError", text: "A pool hook reverted without a readable reason." };
}

function hasName(error: BaseError, ...names: string[]): boolean {
  return error.walk((e) => names.includes((e as { name?: string }).name ?? "")) !== null;
}

/** Thrown before signing when the chain no longer matches what the review showed. Nothing is sent. */
export class StaleReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleReviewError";
  }
}

export function describeTxError(error: unknown): TxFailure {
  if (error instanceof StaleReviewError) {
    return {
      kind: "unknown",
      title: "The chain changed since you reviewed",
      detail: `${error.message} Nothing was sent. Go back and review again.`,
    };
  }

  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError) !== null || hasName(error, "UserRejectedRequestError")) {
      return {
        kind: "rejected",
        title: "Rejected in wallet",
        detail: "You declined the request. Nothing was sent.",
      };
    }

    if (hasName(error, "ConnectorChainMismatchError", "ChainMismatchError", "ChainNotConfiguredError")) {
      return {
        kind: "wrong-chain",
        title: "Wallet is on the wrong network",
        detail: `Switch your wallet to ${anvil.name} (chain ${anvil.id}) and try again. Nothing was sent.`,
      };
    }

    if (hasName(error, "ConnectorNotConnectedError")) {
      return {
        kind: "not-connected",
        title: "Wallet is not connected",
        detail: "Connect your wallet and try again. Nothing was sent.",
      };
    }

    if (hasName(error, "InsufficientFundsError") || /insufficient funds|exceeds the balance/i.test(error.message)) {
      return {
        kind: "gas",
        title: "Not enough ETH for gas",
        detail: "The account cannot pay for gas on this chain. Fund the connected account with ETH and try again.",
      };
    }

    if (isNetworkFailure(error)) {
      return {
        kind: "rpc",
        title: "Cannot reach the RPC",
        detail: "The node did not answer. Check that Anvil is running, then try again. Nothing was confirmed.",
      };
    }

    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      const name = reverted.data?.errorName;
      if (name === "WrappedError") {
        const wrapped = explainWrapped(reverted.data?.args);
        return { kind: "contract", title: "Transaction would revert", detail: wrapped.text, errorName: wrapped.name };
      }
      if (name) {
        return {
          kind: "contract",
          title: "Transaction would revert",
          detail: explainContractError(name, reverted.data?.args),
          errorName: name,
        };
      }
      return {
        kind: "reverted",
        title: "Transaction would revert",
        detail: reverted.reason ? `Reverted: ${reverted.reason}` : "The contracts reverted without a readable reason.",
      };
    }

    return { kind: "unknown", title: "Transaction failed", detail: error.shortMessage };
  }

  return {
    kind: "unknown",
    title: "Transaction failed",
    detail: error instanceof Error ? error.message : "Unknown error",
  };
}
