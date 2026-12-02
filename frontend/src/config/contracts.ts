import { getAddress, isAddress, type Address } from "viem";

/**
 * Contract addresses come from NEXT_PUBLIC_* variables.
 * Each name is written out in full, because Next.js only inlines variables it can see literally.
 * Restart `npm run dev` after editing .env.local.
 */
const rawAddresses = {
  mandateManager: process.env.NEXT_PUBLIC_MANDATE_MANAGER_ADDRESS,
  mandateHook: process.env.NEXT_PUBLIC_MANDATE_HOOK_ADDRESS,
  poolManager: process.env.NEXT_PUBLIC_POOL_MANAGER_ADDRESS,
  positionManager: process.env.NEXT_PUBLIC_POSITION_MANAGER_ADDRESS,
} as const;

const variableNames = {
  mandateManager: "NEXT_PUBLIC_MANDATE_MANAGER_ADDRESS",
  mandateHook: "NEXT_PUBLIC_MANDATE_HOOK_ADDRESS",
  poolManager: "NEXT_PUBLIC_POOL_MANAGER_ADDRESS",
  positionManager: "NEXT_PUBLIC_POSITION_MANAGER_ADDRESS",
} as const;

export type ContractKey = keyof typeof rawAddresses;

export type ContractAddresses = Record<ContractKey, Address>;

export type ConfigIssue = {
  variable: string;
  problem: "missing" | "invalid" | "zero";
  message: string;
};

export type ContractConfig =
  | { ok: true; addresses: ContractAddresses }
  | { ok: false; issues: ConfigIssue[] };

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export function parseContractConfig(raw: Record<ContractKey, string | undefined>): ContractConfig {
  const issues: ConfigIssue[] = [];
  const addresses: Partial<ContractAddresses> = {};

  (Object.keys(variableNames) as ContractKey[]).forEach((key) => {
    const variable = variableNames[key];
    const value = raw[key]?.trim();

    if (!value) {
      issues.push({ variable, problem: "missing", message: `${variable} is not set.` });
      return;
    }

    // isAddress with strict: false accepts all-lowercase and valid-checksum values, and rejects a wrong checksum.
    if (!isAddress(value, { strict: false })) {
      issues.push({ variable, problem: "invalid", message: `${variable} is not a valid 20-byte hex address.` });
      return;
    }

    if (value.toLowerCase() === ZERO_ADDRESS) {
      issues.push({ variable, problem: "zero", message: `${variable} is the zero address.` });
      return;
    }

    addresses[key] = getAddress(value);
  });

  if (issues.length > 0) return { ok: false, issues };

  return { ok: true, addresses: addresses as ContractAddresses };
}

export const contractConfig: ContractConfig = parseContractConfig(rawAddresses);
