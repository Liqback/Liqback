"use client";

import Link from "next/link";
import { useAppMaybe } from "@/lib/app-context";
import { brandFor } from "@/lib/brand";
import { GET_COVERED_SUBTITLE, TAGLINE } from "@/lib/config";
import { VENUE_META } from "@/lib/venues/meta";
import { TourHint } from "./tour/TourHint";

/** From this width the cover card sits beside the hero (Tailwind's `lg`), so the CTA has nowhere to scroll to. */
const BESIDE = "(min-width: 1024px)";

/** The words of the headline said in orange: what the product does for you. */
export const TAGLINE_ACCENT = "pays you.";

const scrollTo = (id: string) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  // Move keyboard focus with the scroll so the CTA is not a dead end.
  const target = el.querySelector<HTMLElement>("button.key-primary, button, a, input");
  setTimeout(() => target?.focus({ preventScroll: true }), 450);
};

/**
 * "Try it now": to the instrument. Where the cover card is beside the hero the card is already on screen,
 * so focus goes to its key, and the page moves just far enough to show the key (the card is taller than a
 * laptop screen leaves under the header). Where the page is one column, the page scrolls to the position
 * card, and the cover card follows it.
 */
const toCover = () => {
  if (!window.matchMedia(BESIDE).matches) return scrollTo("protect");
  const card = document.getElementById("cover-quote");
  if (!card) return scrollTo("protect");
  // The key; while it waits (no quote yet, funds on the way), the card's first control a keyboard can reach:
  // Adjust (DECLUTTER_SPEC §1.1: the pills inside it are not on screen while it is closed), else the first pill.
  const target =
    card.querySelector<HTMLElement>("button.key-primary:not(:disabled)") ??
    card.querySelector<HTMLElement>("details[data-part='adjust'] > summary") ??
    card.querySelector<HTMLElement>("button:not(:disabled), a, input");
  (target ?? card).scrollIntoView({ behavior: "smooth", block: "nearest" });
  target?.focus({ preventScroll: true });
};

/** What a first-time visitor asks before tapping, each one true of the product as it runs today. */
const AT_A_GLANCE = ["No wallet needed", "Settles on-chain", "Pays in minutes"];

function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" className="shrink-0 stroke-green" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5l3.2 3.2L13 5" />
    </svg>
  );
}

/**
 * The control room's hero: who it is for, the headline (what it does for you, in orange), one sentence,
 * the two keys and the judges' link, then three facts at a glance. The cover card sits beside it from
 * `lg` up (src/components/ProtectView.tsx places both), so the headline is sized to its own column
 * there (`cqi`), and to the screen below that.
 *
 * Arm → Wick → Paid is the story panel lower on the page (src/components/PayoutStory.tsx), which
 * "How it works" opens.
 */
export function Hero() {
  const app = useAppMaybe();
  const accented = TAGLINE.endsWith(TAGLINE_ACCENT);
  return (
    <section className="@container pb-2 pt-7 sm:pt-9 lg:py-0" data-part="hero">
      <p className="mono text-[12px] font-bold tracking-[0.1em] text-ink-2" data-part="hero-brand">
        {brandFor(VENUE_META[app?.shownVenue ?? "phoenix"].name).toUpperCase()}
      </p>
      <h1 className="font-display mt-[18px] text-[clamp(44px,11.5vw,80px)] font-bold leading-[0.96] tracking-[-0.035em] text-ink lg:text-[clamp(44px,12cqi,80px)]">
        {accented ? TAGLINE.slice(0, -TAGLINE_ACCENT.length) : TAGLINE}
        {accented && <span className="text-orange">{TAGLINE_ACCENT}</span>}
      </h1>
      <p className="mt-[22px] max-w-[38ch] text-[clamp(17px,4.6vw,21px)] font-medium leading-[1.4] text-ink-2" data-part="page-subtitle">
        {GET_COVERED_SUBTITLE}
      </p>
      <div className="mt-[30px] flex flex-wrap items-center gap-x-4 gap-y-3">
        <button
          type="button"
          className="key key-primary w-full px-6 py-4 text-[16px] sm:w-auto"
          onClick={() => {
            // The first "Try it now" funds the wallet (lazily, not on page load: FINAL_SWEEP P2-3).
            app?.funding.request();
            toCover();
          }}
        >
          Try it now — no wallet needed
        </button>
        <button type="button" className="key key-outline w-full px-6 py-4 text-[16px] sm:w-auto" onClick={() => scrollTo("how")}>
          How it works
        </button>
        {/* GUIDE_AND_TOUR_SPEC §3.2 / §5: in the button row, so the first screen keeps its height.
            On a phone the two tour links share one row, in one style (`.tour-links` in globals.css). */}
        <div className="tour-links contents">
          <Link
            href="/guide#judges"
            data-part="judges-link"
            className="inline-flex min-h-[44px] items-center px-1 text-[14px] font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange"
          >
            Judges: 60-second tour →
          </Link>
          {/* DECLUTTER_SPEC §1.5: the first-visit hint, on this row's line where it fits and under it where it does not. */}
          <TourHint />
        </div>
      </div>
      {/* One column on a phone (three short lines), one row from `sm` up. */}
      <ul aria-label="At a glance" data-part="at-a-glance" className="mono mt-[26px] flex flex-col gap-x-[26px] gap-y-2 text-[12px] font-medium uppercase tracking-[0.06em] text-ink-2 sm:flex-row sm:flex-wrap">
        {AT_A_GLANCE.map((fact) => (
          <li key={fact} className="flex items-center gap-2">
            <Check />
            {fact}
          </li>
        ))}
      </ul>
    </section>
  );
}
