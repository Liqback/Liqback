/**
 * Where things sit on the screen. The pinned header covers the top of the page,
 * so "on screen" means between the header's lower edge and the bottom edge.
 */

interface Box {
  top: number;
  bottom: number;
}

/** Gap left between the pinned header and whatever is brought up under it. */
export const HEADER_GAP = 12;

/** True when any part of the box is under the pinned header or below the screen. */
export function offScreen(box: Box, viewportH: number, headerBottom: number): boolean {
  return box.top < headerBottom || box.bottom > viewportH;
}

/** Page scroll position that puts the box's top just under the pinned header. */
export function scrollYBelowHeader(box: Box, scrollY: number, headerBottom: number): number {
  return Math.max(0, Math.round(scrollY + box.top - headerBottom - HEADER_GAP));
}

/** Lower edge of whatever is pinned to the top of the screen right now. */
export function pinnedHeaderBottom(): number {
  // Phone: only the logo-and-tabs row is pinned (the <header> itself is display: contents).
  // Desktop: the whole header is.
  const edges = ["header", "[data-part='top-bar']"].map((sel) => document.querySelector(sel)?.getBoundingClientRect().bottom ?? 0);
  return Math.min(Math.max(0, ...edges), window.innerHeight / 2);
}

/**
 * Scrolls the element up under the header if it is not wholly on screen.
 * Returns true when the page was moved.
 *
 * `jump` goes there at once. Use it when the page is about to change under the
 * scroll: a glide that the layout moves under stops short of where it was sent
 * (seen on a phone: the chart was left half under the header).
 */
export function bringIntoView(el: Element | null, opts: { jump?: boolean } = {}): boolean {
  if (!el) return false;
  const box = el.getBoundingClientRect();
  const headerBottom = pinnedHeaderBottom();
  if (!offScreen(box, window.innerHeight, headerBottom)) return false;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // "instant", not "auto": the page sets scroll-behavior: smooth, which "auto" would follow.
  window.scrollTo({ top: scrollYBelowHeader(box, window.scrollY, headerBottom), behavior: opts.jump || calm ? "instant" : "smooth" });
  return true;
}
