"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_THEME, readTheme, setTheme, subscribeTheme, THEME_COLOR, type Theme } from "@/lib/theme";

const serverTheme = (): Theme => DEFAULT_THEME;

/** Header switch between the dark control room (default) and bone paper. A toggle button: pressed = dark. */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);
  const dark = theme === "dark";
  // The browser chrome follows the theme in use, whenever the head's own tag was written.
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  }, [theme]);
  return (
    <button
      type="button"
      aria-label="Dark theme"
      aria-pressed={dark}
      title={dark ? "Switch to the light theme" : "Switch to the dark theme"}
      onClick={() => setTheme(dark ? "light" : "dark")}
      data-part="theme-toggle"
      className="hit inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-[1.5px] border-edge bg-card text-ink transition-colors hover:bg-bone"
    >
      {dark ? (
        // In dark: a sun, the way to paper.
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
        </svg>
      ) : (
        // In light: a crescent moon.
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z" />
        </svg>
      )}
    </button>
  );
}
