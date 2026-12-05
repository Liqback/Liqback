// Light (Option D, bone paper) is the default and the only theme a visitor gets unless they pick dark
// with the header toggle. The system's dark-mode setting never switches it. The choice is kept in
// localStorage and applied before first paint by THEME_BOOT, as `data-theme="dark"` on <html>.
// Brand images (favicon, link previews, the payout share card) stay light in both themes.
export type Theme = "light" | "dark";

export const THEME_KEY = "airbag-theme";
const THEME_EVENT = "airbag-theme";

/** The browser chrome colour (meta theme-color) for each theme: the page background. */
export const THEME_COLOR: Record<Theme, string> = { light: "#F4F1EA", dark: "#1C1B19" };

/** Inline script for <head>: runs before the page paints, so a dark choice never flashes light. */
export const THEME_BOOT = `try{if(localStorage.getItem(${JSON.stringify(THEME_KEY)})==="dark"){document.documentElement.dataset.theme="dark";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",${JSON.stringify(THEME_COLOR.dark)})}}catch(e){}`;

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
    if (theme === "dark") localStorage.setItem(THEME_KEY, "dark");
    else localStorage.removeItem(THEME_KEY);
  } catch {
    // Storage blocked (private mode, policy): the theme still changes for this page.
  }
}

/** For useSyncExternalStore. Also follows a choice made in another tab. */
export function subscribeTheme(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY || e.key === null) apply(e.newValue === "dark" ? "dark" : "light");
  };
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
