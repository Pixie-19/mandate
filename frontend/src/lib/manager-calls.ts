import { encodeFunctionData, type Address, type Hex, type PublicClient } from "viem";

import { mandateManagerCallAbi } from "@/abi/mandate-manager-write";
import type { CreateArgs } from "@/lib/create-validation";

export type ManagerAction =
  | "createPosition"
  | "decreasePosition"
  | "collectPositionFees"
  | "setPaused"
  | "updateCurator"
  | "updateTickBounds"
  | "approveToken"
  | "revokeTokenApproval";

/**
 * One MandateManager write, ready to send.
 * `data` is the calldata the wallet signs. `simulate` runs the same call as eth_call from the
 * curator, so a revert surfaces as a decoded error before the wallet is asked for a signature.
 */
export type PreparedCall = {
  action: ManagerAction;
  data: Hex;
  simulate: (client: PublicClient, account: Address, manager: Address, blockNumber?: bigint) => Promise<void>;
};

export function prepareCreatePosition(args: CreateArgs): PreparedCall {
  const callArgs = [
    args.key,
    args.tickLower,
    args.tickUpper,
    args.liquidity,
    args.amount0Max,
    args.amount1Max,
    args.deadline,
  ] as const;

  return {
    action: "createPosition",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "createPosition", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "createPosition",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export type DecreaseArgs = {
  tokenId: bigint;
  liquidityToRemove: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  deadline: bigint;
};

export function prepareDecreasePosition(args: DecreaseArgs): PreparedCall {
  const callArgs = [args.tokenId, args.liquidityToRemove, args.amount0Min, args.amount1Min, args.deadline] as const;

  return {
    action: "decreasePosition",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "decreasePosition", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "decreasePosition",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export type CollectArgs = {
  tokenId: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  deadline: bigint;
};

export function prepareCollectFees(args: CollectArgs): PreparedCall {
  const callArgs = [args.tokenId, args.amount0Min, args.amount1Min, args.deadline] as const;

  return {
    action: "collectPositionFees",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "collectPositionFees", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "collectPositionFees",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Owner functions. Each one is built exactly like the curator calls above: the same ABI source,
// the same simulate-before-sign step. Only the account that must be the owner differs.
// ---------------------------------------------------------------------------------------------

export function prepareSetPaused(shouldPause: boolean): PreparedCall {
  const callArgs = [shouldPause] as const;

  return {
    action: "setPaused",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "setPaused", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "setPaused",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export function prepareUpdateCurator(newCurator: Address): PreparedCall {
  const callArgs = [newCurator] as const;

  return {
    action: "updateCurator",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "updateCurator", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "updateCurator",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export type TickBoundsArgs = { newMinTick: number; newMaxTick: number };

export function prepareUpdateTickBounds(args: TickBoundsArgs): PreparedCall {
  const callArgs = [args.newMinTick, args.newMaxTick] as const;

  return {
    action: "updateTickBounds",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "updateTickBounds", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "updateTickBounds",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export type ApproveTokenArgs = { token: Address; permitExpiration: number };

export function prepareApproveToken(args: ApproveTokenArgs): PreparedCall {
  const callArgs = [args.token, args.permitExpiration] as const;

  return {
    action: "approveToken",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "approveToken", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "approveToken",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

export function prepareRevokeTokenApproval(token: Address): PreparedCall {
  const callArgs = [token] as const;

  return {
    action: "revokeTokenApproval",
    data: encodeFunctionData({ abi: mandateManagerCallAbi, functionName: "revokeTokenApproval", args: callArgs }),
    simulate: async (client, account, manager, blockNumber) => {
      await client.simulateContract({
        address: manager,
        abi: mandateManagerCallAbi,
        functionName: "revokeTokenApproval",
        args: callArgs,
        account,
        blockNumber,
      });
    },
  };
}

/**
 * Runs `guard` before the simulation, so a review made against old on-chain values cannot be confirmed.
 * The guard throws a plain Error to stop the send. It is skipped when the call is replayed at an older
 * block to explain a revert, because it describes the present, not that block.
 */
export function withGuard(prepared: PreparedCall, guard: (client: PublicClient) => Promise<void>): PreparedCall {
  return {
    ...prepared,
    simulate: async (client, account, manager, blockNumber) => {
      if (blockNumber === undefined) await guard(client);
      await prepared.simulate(client, account, manager, blockNumber);
    },
  };
}
