// Dark (the control room) is the default and the only theme a visitor gets unless they pick light (Option D,
// bone paper) with the header toggle. The system's light/dark setting never switches it. <html> carries
// `data-theme="dark"` from the server (app/layout.tsx); a stored "light" choice takes it off before first
// paint (THEME_BOOT), so neither theme flashes the other.
// Brand images (favicon, link previews, the payout share card) stay light in both themes.
export type Theme = "light" | "dark";

export const DEFAULT_THEME: Theme = "dark";
export const THEME_KEY = "airbag-theme";
const THEME_EVENT = "airbag-theme";

/** The browser chrome colour (meta theme-color) for each theme: the page background. */
export const THEME_COLOR: Record<Theme, string> = { light: "#F4F1EA", dark: "#1C1B19" };

/**
 * Inline script for <head>: runs before the page paints, so a light choice never flashes dark. It does not
 * touch the head's theme-color tag: a tag changed before React takes the page over is not recognised as
 * React's own, and React writes a second one. The header switch sets the tag once the page is running
 * (ThemeToggle), so there is always exactly one.
 */
export const THEME_BOOT = `try{if(localStorage.getItem(${JSON.stringify(THEME_KEY)})==="light"){delete document.documentElement.dataset.theme}}catch(e){}`;

export function readTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function apply(theme: Theme) {
  const root = document.documentElement;
  if (theme === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function setTheme(theme: Theme) {
  apply(theme);
  try {
    // Only the choice that differs from the default is kept.
    if (theme === "light") localStorage.setItem(THEME_KEY, "light");
    else localStorage.removeItem(THEME_KEY);
  } catch {
    // Storage blocked (private mode, policy): the theme still changes for this page.
  }
}

/** For useSyncExternalStore. Also follows a choice made in another tab. */
export function subscribeTheme(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY || e.key === null) apply(e.newValue === "light" ? "light" : DEFAULT_THEME);
  };
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
