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
 * The header's "Take the tour" key (§1.2): a "?" in a 32 px circle, with "Tour" beside it from 1024 px. Not a toggle:
 * no aria-pressed (the theme switch stays the header's only toggle).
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
      className={`hit mono h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border-[1.5px] border-ink bg-card text-[13px] font-bold text-ink transition-colors hover:bg-bone ${className}`}
    >
      <span aria-hidden className="inline-flex h-8 w-8 items-center justify-center lg:w-auto lg:pl-2.5">
        ?
      </span>
      <span aria-hidden className="hidden pr-3 text-[12px] lg:inline">
        Tour
      </span>
    </button>
  );
}
