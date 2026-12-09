"use client";

import { lazy, Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Wallet } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { useTxBusy } from "@/lib/in-flight";
import { AccentPicker } from "./AccentPicker";
import { AirbagLockup } from "./AirbagLogo";
import { CircuitBreakerBanner } from "./CircuitBreaker";
import { StatusStrip } from "./StatusStrip";
import { ThemeToggle } from "./ThemeToggle";
import { TourButton } from "./tour/TourButton";
import { WalletPill } from "./WalletPill";

/**
 * The wallet picker, fetched the first time it opens (with the Wallet Standard discovery code it uses), so a
 * visitor who stays on the test wallet never downloads either.
 */
const WalletPicker = lazy(() => import("./WalletPicker"));

/** The two pages, as plain links: the trader's flow is the home page, underwriting has its own. */
export const NAV: { href: string; label: string }[] = [
  { href: "/", label: "Get Covered" },
  { href: "/earn", label: "Earn Yield" },
];

/** One of the two links, drawn as a word in the bar (from `sm` up) or as a tab (a phone's tab row). */
function NavLink({ href, label, active, tab, onClick }: { href: string; label: string; active: boolean; tab: boolean; onClick?: () => void }) {
  const shape = tab ? "flex h-11 items-center justify-center" : "hit -top-[2px] py-1";
  const idle = tab ? "text-ink-2" : "text-ink-2 hover:text-ink hover:underline hover:decoration-ink/30 hover:decoration-[1.5px]";
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      data-part="nav-link"
      onClick={onClick}
      className={`font-display ${shape} text-[16px] font-semibold tracking-[-0.01em] underline-offset-[7px] ${
        active ? "text-ink underline decoration-orange decoration-[2.5px]" : idle
      }`}
    >
      {label}
    </Link>
  );
}

/**
 * The header, and under it the circuit-breaker banner (FINAL_SWEEP J2) while new cover on any asset is
 * paused: one banner, the same on every page. `width` is the page's own column, so the banner lines up
 * with it (the policy pages are narrower). Get Covered places it itself (`banner={false}`), under the
 * hero, so its first screen stays the hero and its buttons.
 */
export function TopBar({ width = "max-w-[1240px]", banner = true }: { width?: string; banner?: boolean } = {}) {
  const { walletKind, external, funding } = useApp();
  const pathname = usePathname();
  const txBusy = useTxBusy();

  return (
    <>
    {/* Top to bottom: the control room's status strip (keeper, each asset, liquidations, the release label),
        then the bar (logo, nav, wallet). Two rows, no third (DECLUTTER_SPEC H7, H8): where the cover lives is
        said by the release label above and in every page's footer, and the traction counts sit with the
        devnet proof on Get Covered and in full on /stats. The status strip scrolls away with the page; the
        bar follows the scroll. `contents` lets what sticks stick to the page rather than to this (short)
        element.
        On a phone the bar is one row (logo left; tour, theme and wallet right) and the two pages are a tab
        row under it. Only the bar follows the scroll there: the tabs scroll away with the page, so what stays
        pinned is 52px, with the wallet and the tour always in reach. */}
    <header className="contents">
      <StatusStrip />
      <div className="sticky top-0 z-20 border-b-[1.5px] border-ink bg-bone" data-part="top-bar">
        {/* The keys are 36px in a 52px row at every width, one shape (`.bar-key`), so each key's 44px place to
            tap (`.hit`) stays inside the bar; on a phone the keys are 10px apart so those places do not overlap. */}
        <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-x-3 px-4 py-2 sm:px-6">
          {/* On a phone the logo is what gives way, never below the mark's 36px: the keys on the right keep
              their width from 380px up, and when the row has no room for the wordmark beside them (a wallet
              label such as "Creating wallet…", a long balance) the wordmark drops to a second line that the
              lockup's 36px height cuts off. So no key's place to tap ever lands on the logo's. */}
          <div className="flex min-w-0 items-center gap-3 max-sm:min-w-9">
            <Link href="/" aria-label="Liqback home" className="hit inline-flex shrink-0 max-sm:min-w-0 max-sm:shrink">
              {/* Under 380px the mark stands alone, so the row stays one row. */}
              <AirbagLockup size={36} className="max-sm:h-9 max-sm:min-w-0 max-sm:flex-wrap max-sm:content-start max-sm:overflow-hidden max-sm:gap-2" wordClass="max-[379px]:hidden" />
            </Link>
          </div>

          {/* Safety-manual nav: plain words, the current page underlined in orange. No pills. */}
          <nav aria-label="Main" data-tour="nav" className="relative hidden items-center gap-8 sm:ml-8 sm:mr-auto sm:flex">
            {NAV.map((x) => (
              // "Get Covered" is a tap to trade: the wallet gets its test funds now (FINAL_SWEEP P2-3).
              <NavLink key={x.href} {...x} active={pathname === x.href} tab={false} onClick={x.href === "/" ? funding.request : undefined} />
            ))}
          </nav>

          <div className="flex items-center gap-2.5 min-[380px]:max-sm:shrink-0 sm:gap-2">
            {walletKind === "burner" && (
              // Wide screens only (phones connect from the wallet menu).
              <span className="hidden lg:inline-flex">
                <button
                  type="button"
                  className="bar-key gap-2 px-3 text-[12px] font-semibold"
                  // Not locked while waiting: a closed wallet window never answers, so a second tap must be able to ask again.
                  disabled={txBusy}
                  aria-busy={Boolean(external.connecting)}
                  onClick={external.openPicker}
                  aria-label="Connect wallet"
                >
                  <Wallet size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />
                  {external.connecting ? `Waiting for ${external.connecting}…` : "Connect wallet"}
                </button>
              </span>
            )}
            <TourButton />
            <ThemeToggle />
            <AccentPicker />
            <WalletPill />
          </div>
        </div>

        {external.connectError && !external.pickerOpen && (
          <p role="alert" className="mx-auto max-w-[1240px] px-4 pb-2 text-right text-[12px] text-red sm:px-6">
            {external.connectError}
          </p>
        )}
      </div>
      {/* A phone's two tabs: each half the row and 44px tall, the current page underlined in orange. */}
      <nav aria-label="Main" data-tour="nav" data-part="nav-tabs" className="grid grid-cols-2 border-b border-line bg-bone sm:hidden">
        {NAV.map((x) => (
          <NavLink key={x.href} {...x} active={pathname === x.href} tab onClick={x.href === "/" ? funding.request : undefined} />
        ))}
      </nav>
    </header>
      {external.pickerOpen && (
        <Suspense fallback={null}>
          <WalletPicker />
        </Suspense>
      )}
      {banner && (
        <div className={`mx-auto ${width} px-4 sm:px-6`}>
          <CircuitBreakerBanner />
        </div>
      )}
    </>
  );
}
