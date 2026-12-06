"use client";

import Link from "next/link";
import { useAppMaybe } from "@/lib/app-context";
import { GET_COVERED_SUBTITLE, TAGLINE } from "@/lib/config";
import { AirbagLockup } from "./AirbagLogo";
import { SponsorStrip } from "./SponsorStrip";

const scrollTo = (id: string) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  // Move keyboard focus with the scroll so the CTA is not a dead end.
  const target = el.querySelector<HTMLElement>("button.key-primary, button, a, input");
  setTimeout(() => target?.focus({ preventScroll: true }), 450);
};

/**
 * The product in three beats. Two of Airbag's differentiators are the captions, each said once on the page:
 * cover at your own liquidation price, and payment minutes after the wick (with when the cash is claimable).
 */
const STEPS: { n: string; word: string; line: string; note?: string }[] = [
  { n: "01", word: "Arm", line: "Cover at your exact liquidation price." },
  { n: "02", word: "Wick", line: "Price touches your line." },
  {
    n: "03",
    word: "Paid",
    // FINAL_SWEEP B8: honest for every window (a 24h cover pays at its expiry, not minutes after the wick).
    // No "or cash out now": after a touch the pool stops trading and buys no cover back (config/cashout.ts).
    line: "Payout locks the second it's touched.",
    // A no-break space keeps "5 minutes" on one line on a phone.
    note: "Cash at expiry, from 5\u00a0minutes.",
  },
];

function ArmWickPaid() {
  return (
    <ol
      aria-label="Arm → Wick → Paid"
      data-part="arm-wick-paid"
      className="mt-5 grid max-w-[940px] grid-cols-1 border-y-[1.5px] border-ink sm:mt-6 sm:grid-cols-3"
    >
      {STEPS.map((s, i) => (
        <li
          key={s.word}
          data-step={s.word.toLowerCase()}
          className={`grid grid-cols-[76px_1fr] gap-x-2 py-2 sm:block sm:px-4 sm:py-4 sm:first:pl-0 ${
            i > 0 ? "border-t border-ink/15 sm:border-l sm:border-t-0" : ""
          }`}
        >
          <div className="flex items-baseline gap-2">
            <span className="mono text-[12px] font-bold text-orange">{s.n}</span>
            <span className="font-display text-[19px] font-bold uppercase leading-none tracking-[0.02em] text-ink">{s.word}</span>
            {i < STEPS.length - 1 && (
              <span aria-hidden className="ml-auto hidden text-[19px] leading-none text-orange sm:inline">
                →
              </span>
            )}
          </div>
          <div className="sm:mt-2">
            <p className="text-[14px] font-medium leading-snug text-ink sm:text-[15px]">{s.line}</p>
            {s.note && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2 sm:mt-1 sm:text-[13px]">{s.note}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Hero() {
  const app = useAppMaybe();
  return (
    <section className="pb-6 pt-7 sm:pt-10">
      <AirbagLockup size={44} />
      <h1 className="font-display mt-5 max-w-[15ch] text-[44px] font-bold leading-[0.98] tracking-[-0.03em] text-ink sm:mt-7 sm:text-[68px]">
        {TAGLINE}
      </h1>
      <p className="mt-4 max-w-[70ch] text-[19px] font-medium leading-snug text-ink sm:mt-5 sm:text-[21px]" data-part="page-subtitle">
        {GET_COVERED_SUBTITLE}
      </p>
      <ArmWickPaid />
      <div className="mt-6 flex flex-wrap gap-3 sm:mt-7">
        <button
          type="button"
          className="key key-primary px-6 py-4 text-[16px]"
          onClick={() => {
            // The first "Try it now" funds the wallet (lazily, not on page load: FINAL_SWEEP P2-3).
            app?.funding.request();
            scrollTo("protect");
          }}
        >
          Try it now — no wallet needed
        </button>
        <button type="button" className="key key-outline px-6 py-4 text-[16px]" onClick={() => scrollTo("how-it-works")}>
          How it works
        </button>
        {/* GUIDE_AND_TOUR_SPEC §3.2 / §5: in the button row, so the first screen keeps its height (the proof strip stays
            inside 1440×900). */}
        <Link
          href="/guide#judges"
          data-part="judges-link"
          className="self-center px-1 text-[14px] font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange"
        >
          Judges: 60-second tour →
        </Link>
      </div>
      <SponsorStrip className="mt-6" />
    </section>
  );
}
