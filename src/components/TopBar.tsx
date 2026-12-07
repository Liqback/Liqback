"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "@/lib/app-context";
import { useTxBusy } from "@/lib/in-flight";
import { AirbagLockup } from "./AirbagLogo";
import { CircuitBreakerBanner } from "./CircuitBreaker";
import { StatusStrip } from "./StatusStrip";
import { ThemeToggle } from "./ThemeToggle";
import { TourButton } from "./tour/TourButton";
import { WalletPill } from "./WalletPill";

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
  const { walletKind, solflare, funding } = useApp();
  const pathname = usePathname();
  const txBusy = useTxBusy();

  return (
    <>
    {/* Top to bottom: the control room's status strip (keeper, each asset, liquidations, the release label),
        then the bar (logo, nav, wallet). Two rows, no third (DECLUTTER_SPEC H7, H8): where the cover lives is
        said by the release label above and in every page's footer, and the traction counts sit with the
        devnet proof on Get Covered and in full on /stats. The status strip scrolls away with the page; the
        bar follows the scroll. `contents` lets what sticks stick to the page rather than to this (short)
        element. */}
    <header className="contents">
      <StatusStrip />
      <div className="sticky top-0 z-20 border-b-[1.5px] border-ink bg-bone" data-part="top-bar">
        {/* On a phone the two rows' middles are 44px apart (36px keys, a 12px gap, 32px links), so each key's
            44px place to tap (`.hit`) is its own; 8px above and below keep those places inside the bar,
            which stays under 100px tall. */}
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-3 gap-y-3 px-4 py-2 sm:flex-nowrap sm:px-6">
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

    </header>
      {banner && (
        <div className={`mx-auto ${width} px-4 sm:px-6`}>
          <CircuitBreakerBanner />
        </div>
      )}
    </>
  );
}
