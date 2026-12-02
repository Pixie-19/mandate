import { formatUnits } from "viem";

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined) {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

/** Deterministic grouping so server and client render the same text. */
export function formatInteger(value: bigint | number) {
  return value.toLocaleString("en-US");
}

/** Uniswap v4 static fees are in hundredths of a basis point. 3000 is 0.30%. */
export function formatPoolFee(fee: number) {
  const dynamicFlag = 0x800000;
  if (fee === dynamicFlag) return "Dynamic";
  return `${(fee / 10_000).toFixed(2)}%`;
}

/** An exact token amount in whole-token units, with grouping on the integer part. */
export function formatTokenAmount(amount: bigint, decimals: number) {
  const [whole, fraction] = formatUnits(amount, decimals).split(".");
  const grouped = BigInt(whole).toLocaleString("en-US");
  return fraction ? `${grouped}.${fraction}` : grouped;
}
