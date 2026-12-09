"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Closes every open tip: sent before another one opens, and when the tour opens (the two never show together). */
export const INFOTIP_CLOSE = "airbag:infotip-close";
export function closeInfoTips() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INFOTIP_CLOSE));
}

/** Under this width the tip is a sheet at the bottom of the screen; from it up, a popover by its key. */
export const INFOTIP_SHEET_BELOW = 768;
const POPOVER_W = 320;
const EDGE = 12;
/** Room a popover is assumed to need under its key; with less (and more above), it opens upward. */
const ROOM = 260;

/**
 * The one info tap (DECLUTTER_SPEC §4.7): an 18px "i" in a circle that opens a title and a few lines.
 * A tap or Enter toggles it; Esc, a tap outside, another tip or the tour closes it. Hover never opens it.
 * Ink only: no accent but a link's underline. Its body is in the page only while it is open, so a closed
 * tip adds no words to the page.
 *
 * Everything in it is phrasing content (spans, links, buttons), so it may sit inside a paragraph; pass
 * children that are spans, not blocks.
 */
export function InfoTip({
  topic,
  title,
  children,
  label,
  part = "info-tip",
  className = "",
}: {
  /** Completes the key's name: "More about {topic}". */
  topic: string;
  title: string;
  children?: ReactNode;
  /** Words shown before the "i", when the key is a line of its own ("See the math"). */
  label?: string;
  part?: string;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const key = useRef<HTMLButtonElement>(null);

  const place = useCallback(() => {
    const k = key.current;
    if (!k || window.innerWidth < INFOTIP_SHEET_BELOW) return setPos(null);
    const r = k.getBoundingClientRect();
    const width = Math.min(POPOVER_W, window.innerWidth - 2 * EDGE);
    const left = Math.max(EDGE, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - EDGE));
    const under = window.innerHeight - r.bottom;
    setPos(under >= ROOM || under >= r.top ? { left, width, top: r.bottom + 8 } : { left, width, bottom: window.innerHeight - r.top + 8 });
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      key.current?.focus({ preventScroll: true });
    };
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener(INFOTIP_CLOSE, close);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    // The popover is fixed to the screen: it follows its key as the page scrolls or the window changes.
    window.addEventListener("scroll", place, { passive: true, capture: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener(INFOTIP_CLOSE, close);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const toggle = () => {
    if (open) return setOpen(false);
    closeInfoTips();
    place();
    setOpen(true);
  };

  return (
    <span ref={wrap} className={`inline-flex items-center align-middle ${className}`} data-part={part}>
      <button
        ref={key}
        type="button"
        className="hit inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2 hover:text-ink"
        // A key with words of its own ("See the math") is named by them, so the name a speech user reads off
        // the screen is the one that works (WCAG 2.5.3); a bare "i" is "More about {topic}".
        aria-label={label ?? `More about ${topic}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        data-part="info-tip-key"
      >
        {label && <span className="underline decoration-ink/30 underline-offset-2">{label}</span>}
        {/* The "i" is drawn by CSS, not written in the page: as text it became part of the key's visible words
            ("See the math i"), which then no longer matched the key's name. */}
        <span
          aria-hidden
          className="mono inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-current text-[11px] font-bold leading-none before:content-['i']"
        />
      </button>
      {open && (
        <span
          id={id}
          role="note"
          aria-label={title}
          style={pos ?? undefined}
          className={
            pos
              ? "fixed z-40 block max-h-[60vh] overflow-y-auto rounded-xl border-[1.5px] border-ink bg-card px-4 py-3 text-left font-sans normal-case tracking-normal"
              : "fixed inset-x-0 bottom-0 z-40 block max-h-[70vh] overflow-y-auto border-t-[1.5px] border-ink bg-card px-5 pb-6 pt-4 text-left font-sans normal-case tracking-normal"
          }
          data-part="info-tip-panel"
          data-sheet={pos ? undefined : "true"}
        >
          <span className="flex items-start justify-between gap-3">
            <strong className="block text-[14px] font-bold leading-snug text-ink" data-part="info-tip-title">
              {title}
            </strong>
            <button
              type="button"
              className="hit -mr-1 -mt-0.5 shrink-0 px-1 text-[16px] leading-none text-ink-2 hover:text-ink"
              aria-label="Close"
              onClick={() => {
                setOpen(false);
                key.current?.focus({ preventScroll: true });
              }}
            >
              ×
            </button>
          </span>
          <span className="mt-1.5 flex flex-col gap-2 text-[13.5px] font-normal leading-snug text-ink-2" data-part="info-tip-body">
            {children}
          </span>
        </span>
      )}
    </span>
  );
}

/** A link inside a tip: ink, underlined with the accent. */
export const TIP_LINK = "font-medium text-ink underline decoration-orange decoration-2 underline-offset-[3px]";
