"use client";

import { useState } from "react";
import { useApp } from "@/lib/app-context";
import { SYMBOLS } from "@/lib/types";
import { SURGE_TERMS } from "./guideContent";

/** "Expand all" / "Collapse all" for the FAQ's <details> (GUIDE_AND_TOUR_SPEC §2.7: all closed by default). */
export function FaqToggle() {
  const [all, setAll] = useState(false);
  return (
    <button
      type="button"
      data-part="faq-toggle"
      className="hit mono text-[11.5px] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-ink"
      onClick={() => {
        const next = !all;
        document.querySelectorAll<HTMLDetailsElement>("#faq details").forEach((d) => (d.open = next));
        setAll(next);
      }}
    >
      {all ? "Collapse all" : "Expand all"}
    </button>
  );
}

/**
 * Surge terms (PAUSE_REDUCTION_SPEC §4.5 item 2), said only while the keeper publishes a risk mode per asset, which it
 * does with RISK_MODES_V2 on. Off, the circuit breaker above is the whole story and the guide says nothing more.
 */
export function SurgeNote() {
  const { keeper } = useApp();
  const modes = SYMBOLS.some((s) => {
    const r = keeper?.risk?.[s] as { mode?: unknown } | undefined;
    return r?.mode != null;
  });
  if (!modes) return null;
  return (
    <p className="mt-3 text-[15px] leading-relaxed text-ink-2" data-part="surge-terms">
      {SURGE_TERMS}
    </p>
  );
}
