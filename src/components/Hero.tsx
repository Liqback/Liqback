"use client";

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

export function Hero() {
  return (
    <section className="pb-8 pt-10 sm:pt-14">
      <AirbagLockup size={44} />
      <h1 className="font-display mt-7 max-w-[15ch] text-[44px] font-bold leading-[0.98] tracking-[-0.03em] text-ink sm:text-[68px]">
        {TAGLINE}
      </h1>
      <p className="mt-5 max-w-[70ch] text-[19px] font-medium leading-snug text-ink sm:text-[21px]" data-part="page-subtitle">
        {GET_COVERED_SUBTITLE}
      </p>
      <p className="mt-4 max-w-[62ch] text-[17px] leading-relaxed text-ink-2">
        One-click crash cover for Solana perps. Arm your position before a wick hits your liquidation line — if the
        price touches your strike during the window, your payout locks in. Claimable at settlement.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" className="key key-primary px-6 py-4 text-[16px]" onClick={() => scrollTo("protect")}>
          Try the demo — no wallet needed
        </button>
        <button type="button" className="key key-outline px-6 py-4 text-[16px]" onClick={() => scrollTo("how-it-works")}>
          How it works
        </button>
      </div>
      <SponsorStrip className="mt-8" />
    </section>
  );
}
