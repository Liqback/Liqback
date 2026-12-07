"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "@/lib/app-context";
import { CLUSTER_LABEL } from "@/lib/config";
import { fmtNum, fmtUsd } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import { AirbagLockup } from "./AirbagLogo";
import { CircuitBreakerBanner } from "./CircuitBreaker";
import { Skeleton } from "./Skeleton";
import { StatusStrip } from "./StatusStrip";
import { ThemeToggle } from "./ThemeToggle";
import { TourButton } from "./tour/TourButton";
import { WalletPill } from "./WalletPill";

/** What the traction counts leave out (R-TRACT-1, keeper/stats.ts), as /stats says it. */
export const TRACTION_EXCLUDES_NOTE =
  "Only real use counts: our test runs, pools with a simulated wick, the keeper and over-insured wallets are left out. The rule is on /stats.";

/** The two pages, as plain links: the trader's flow is the home page, underwriting has its own. */
export const NAV: { href: string; label: string }[] = [
  { href: "/", label: "Get Covered" },
  { href: "/earn", label: "Earn Yield" },
];

/**
 * The header, and under it the circuit-breaker banner (FINAL_SWEEP J2) while new cover on any asset is
 * paused: one banner, the same on every page. `width` is the page's own column, so the banner lines up
 * with it (the policy pages are narrower). Get Covered places it itself (`banner={false}`), under the
 * hero, so its first screen stays the hero and its buttons.
 */
