import { shortAddress } from "@/lib/format";

/** Full address in the DOM for copying and for screen readers, with a short form on narrow screens. */
export function AddressText({ address, className }: { address: string; className?: string }) {
  return (
    <span className={className} title={address}>
      <span className="sm:hidden">{shortAddress(address)}</span>
      <span className="hidden break-all sm:inline">{address}</span>
    </span>
  );
}
