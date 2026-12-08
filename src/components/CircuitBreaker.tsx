"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app-context";
import {
  andList,
  BREAKER_LOG,
  BREAKER_SANDBOX,
  BREAKER_TITLE,
  BREAKER_VIDEO,
  BREAKER_VIDEO_URL,
  breakerShownFor,
  breakerView,
  CRISIS_LOG_HREF,
  SANDBOX_HREF,
} from "@/lib/risk/breaker";
import type { Sym } from "@/lib/types";
import { RegimeChips } from "./RegimeChip";

/**
 * "Circuit breaker on — Liqback's safety system is working" (FINAL_SWEEP §3 J2): one calm banner, on
 * every page under the header, while new cover on any asset is paused. An orange rule and a shield,
 * never red: the pause is the product doing its job. Nothing while no asset is paused, or while the
 * keeper cannot be read (the header says so).
 *
 * On a phone it opens as two lines (the title, and which assets are paused) with a Details button, so
 * the page's own first screen stays in sight; from `sm` up everything is shown.
 *
 * `asset` (Get Covered, DECLUTTER_SPEC B1): the asset of the position on screen. The banner then shows only
 * while that asset is paused, and says what it always says; a pause on another asset is a chip in the
 * cover card instead. Left out, the banner shows while any asset is paused.
 */
export function CircuitBreakerBanner({ className = "", asset }: { className?: string; asset?: Sym | null }) {
  const { keeper, keeperUnreachable } = useApp();
  const [open, setOpen] = useState(false);
  const v = breakerView(keeper, keeperUnreachable);
  if (!v || !breakerShownFor(v, asset)) return null;
  return (
    <section
      role="status"
      aria-label="Circuit breaker on"
      className={`mt-4 rounded-xl border-[1.5px] border-orange bg-card px-4 py-3 sm:px-6 sm:py-4 ${className}`}
      data-part="crisis-banner"
    >
      <div className="flex items-start gap-3">
        <ShieldCheck size={22} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0 text-ink" data-part="crisis-shield" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-[16px] font-bold leading-tight tracking-tight text-ink sm:text-[18px]">{BREAKER_TITLE}</p>
          <p className="mt-1 text-[13px] leading-snug text-ink sm:hidden" data-part="crisis-summary">
            New cover on {andList(v.assets)} is paused.{" "}
            <button
              type="button"
              className="font-semibold underline decoration-orange decoration-[2px] underline-offset-[3px]"
              aria-expanded={open}
              aria-controls="crisis-details"
              onClick={() => setOpen((o) => !o)}
            >
              {open ? "Hide details" : "Details"}
            </button>
          </p>
          <div id="crisis-details" className={`${open ? "block" : "hidden"} sm:block`} data-part="crisis-details">
            <RegimeChips chips={v.chips} className="mt-2" />
            <p className="mt-2 max-w-[110ch] text-[13px] leading-snug text-ink sm:text-[13.5px]" data-part="crisis-body">
              {v.body.join(" ")}
            </p>
          </div>
          <div className={`mt-3 ${open ? "flex" : "hidden"} flex-wrap gap-2 sm:flex`} data-part="crisis-actions">
            {v.sandbox && (
              <Link href={SANDBOX_HREF} className="key key-ink px-3.5 py-2 text-[13px]" data-part="crisis-sandbox">
                {BREAKER_SANDBOX}
              </Link>
            )}
            <Link href={CRISIS_LOG_HREF} className="key key-outline px-3.5 py-2 text-[13px]" data-part="crisis-log-link">
              {BREAKER_LOG} <span aria-hidden>→</span>
            </Link>
            {BREAKER_VIDEO_URL && (
              <a href={BREAKER_VIDEO_URL} target="_blank" rel="noreferrer" className="key key-outline px-3.5 py-2 text-[13px]" data-part="crisis-video">
                {BREAKER_VIDEO}
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
