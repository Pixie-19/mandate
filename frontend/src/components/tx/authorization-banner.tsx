import { AddressText } from "@/components/live/address-text";
import { Notice } from "@/components/live/notice";
import type { ManagerAuthorization } from "@/hooks/use-manager-authorization";

/** Says plainly whether the connected wallet can send, and if not, exactly why. */
export function AuthorizationBanner({ auth }: { auth: ManagerAuthorization }) {
  if (auth.ready) {
    return (
      <Notice tone="success" title={`Connected wallet is the ${auth.role}`}>
        <p>
          <AddressText address={auth.account} /> matches MandateManager.{auth.role}(). Transactions will be signed in
          your wallet.
        </p>
      </Notice>
    );
  }

  const neutral = auth.reason === "loading" || auth.reason === "disconnected";

  return (
    <Notice tone={neutral ? "neutral" : "warning"} role={neutral ? "status" : "alert"} title={auth.title}>
      {auth.message}
    </Notice>
  );
}
