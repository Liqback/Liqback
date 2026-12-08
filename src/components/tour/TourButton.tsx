"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { closeInfoTips } from "../InfoTip";
import { TOUR_STEPS, TOUR_STORAGE_KEY, tourRecord } from "./steps";
import { Tour } from "./Tour";

interface TourApi {
  open: boolean;
  step: number;
  /** Opens the tour at step 1 (the header button, the home page's hint chip, `?tour=1`). Nothing else does. */
  start: () => void;
  go: (step: number) => void;
  /** Closes it and remembers how: finished, or skipped. */
  close: (how: "done" | "skipped") => void;
}

const TourContext = createContext<TourApi | null>(null);

export function useTour(): TourApi {
  const t = useContext(TourContext);
  if (!t) throw new Error("useTour outside TourProvider");
  return t;
}

/** The tour where there may be no provider (the hero is also rendered on its own): null then. */
export const useTourMaybe = (): TourApi | null => useContext(TourContext);

/** Focus goes back to whichever "Take the tour" button is on screen (the phone and the desktop header each have one). */
function focusTourButton() {
  const buttons = Array.from(document.querySelectorAll<HTMLElement>("[data-tour-button]"));
  buttons.find((b) => b.getClientRects().length > 0)?.focus({ preventScroll: true });
}

/** The tour's state, and the tour itself, mounted once for every page (GUIDE_AND_TOUR_SPEC §1.1). */
export function TourProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const start = useCallback(() => {
    // The tour and an info tap never show together (DECLUTTER_SPEC §4.7).
    closeInfoTips();
    setStep(0);
    setOpen(true);
  }, []);
  const go = useCallback((n: number) => setStep(Math.max(0, Math.min(TOUR_STEPS.length - 1, n))), []);
  const close = useCallback((how: "done" | "skipped") => {
    setOpen(false);
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, tourRecord(how, Date.now(), localStorage.getItem(TOUR_STORAGE_KEY)));
    } catch {
      // Storage refused (private mode): the tour just may show again next time.
    }
    setTimeout(focusTourButton, 0);
  }, []);
  const api = useMemo(() => ({ open, step, start, go, close }), [open, step, start, go, close]);
  return (
    <TourContext.Provider value={api}>
      {children}
      <Tour />
    </TourContext.Provider>
  );
}

/**
 * The header's "Take the tour" key (§1.2): a drawn question mark in a 36 px key, the same shape as the theme
 * switch beside it, with "Tour" beside the mark from 1024 px, set like "Connect Solflare". Not a toggle: no
 * aria-pressed (the theme switch stays the header's only toggle).
 */
export function TourButton({ className = "" }: { className?: string }) {
  const { start } = useTour();
  return (
    <button
      type="button"
      onClick={start}
      aria-label="Take the tour"
      title="Take the tour"
      data-tour-button
      data-part="tour-button"
      className={`hit bar-key w-9 gap-1.5 text-[12px] font-semibold lg:w-auto lg:pl-2.5 lg:pr-3 ${className}`.trim()}
    >
      {/* A question mark drawn like the theme switch's sun and moon: 18px, a 1.8 stroke, round ends. */}
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" data-part="tour-icon">
        <path d="M7.4 6.8a4.8 4.8 0 0 1 9.3 1.7c0 3.1-4.7 4-4.7 6.9" />
        <path d="M12 20.1h.01" strokeWidth="2.4" />
      </svg>
      <span aria-hidden className="hidden lg:inline">
        Tour
      </span>
    </button>
  );
}
