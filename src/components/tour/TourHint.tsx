"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { hintRecord, hintShows, TOUR_HINT_DISMISS, TOUR_HINT_LABEL, TOUR_STORAGE_KEY, tourParam } from "./steps";
import { useTourMaybe } from "./TourButton";

/** What is stored under the tour's key; null when there is nothing, or storage is refused (private mode). */
function stored(): string | null {
  try {
    return localStorage.getItem(TOUR_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The first-visit hint (DECLUTTER_SPEC §1.5, decided Dec 6): a small quiet chip on the home page, "New here?
 * 20-second tour", with a × beside it. The tour is manual: nothing opens it by itself, and this chip is the
 * only thing a first visit adds. It is not a dialog and covers nothing.
 *
 * It shows until the tour has been finished or skipped, or the × is tapped (`airbag.tour.v1`), and not with
 * `?tour=0` or `?tour=1`. It is hidden while the tour is open; the stylesheet also hides it while a dialog
 * (the wallet menu) is open or a cover is armed (`[data-part="tour-hint"]` in globals.css).
 */
export function TourHint({ className = "" }: { className?: string }) {
  const tour = useTourMaybe();
  const pathname = usePathname();
  const open = tour?.open ?? false;
  const [show, setShow] = useState(false);

  // Storage and the address are the browser's: read after the page is running, and again when the tour
  // closes (finished or skipped, the hint does not come back).
  useEffect(() => {
    setShow(hintShows({ pathname, param: tourParam(window.location.search), stored: stored() }));
  }, [pathname, open]);

  if (!tour || !show || open) return null;

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, hintRecord(Date.now(), stored()));
    } catch {
      // Storage refused: the hint is gone for this visit and may show on the next.
    }
  };

  return (
    <span className={`inline-flex items-center rounded-full border border-ink/40 pl-3 pr-1 text-[13px] text-ink ${className}`} data-part="tour-hint">
      <button type="button" className="hit py-1.5 font-medium underline decoration-orange decoration-2 underline-offset-[3px]" onClick={tour.start}>
        {TOUR_HINT_LABEL}
      </button>
      <button type="button" className="hit ml-1 inline-flex h-7 w-7 items-center justify-center text-[15px] leading-none text-ink-2 hover:text-ink" aria-label={TOUR_HINT_DISMISS} onClick={dismiss}>
        ×
      </button>
    </span>
  );
}
