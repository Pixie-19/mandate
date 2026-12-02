import { parseEventLogs, type Address, type PublicClient, type TransactionReceipt } from "viem";

import { erc20Abi } from "@/abi/erc20";
import { mandateManagerAbi } from "@/abi/mandate-manager";
import { mandateManagerWriteAbi } from "@/abi/mandate-manager-write";
import { positionManagerAbi } from "@/abi/position-manager";
import { sameAddress } from "@/lib/format";

/** What the chain says about a freshly created position, read after the receipt. */
export type CreateVerification = {
  tokenId: bigint | null;
  registered: boolean | null;
  ownedByManager: boolean | null;
  liquidity: bigint | null;
  /** Reasons the result could not be confirmed. Empty when verified. */
  problems: string[];
  /** True only when the event, the registry, the NFT owner, and the liquidity all agree. */
  verified: boolean;
};

export async function verifyCreatedPosition(
  client: PublicClient,
  receipt: TransactionReceipt,
  manager: Address,
  positionManager: Address,
  expectedLiquidity: bigint,
): Promise<CreateVerification> {
  const problems: string[] = [];

  const events = parseEventLogs({ abi: mandateManagerWriteAbi, logs: receipt.logs, eventName: "PositionCreated" }).filter(
    (log) => sameAddress(log.address, manager),
  );

  if (events.length !== 1) {
    return {
      tokenId: null,
      registered: null,
      ownedByManager: null,
      liquidity: null,
      problems: [`Expected one PositionCreated event from MandateManager, found ${events.length}.`],
      verified: false,
    };
  }

  const tokenId = events[0].args.tokenId;

  const [registered, owner, liquidity] = await Promise.allSettled([
    client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "isMandatePosition", args: [tokenId] }),
    client.readContract({ address: positionManager, abi: positionManagerAbi, functionName: "ownerOf", args: [tokenId] }),
    client.readContract({ address: positionManager, abi: positionManagerAbi, functionName: "getPositionLiquidity", args: [tokenId] }),
  ]);

  const registeredValue = registered.status === "fulfilled" ? registered.value : null;
  const ownerValue = owner.status === "fulfilled" ? owner.value : null;
  const liquidityValue = liquidity.status === "fulfilled" ? liquidity.value : null;
  const ownedByManager = ownerValue === null ? null : sameAddress(ownerValue, manager);

  if (registeredValue !== true) problems.push(`isMandatePosition(${tokenId}) is not true.`);
  if (ownedByManager !== true) problems.push(`PositionManager does not report MandateManager as the owner of NFT #${tokenId}.`);
  if (liquidityValue === null) problems.push("Position liquidity could not be read.");
  else if (liquidityValue !== expectedLiquidity) {
    problems.push(`Position liquidity is ${liquidityValue}, expected ${expectedLiquidity}.`);
  }

  return {
    tokenId,
    registered: registeredValue,
    ownedByManager,
    liquidity: liquidityValue,
    problems,
    verified: problems.length === 0,
  };
}

export async function readPositionLiquidity(client: PublicClient, positionManager: Address, tokenId: bigint): Promise<bigint> {
  return client.readContract({
    address: positionManager,
    abi: positionManagerAbi,
    functionName: "getPositionLiquidity",
    args: [tokenId],
  });
}

/** Fresh ERC-20 balances held by MandateManager, in the order of `tokens`. */
export async function readManagerBalances(client: PublicClient, manager: Address, tokens: Address[]): Promise<bigint[]> {
  return Promise.all(
    tokens.map((token) =>
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [manager] }),
    ),
  );
}

/** Reads the live facts a decrease or collect needs to be justified: registration, custody, liquidity. */
export type PositionState = {
  registered: boolean;
  ownedByManager: boolean;
  liquidity: bigint;
};

export async function readPositionState(
  client: PublicClient,
  manager: Address,
  positionManager: Address,
  tokenId: bigint,
): Promise<PositionState> {
  const [registered, owner, liquidity] = await Promise.all([
    client.readContract({ address: manager, abi: mandateManagerAbi, functionName: "isMandatePosition", args: [tokenId] }),
    client.readContract({ address: positionManager, abi: positionManagerAbi, functionName: "ownerOf", args: [tokenId] }),
    readPositionLiquidity(client, positionManager, tokenId),
  ]);
  return { registered, ownedByManager: sameAddress(owner, manager), liquidity };
}
