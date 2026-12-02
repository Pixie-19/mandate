import { getAddress, isAddress, zeroAddress, type Address } from "viem";

import { MAX_APPROVAL_SECONDS, UINT48_MAX, type ApprovalFacts } from "@/lib/approval";
import type { Issue } from "@/lib/create-validation";
import { resolveDeadline, type DeadlineChoice } from "@/lib/deadline";
import { sameAddress } from "@/lib/format";
import { INT24_MAX, INT24_MIN, parseIntegerInput } from "@/lib/parse-input";
import type { ApproveTokenArgs, TickBoundsArgs } from "@/lib/manager-calls";
import { MAX_TICK, MIN_TICK } from "@/lib/uniswap-math";

const issue = (severity: Issue["severity"], message: string): Issue => ({ severity, message });

type AddressResult = { address: Address | null; issues: Issue[] };

/**
 * An address typed by a person. All-lowercase and all-uppercase hex are accepted as written. A mixed-case
 * address must pass its checksum, because a wrong capital is the usual sign of a mistyped address.
 */
export function parseAddressInput(text: string, label: string): AddressResult {
  const trimmed = text.trim();
  if (!trimmed) return { address: null, issues: [issue("error", `Enter ${label}.`)] };
  if (!isAddress(trimmed, { strict: false })) {
    return { address: null, issues: [issue("error", `${label} is not a valid address. It must be 0x followed by 40 hex digits.`)] };
  }

  const body = trimmed.slice(2);
  const mixedCase = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixedCase && !isAddress(trimmed)) {
    return { address: null, issues: [issue("error", `${label} has mixed capitals that fail the address checksum. Check it for typos.`)] };
  }

  const address = getAddress(trimmed);
  if (address === zeroAddress) {
    return { address: null, issues: [issue("error", `${label} cannot be the zero address. The contract reverts with InvalidAddress.`)] };
  }
  return { address, issues: [] };
}

// --- updateCurator ---------------------------------------------------------------------------

export function validateCurator(input: {
  text: string;
  currentCurator: Address;
  owner: Address;
}): { issues: Issue[]; address: Address | null } {
  const parsed = parseAddressInput(input.text, "The new curator address");
  const issues = [...parsed.issues];

  if (parsed.address && sameAddress(parsed.address, input.currentCurator)) {
    issues.push(issue("error", "That address is already the curator. Nothing would change."));
  }
  if (parsed.address && sameAddress(parsed.address, input.owner)) {
    issues.push(issue("warning", "This is the owner's own address. The owner would also be the curator. The contract allows that."));
  }

  const blocked = issues.some((i) => i.severity === "error");
  return { issues, address: blocked ? null : parsed.address };
}

// --- updateTickBounds ------------------------------------------------------------------------

export type PositionRange = { tokenId: bigint; tickLower: number | null; tickUpper: number | null };

export function validateTickBounds(input: {
  minText: string;
  maxText: string;
  current: { minTick: number; maxTick: number };
  paused: boolean;
  positions: PositionRange[];
}): { issues: Issue[]; args: TickBoundsArgs | null } {
  const issues: Issue[] = [];
  const err = (m: string) => issues.push(issue("error", m));
  const warn = (m: string) => issues.push(issue("warning", m));

  if (input.paused) {
    err("MandateManager is paused. updateTickBounds reverts with ContractPaused. Unpause first.");
  }

  const min = parseIntegerInput(input.minText);
  const max = parseIntegerInput(input.maxText);

  if (min === null) err("The minimum tick must be a whole number.");
  else if (min < INT24_MIN || min > INT24_MAX) err(`The minimum tick must fit in int24 (${INT24_MIN} to ${INT24_MAX}).`);

  if (max === null) err("The maximum tick must be a whole number.");
  else if (max < INT24_MIN || max > INT24_MAX) err(`The maximum tick must fit in int24 (${INT24_MIN} to ${INT24_MAX}).`);

  if (min !== null && max !== null && min >= max) {
    err("The minimum tick must be lower than the maximum tick. The contract reverts with InvalidTickBounds.");
  }

  const valid = !issues.some((i) => i.severity === "error") && min !== null && max !== null;

  if (valid) {
    if (min === input.current.minTick && max === input.current.maxTick) {
      err("These are the current bounds. Nothing would change.");
    }
    if (min! < MIN_TICK || max! > MAX_TICK) {
      warn(
        `Uniswap v4 only supports ticks from ${MIN_TICK} to ${MAX_TICK}. The contract accepts bounds outside that, but no position can use the part beyond it.`,
      );
    }
    if (min! < input.current.minTick || max! > input.current.maxTick) {
      warn("These bounds are wider than the current ones, so new positions will be allowed in ranges that are blocked today.");
    }

    const outside = input.positions.filter(
      (p) => p.tickLower !== null && p.tickUpper !== null && (p.tickLower < min! || p.tickUpper > max!),
    );
    if (outside.length > 0) {
      const ids = outside.map((p) => `#${p.tokenId}`).join(", ");
      warn(
        outside.length === 1
          ? `Position ${ids} has a range outside the new bounds. It is not changed or closed. It keeps its liquidity and can still be decreased and collected.`
          : `Positions ${ids} have ranges outside the new bounds. They are not changed or closed. They keep their liquidity and can still be decreased and collected.`,
      );
    }
  }

  const blocked = issues.some((i) => i.severity === "error");
  return { issues, args: blocked || min === null || max === null ? null : { newMinTick: min, newMaxTick: max } };
}

