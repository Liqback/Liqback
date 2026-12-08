import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Card } from "./ui";

/**
 * A cover-pool link that leads nowhere: an address that is not a Solana address at all (the route
 * answers 404 before anything is read), or a real address the keeper knows no pool at. Says so plainly
 * and links nowhere else: no explorer link for an address that is not a pool.
 */
export function PoolNotFound({ address }: { address?: string }) {
  return (
    <>
      <Link href="/" className="mono inline-flex items-center gap-1.5 text-[12px] text-ink-2 underline decoration-ink/30 underline-offset-2">
        <ArrowLeft size={13} aria-hidden /> Back to Liqback
      </Link>
      <Card className="mt-5 max-w-[640px] p-5 sm:p-7" part="pool-not-found">
        <div className="px-3">
          <span className="label">Cover pool</span>
          <h1 className="font-display mt-2 text-[30px] font-bold leading-tight tracking-tight sm:text-[40px]">Pool not found</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
            {address
              ? "The keeper knows no cover pool at this address. Check the link you followed."
              : "This is not a cover-pool address. Check the link you followed."}
          </p>
          {address && <p className="mono mt-2 break-all text-[11.5px] text-ink-3">{address}</p>}
          <p className="mt-5 text-[14px] leading-relaxed text-ink-2">
            <Link href="/" className="underline decoration-orange underline-offset-2">
              Arm cover on Get Covered
            </Link>
            .
          </p>
        </div>
      </Card>
    </>
  );
}
