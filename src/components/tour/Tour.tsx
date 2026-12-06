"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { shouldAutoStart, TOUR_STEPS, TOUR_STORAGE_KEY, tourParam, type TourStep } from "./steps";
import { useTour } from "./TourButton";

const PAD = 8;
const MARGIN = 12;
const CARD_W = 360;
/** Below this width the card is a bottom sheet (§1.1.4). */
const SHEET_BELOW = 768;
/** Room above a target on a phone: the sticky two-row header. */
const PHONE_TOP = 120;
/** How long a step waits for its anchors before it shows centred with no spotlight (§1.1.5). */
const MISSING_AFTER_MS = 1500;
/** The auto-start waits this long after the proof strip and the wallet pill render (§1.1.10). */
const AUTO_DELAY_MS = 1200;

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

const anchorEls = (anchor: string) => Array.from(document.querySelectorAll(`[data-tour="${anchor}"]`)).filter(visible);

const union = (els: Element[]): Box | null => {
  if (els.length === 0) return null;
  const rs = els.map((e) => e.getBoundingClientRect());
  const top = Math.min(...rs.map((r) => r.top));
  const left = Math.min(...rs.map((r) => r.left));
  const bottom = Math.max(...rs.map((r) => r.bottom));
  const right = Math.max(...rs.map((r) => r.right));
  return { top, left, width: right - left, height: bottom - top };
};

/**
 * What a step spotlights: its anchors together, or the first anchor alone when together they would be taller than
 * most of the screen (the Risk Rules block and the proof strip sit far apart). A step whose first anchor is missing
 * and that has a fallback (Guardian not mounted) shows the fallback's words over the rest.
 */