// --- approveToken ----------------------------------------------------------------------------

export function validateApprove(input: {
  tokenText: string;
  facts: ApprovalFacts | null;
  infrastructureConfigured: boolean;
  paused: boolean;
  expiration: DeadlineChoice;
  reference: bigint;
}): { issues: Issue[]; args: ApproveTokenArgs | null } {
  const parsed = parseAddressInput(input.tokenText, "The token address");
  const issues = [...parsed.issues];
  const err = (m: string) => issues.push(issue("error", m));
  const warn = (m: string) => issues.push(issue("warning", m));

  if (input.paused) err("MandateManager is paused. approveToken reverts with ContractPaused. Unpause first. Revoking still works.");
  if (!input.infrastructureConfigured) err("Position infrastructure is not configured. The contract reverts with InfrastructureNotConfigured.");

  if (parsed.address) {
    const facts = input.facts && sameAddress(input.facts.address, parsed.address) ? input.facts : null;
    if (!facts) {
      err("Reading the token from the chain. Wait for it to finish.");
    } else if (!facts.hasCode) {
      err(
        "There is no contract at this address. The contract would not revert, because a call to an empty account counts as success, but it would approve nothing real.",
      );
    } else {
      if (facts.tokenApproved === true) err("This token is already approved. The contract reverts with TokenAlreadyApproved. Revoke it first to change the expiration.");
      if (facts.tokenApproved === null) err("Could not read whether this token is already approved.");
      if (facts.symbol === null || facts.decimals === null) {
        warn("symbol() or decimals() could not be read, so this may not be a standard ERC-20. Check the address.");
      }
    }
  }

  // Expiration. The contract rejects a past time and uint48 max. This app also bounds how far ahead it goes.
  const expiration = resolveDeadline(input.expiration, input.reference);
  if (expiration === null) {
    err("Choose a valid expiration date and time.");
  } else if (expiration <= input.reference) {
    err("The expiration is not in the future. The contract reverts with InvalidPermitExpiration when it is at or before the block time.");
  } else if (expiration >= UINT48_MAX) {
    err("That expiration is the uint48 maximum or beyond it. That would never expire. The contract rejects it.");
  } else if (expiration > input.reference + MAX_APPROVAL_SECONDS) {
    err("This app only allows an expiration up to 365 days from now, so an approval can never be effectively permanent. Choose an earlier time.");
  }

  const blocked = issues.some((i) => i.severity === "error");
  if (blocked || !parsed.address || expiration === null) return { issues, args: null };
  return { issues, args: { token: parsed.address, permitExpiration: Number(expiration) } };
}

// --- revokeTokenApproval ---------------------------------------------------------------------

export function validateRevoke(input: {
  tokenText: string;
  facts: ApprovalFacts | null;
  infrastructureConfigured: boolean;
}): { issues: Issue[]; token: Address | null } {
  const parsed = parseAddressInput(input.tokenText, "The token address");
  const issues = [...parsed.issues];
  const err = (m: string) => issues.push(issue("error", m));

  if (!input.infrastructureConfigured) err("Position infrastructure is not configured. The contract reverts with InfrastructureNotConfigured.");

  if (parsed.address) {
    const facts = input.facts && sameAddress(input.facts.address, parsed.address) ? input.facts : null;
    if (!facts) err("Reading the token from the chain. Wait for it to finish.");
    else if (facts.tokenApproved === null) err("Could not read whether this token is approved.");
    else if (facts.tokenApproved === false) err("This token is not approved, so there is nothing to revoke. The contract reverts with TokenNotApproved.");
  }

  const blocked = issues.some((i) => i.severity === "error");
  return { issues, token: blocked ? null : parsed.address };
}
