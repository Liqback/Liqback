"use client";

import Link from "next/link";
import { useAppMaybe } from "@/lib/app-context";
import { fmtNum, fmtUsd } from "@/lib/format";
import { Skeleton } from "./Skeleton";

/** What the traction counts leave out (R-TRACT-1, keeper/stats.ts), as /stats says it. */
export const TRACTION_EXCLUDES_NOTE =
  "Only real use counts: our test runs, pools with a simulated wick, the keeper and wallets over the cap are left out. The rule is on /stats.";

/**
 * User traction under R-TRACT-1 (keeper/stats.ts): simulated-wick pools, the keeper, test wallets and
 * over-insured wallets are left out, so it can read 0. Zero is 0, a first read in flight is a grey bar, a
 * failed one says "unavailable". The label opens /stats, which has every number.
 *
 * It sits with the devnet proof on Get Covered (DECLUTTER_SPEC H8), not in the header: there it read
 * "0 wallets" a screen above "345 pools", and the two are both true only side by side, with what the
 * count leaves out said next to it on every screen size.
 */
export function TractionBar({ className = "" }: { className?: string }) {
  const app = useAppMaybe();
  if (!app) return null;
  const { keeper, keeperUnreachable } = app;
  const t = keeper?.traction;
  return (
    <dl className={`mono flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] leading-[1.4] text-ink-3 ${className}`} aria-label="On-chain traction" data-part="traction-bar">
      {!t && keeperUnreachable ? (
        <div className="flex gap-1.5">
          <dt>TRACTION</dt>
          <dd className="font-bold text-ink" data-part="traction-unavailable">
            unavailable
          </dd>
        </div>
      ) : (
        <>
          <div className="flex gap-1.5">
            <dt title="Unique wallets that bought cover in a live devnet pool. Identity is not verified.">
              <Link href="/stats" className="hover:text-ink hover:underline" data-part="traction-link">
                <span className="hidden sm:inline">UNIQUE </span>WALLETS (DEVNET)
              </Link>
            </dt>
            <dd className="font-bold text-ink">{t ? fmtNum(t.wallets, 0) : <Skeleton w="1.2em" />}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt title="Covers bought, as /stats counts them">COVERS</dt>
            <dd className="font-bold text-ink">{t ? fmtNum(t.policies, 0) : <Skeleton w="1.2em" />}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt title="Payout bought, in mUSDC: Cover volume on /stats">COVER BOUGHT</dt>
            <dd className="font-bold text-ink">{t ? fmtUsd(t.coverUsd, 0) : <Skeleton w="2.4em" />}</dd>
          </div>
          {/* Buys only, as /stats counts "Premiums paid" (volumeUsd adds sell-backs). A keeper older than the
              figure does not send it: then the item is left out rather than show the other figure under its name. */}
          {(!t || typeof t.premiumsUsd === "number") && (
            <div className="hidden gap-1.5 sm:flex">
              <dt title="mUSDC paid for cover: Premiums paid on /stats">PREMIUMS</dt>
              <dd className="font-bold text-ink">{t && typeof t.premiumsUsd === "number" ? fmtUsd(t.premiumsUsd, 0) : <Skeleton w="2.4em" />}</dd>
            </div>
          )}
          {/* So a 0 reads as counted, not broken: what R-TRACT-1 leaves out, in a few words, on every screen. */}
          <div className="flex gap-1.5" data-part="traction-excludes" title={TRACTION_EXCLUDES_NOTE}>
            <dt className="sr-only">Not counted</dt>
            <dd>(OUR TESTS EXCLUDED)</dd>
          </div>
        </>
      )}
    </dl>
  );
}