function resolve(step: TourStep): { els: Element[]; title: string; body: string } {
  const per = step.anchors.map(anchorEls);
  let title = step.title;
  let body = step.body;
  let groups = per;
  if (step.fallback && per.length > 1 && per[0].length === 0) {
    title = step.fallback.title;
    body = step.fallback.body;
    groups = per.slice(1);
  }
  let els = groups.flat();
  const box = union(els);
  if (box && box.height > window.innerHeight * 0.6) {
    const first = groups.find((g) => g.length > 0);
    if (first) els = first;
  }
  return { els, title, body };
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scroll a target into view: centred on a wide screen, into the upper half under the sticky header on a phone. */
function bringIntoView(box: Box) {
  const phone = window.innerWidth < SHEET_BELOW;
  const vh = window.innerHeight;
  const target = phone
    ? window.scrollY + box.top - PHONE_TOP
    : window.scrollY + box.top - Math.max(80, (vh - box.height) / 2);
  window.scrollTo({ top: Math.max(0, target), behavior: reducedMotion() ? "auto" : "smooth" });
}

/** The guided tour (GUIDE_AND_TOUR_SPEC §1): a spotlight, a card or a phone bottom sheet, keyboard and focus. */
export function Tour() {
  const { open, step, start, go, close } = useTour();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [missing, setMissing] = useState(false);
  const [words, setWords] = useState<{ title: string; body: string } | null>(null);
  const [vw, setVw] = useState(1440);
  const [vh, setVh] = useState(900);
  const cardRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [cardH, setCardH] = useState(260);
  const startedRef = useRef(false);

  useEffect(() => setMounted(true), []);

  // ?tour=1 starts it on any page; the first visit to the home page starts it once (§1.1.10).
  useEffect(() => {
    if (startedRef.current) return;
    const param = tourParam(window.location.search);
    if (param === "1") {
      startedRef.current = true;
      start();
      return;
    }
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(TOUR_STORAGE_KEY);
    } catch {
      stored = "unavailable";
    }
    if (!shouldAutoStart({ pathname, param, stored, webdriver: Boolean(navigator.webdriver) })) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const poll = setInterval(() => {
      tries += 1;
      const ready = document.querySelector('[data-tour="proof"]') && document.querySelector('[data-tour="wallet"]');
      if (!ready && tries < 50) return;
      clearInterval(poll);
      timer = setTimeout(() => {
        // Never over an open wallet menu or an armed cover.
        const busy = document.querySelector('[role="dialog"]') || document.body.innerText.includes("AIRBAG ARMED");
        if (busy || startedRef.current) return;
        startedRef.current = true;
        start();
      }, AUTO_DELAY_MS);
    }, 200);
    return () => {
      clearInterval(poll);
      if (timer) clearTimeout(timer);
    };
  }, [pathname, start]);

  const current = TOUR_STEPS[step];

  const measure = useCallback(() => {
    if (!open) return;
    setVw(window.innerWidth);
    setVh(window.innerHeight);
    const r = resolve(current);
    setWords({ title: r.title, body: r.body });
    setBox(union(r.els));
  }, [open, current]);

  // Each step: find its anchors (waiting up to 1.5 s), scroll them into view, then keep the spotlight on them.
  useEffect(() => {
    if (!open) return;
    setVw(window.innerWidth);
    setVh(window.innerHeight);
    setMissing(false);
    setBox(null);
    const first = resolve(current);
    setWords({ title: first.title, body: first.body });
    if (current.anchors.length === 0) {
      setMissing(true);
      return;
    }
    let cancelled = false;
    const began = Date.now();
    let settle: ReturnType<typeof setTimeout> | undefined;
    const find = () => {
      if (cancelled) return;
      const r = resolve(current);
      const b = union(r.els);
      if (!b) {
        if (Date.now() - began >= MISSING_AFTER_MS) setMissing(true);
        else settle = setTimeout(find, 150);
        return;
      }
      setWords({ title: r.title, body: r.body });
      bringIntoView(b);
      measure();
      settle = setTimeout(measure, 350);
    };
    find();
    return () => {
      cancelled = true;
      if (settle) clearTimeout(settle);
    };
  }, [open, current, measure]);

  // Re-measure on scroll, resize and when the target itself changes size (rAF-throttled).
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const onChange = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", onChange, { passive: true });
    window.addEventListener("resize", onChange);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onChange) : null;
    if (ro) for (const a of current.anchors) anchorEls(a).forEach((el) => ro.observe(el));
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
      ro?.disconnect();
    };
  }, [open, current, measure]);

  // Focus the step's heading, so a screen reader reads each step and the keys act on the card.
  useEffect(() => {
    if (open) headingRef.current?.focus({ preventScroll: true });
  }, [open, step]);

  // The card's height, for placing it above a target: it changes with the step's words and the screen width.
  useLayoutEffect(() => {
    if (open && cardRef.current) setCardH(cardRef.current.offsetHeight);
  }, [open, step, words, vw]);

  const last = step === TOUR_STEPS.length - 1;
  const next = useCallback(() => (last ? close("done") : go(step + 1)), [last, close, go, step]);
  const back = useCallback(() => go(step - 1), [go, step]);

  // Esc skips, ← and → step; Enter works on the focused button by itself.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close("skipped");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft" && step > 0) {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step, next, back, close]);

  if (!mounted || !open) return null;

  const sheet = vw < SHEET_BELOW;
  const spot = !missing && box ? box : null;
  const n = step + 1;
  const total = TOUR_STEPS.length;
  const title = words?.title ?? current.title;
  const body = words?.body ?? current.body;

  // Desktop placement: below the target, else above, else beside it; always inside the screen.
  let cardStyle: React.CSSProperties;
  if (sheet) {
    cardStyle = { left: MARGIN, right: MARGIN, bottom: `calc(${MARGIN}px + env(safe-area-inset-bottom))`, maxHeight: "46vh" };
  } else if (!spot) {
    cardStyle = { width: CARD_W, left: Math.max(MARGIN, (vw - CARD_W) / 2), top: Math.max(MARGIN, (vh - cardH) / 2) };
  } else {
    const below = spot.top + spot.height + PAD + MARGIN;
    const above = spot.top - PAD - MARGIN - cardH;
    let top: number;
    let left = spot.left;
    if (below + cardH <= vh - MARGIN) top = below;
    else if (above >= MARGIN) top = above;
    else {
      top = Math.max(MARGIN, Math.min(vh - cardH - MARGIN, spot.top));
      left = spot.left + spot.width + PAD + MARGIN <= vw - CARD_W - MARGIN ? spot.left + spot.width + PAD + MARGIN : spot.left - PAD - MARGIN - CARD_W;
    }
    left = Math.max(MARGIN, Math.min(vw - CARD_W - MARGIN, left));
    top = Math.max(MARGIN, Math.min(vh - cardH - MARGIN, top));
    cardStyle = { width: CARD_W, left, top };
  }

  const titleId = `tour-title-${current.id}`;
  const bodyId = `tour-body-${current.id}`;
  const motion = reducedMotion() ? "" : "transition-[top,left,width,height] duration-200";

  return createPortal(
    <div data-part="tour">
      {/* Swallows stray clicks so nothing is bought mid-tour; does not close the tour. */}
      <div aria-hidden className="fixed inset-0 z-[60]" data-part="tour-backdrop" style={spot ? undefined : { background: "rgba(17,17,17,.62)" }} />
      {spot && (
        <div
          aria-hidden
          data-tour-spotlight
          className={`pointer-events-none fixed z-[61] rounded-[12px] ${motion}`}
          style={{
            top: spot.top - PAD,
            left: spot.left - PAD,
            width: spot.width + PAD * 2,
            height: spot.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgba(17,17,17,.62)",
            outline: "2px solid var(--orange)",
          }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-part="tour-card"
        className={`fixed z-[62] flex flex-col overflow-hidden rounded-[14px] border-[1.5px] border-ink bg-card text-ink shadow-[0_10px_30px_rgba(17,17,17,.25)] ${sheet ? "" : motion}`}
        style={cardStyle}
      >
        <div className="min-h-0 overflow-y-auto px-5 pb-3 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono text-[10.5px] font-bold tracking-[0.1em] text-orange" data-part="tour-eyebrow">
              STEP {n} OF {total}
            </span>
            {current.chip && <span className="badge badge-orange px-1.5 py-[2px] text-[9.5px] leading-none">{current.chip}</span>}
          </div>
          <span className="sr-only" aria-live="polite">
            Step {n} of {total}
          </span>
          <h2 ref={headingRef} id={titleId} tabIndex={-1} className="font-display mt-2 text-[19px] font-bold leading-snug tracking-tight outline-none">
            {title}
          </h2>
          <p id={bodyId} className="mt-2 text-[14px] leading-snug text-ink-2">
            {body}
          </p>
          {current.note && <p className="mt-2 text-[12px] leading-snug text-ink-3">{current.note}</p>}
          {current.links && (
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">
              {current.links.map((l) => (
                <Link
                  key={l.href + l.label}
                  href={l.href}
                  onClick={() => close(last ? "done" : "skipped")}
                  className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange"
                >
                  {l.label}
                </Link>
              ))}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-ink/15 px-5 py-3">
          <button type="button" onClick={() => close("skipped")} className="mono mr-auto text-[12px] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-ink">
            Skip tour
          </button>
          {step > 0 && (
            <button type="button" onClick={back} className="key key-outline px-3.5 py-2 text-[13px]">
              Back
            </button>
          )}
          <button type="button" onClick={next} className="key key-primary px-4 py-2 text-[13px]">
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