export function TopBar({ width = "max-w-[1240px]", banner = true }: { width?: string; banner?: boolean } = {}) {
  const { keeper, keeperUnreachable, walletKind, solflare, funding } = useApp();
  const pathname = usePathname();
  const txBusy = useTxBusy();
  const t = keeper?.traction;

  return (
    <>
    {/* Top to bottom: the control room's status strip (keeper, each asset, liquidations, the release label),
        the bar (logo, nav, wallet), then where the cover lives and the traction counts. The status strip
        scrolls away with the page. On a phone only the bar follows the scroll; from `sm` up the bar and the
        row under it stick, as one block. `contents` lets what sticks stick to the page rather than to this
        (short) element. */}
    <header className="contents">
      <StatusStrip />
      <div className="contents sm:sticky sm:top-0 sm:z-20 sm:block sm:border-b-[1.5px] sm:border-ink sm:bg-bone">
      <div className="sticky top-0 z-20 border-b-[1.5px] border-ink bg-bone sm:static sm:z-auto sm:border-b-0 sm:bg-transparent" data-part="top-bar">
        {/* On a phone the two rows' middles are 44px apart (36px keys, a 12px gap, 32px links), so each key's
            44px place to tap (`.hit`) is its own; 8px above and below keep those places inside the bar,
            which stays under 100px tall. */}
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-3 gap-y-3 px-4 py-2 sm:flex-nowrap sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/" aria-label="Airbag home" className="hit inline-flex shrink-0">
              <AirbagLockup size={36} />
            </Link>
          </div>

          {/* Safety-manual nav: plain words, the current page underlined in orange. No pills. */}
          <nav
            aria-label="Main"
            data-tour="nav"
            className="relative order-3 flex w-full items-center justify-center gap-8 sm:order-none sm:ml-8 sm:mr-auto sm:w-auto sm:justify-start"
          >
            {NAV.map((x) => {
              const active = pathname === x.href;
              return (
                <Link
                  key={x.href}
                  href={x.href}
                  aria-current={active ? "page" : undefined}
                  data-part="nav-link"
                  // "Get Covered" is a tap to trade: the wallet gets its test funds now (FINAL_SWEEP P2-3).
                  onClick={x.href === "/" ? funding.request : undefined}
                  className={`hit font-display -top-[2px] py-1 text-[16px] font-semibold tracking-[-0.01em] underline-offset-[7px] ${
                    active
                      ? "text-ink underline decoration-orange decoration-[2.5px]"
                      : "text-ink-2 hover:text-ink hover:underline hover:decoration-ink/30 hover:decoration-[1.5px]"
                  }`}
                >
                  {x.label}
                </Link>
              );
            })}
            {/* On a phone the tour key sits at the end of the nav row, so the logo and wallet keep one row. */}
            <TourButton className="absolute right-0 inline-flex sm:hidden" />
          </nav>

          <div className="flex items-center gap-2">
            {walletKind === "burner" && (
              // Wide screens only (phones connect from the wallet menu). The wrapper does the hiding:
              // `.key` sets its own display and would win over `hidden` on the button itself.
              <span className="hidden lg:inline-flex">
                <button
                  type="button"
                  className="key key-outline px-3 py-2 text-[12px]"
                  // Not locked while waiting: a closed Solflare window never answers, so a second tap must be able to ask again.
                  disabled={txBusy}
                  aria-busy={solflare.connecting}
                  onClick={() => void solflare.connect()}
                  aria-label="Connect Solflare"
                >
                  {solflare.connecting ? "Waiting for Solflare…" : "Connect Solflare"}
                </button>
              </span>
            )}
            <TourButton className="hidden sm:inline-flex" />
            <ThemeToggle />
            <WalletPill />
          </div>
        </div>

        {solflare.connectError && (
          <p role="alert" className="mx-auto max-w-[1240px] px-4 pb-2 text-right text-[12px] text-red sm:px-6">
            {solflare.connectError}
          </p>
        )}
      </div>

      {/* cluster honesty + live on-chain traction (zero is shown as zero) */}
      <div className="border-b border-ink/15 bg-bone sm:border-b-0 sm:border-t sm:bg-transparent" data-part="status-strip">
        {/* On a phone the row is three lines (the cluster line on two, traction), so its spacing is tighter
            there. The release label and the keeper's status are in the status strip at the top. */}
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-6 gap-y-0 px-4 py-1 sm:gap-y-1 sm:px-6 sm:py-1.5">
          <span className="mono text-[10.5px] leading-[1.4] text-ink-3 sm:leading-normal">{CLUSTER_LABEL}</span>
          {/* User traction under R-TRACT-1 (keeper/stats.ts): simulated-wick pools, the keeper, test wallets and
              over-insured wallets are left out, so it can read 0; the proof strip on the page shows the
              system at work. Zero is 0, a first read in flight is a grey bar, a failed one says so.
              The whole bar opens /stats. VOLUME shows on wide screens: a phone keeps one row. */}
          <dl className="mono flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] leading-[1.4] text-ink-3 sm:leading-normal" aria-label="On-chain traction">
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
                  <dt>POLICIES</dt>
                  <dd className="font-bold text-ink">{t ? fmtNum(t.policies, 0) : <Skeleton w="1.2em" />}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt>COVERED</dt>
                  <dd className="font-bold text-ink">{t ? fmtUsd(t.coverUsd, 0) : <Skeleton w="2.4em" />}</dd>
                </div>
                <div className="hidden gap-1.5 sm:flex">
                  <dt>VOLUME</dt>
                  <dd className="font-bold text-ink">{t ? fmtUsd(t.volumeUsd, 0) : <Skeleton w="2.4em" />}</dd>
                </div>
                {/* So a 0 reads as counted, not broken: what R-TRACT-1 leaves out, in a few words. Only where it
                    fits beside the rest (1280px up): below that it wrapped the strip onto another row (640px,
                    1024px), and the bar stays one row. /stats, which the bar opens, says it on every screen. */}
                <div className="hidden gap-1.5 xl:flex" data-part="traction-excludes" title={TRACTION_EXCLUDES_NOTE}>
                  <dt className="sr-only">Not counted</dt>
                  <dd>(OUR TESTS EXCLUDED)</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      </div>
      </div>
    </header>
      {banner && (
        <div className={`mx-auto ${width} px-4 sm:px-6`}>
          <CircuitBreakerBanner />
        </div>
      )}
    </>
  );
}
