"use client";

import { useEffect, useRef } from "react";

/**
 * A row or table that scrolls sideways must be reachable from the keyboard, or what is past its edge is out of
 * reach without a mouse or a finger (WCAG 2.1.1; axe `scrollable-region-focusable`). The element gets a tab stop
 * (and its arrow keys then scroll it) only while its content is wider than it is: a row that fits adds no stop.
 * Give the element a name (`role="group"` + `aria-label`) so the stop says what it is.
 */
export function useScrollFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      if (el.scrollWidth > el.clientWidth + 1) el.tabIndex = 0;
      else el.removeAttribute("tabindex");
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    // The content changes width as live figures arrive, without the box itself changing size.
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, []);
  return ref;
}
