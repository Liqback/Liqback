/**
 * A visitor's own accent colour. The site's accent is rescue orange (LOGO_ORANGE): the server always renders
 * it, and every image, icon, link preview and the manifest keep it. A visitor may pick another accent for
 * their own browser; it is applied on top, client-side, by overriding the accent's CSS variables on <html>
 * (--orange, --orange-hover, --on-orange, --hatch). Nothing else is recoloured: red (liquidation) and green
 * (payout) keep their meaning.
 *
 * Accessibility, worked out here for each theme:
 *   - text on the accent (buttons, selected text, pressed pills) is jet ink or white, whichever reaches 4.5:1;
 *   - the accent itself reaches 3:1 against the theme's paper (it draws underlines, focus rings and large
 *     headline words); a colour that does not is nudged darker on paper or lighter in the control room;
 *   - a colour too close to the payout green or the liquidation red is refused.
 * The default is left exactly as it is in both themes.
 */
import { LOGO_MARK_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "./logo";
import { THEME_COLOR, type Theme } from "./theme";

export const DEFAULT_ACCENT = LOGO_ORANGE;
/** localStorage: the visitor's accent, with what it resolves to in each theme. Absent: the default. */
export const ACCENT_KEY = "liqback.accent.v1";
/** Window event when this page changes the accent. */
export const ACCENT_EVENT = "liqback-accent";

/** The curated choices, the default first. None of them sits near the semantic red or green. */
export const SWATCHES: readonly { name: string; hex: string }[] = Object.freeze([
  { name: "Rescue orange (default)", hex: DEFAULT_ACCENT },
  { name: "Signal yellow", hex: "#F5B700" },
  { name: "Cyan", hex: "#00A8E8" },
  { name: "Blue", hex: "#3D6BFF" },
  { name: "Violet", hex: "#8B5CF6" },
  { name: "Magenta", hex: "#E0409A" },
]);

/** Text on the accent: jet ink (the site's ink) first, then white, then pure black. */
export const INK_ON = "#111111";
export const WHITE_ON = "#FFFFFF";
const BLACK_ON = "#000000";

export const TEXT_CONTRAST = 4.5;
export const PAGE_CONTRAST = 3;

/** The semantic colours the accent may not imitate, in both themes (globals.css --red / --green). */
const SEMANTIC: readonly { what: string; hex: string }[] = [
  { what: "the liquidation red", hex: "#DC2626" },
  { what: "the liquidation red", hex: "#F87171" },
  { what: "the payout green", hex: "#059669" },
  { what: "the payout green", hex: "#34D399" },
];
/** How near (Euclidean distance in sRGB, 0 to 441) a colour may come to a semantic one. */
const SEMANTIC_MIN_DISTANCE = 60;

type Rgb = [number, number, number];

/** "#RGB" or "#RRGGBB" (any case, "#" optional) as "#RRGGBB"; null for anything else. */
export function normalizeHex(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) return `#${s.split("").map((c) => c + c).join("")}`.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s}`.toUpperCase();
  return null;
}

export function hexToRgb(hex: string): Rgb {
  const h = normalizeHex(hex);
  if (!h) throw new Error(`not a colour: ${hex}`);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** WCAG 2 relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The text colour for an accent surface: jet ink when it reaches 4.5:1, else white, else pure black (always ≥ 4.58:1 for one of the two). */
export function textOn(hex: string): string {
  if (contrast(INK_ON, hex) >= TEXT_CONTRAST) return INK_ON;
  if (contrast(WHITE_ON, hex) >= TEXT_CONTRAST) return WHITE_ON;
  return contrast(BLACK_ON, hex) >= contrast(WHITE_ON, hex) ? BLACK_ON : WHITE_ON;
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb([h, s, l]: [number, number, number]): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** Mix `hex` toward `to` by `t` (0 to 1) in sRGB. */
export function mix(hex: string, to: string, t: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(to);
  return rgbToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

/**
 * The colour as it can be used on this paper: unchanged when it already reaches 3:1, else the nearest
 * lightness (same hue and saturation) that does, darker on light paper and lighter on dark paper.
 */
export function nudgeForPage(hex: string, page: string): { hex: string; adjusted: boolean } {
  const base = normalizeHex(hex);
  if (!base) throw new Error(`not a colour: ${hex}`);
  if (contrast(base, page) >= PAGE_CONTRAST) return { hex: base, adjusted: false };
  const [h, s, l0] = rgbToHsl(hexToRgb(base));
  const darker = luminance(page) > 0.18;
  for (let i = 1; i <= 100; i++) {
    const l = darker ? l0 - i / 100 : l0 + i / 100;
    if (l < 0 || l > 1) break;
    const next = rgbToHex(hslToRgb([h, s, l]));
    if (contrast(next, page) >= PAGE_CONTRAST) return { hex: next, adjusted: true };
  }
  // Unreachable for a real paper colour (black or white always reaches 3:1 on it), kept for safety.
  return { hex: darker ? "#000000" : "#FFFFFF", adjusted: true };
}

/** What the accent becomes in one theme. */
export interface AccentVariant {
  /** --orange */
  a: string;
  /** --on-orange: text and rules on the accent. */
  on: string;
  /** --orange-hover */
  h: string;
  /** --hatch: the chart's zone tint. */
  t: string;
  /** The colour was moved to reach 3:1 on this paper. */
  adjusted: boolean;
}

export interface StoredAccent {
  v: 1;
  /** The colour the visitor picked. */
  hex: string;
  light: AccentVariant;
  dark: AccentVariant;
}

/** A hover state that keeps the text on it at 4.5:1: 12% darker, or 12% lighter when darker would fail. */
function hoverFor(accent: string, on: string): string {
  const darker = mix(accent, "#000000", 0.12);
  if (contrast(on, darker) >= TEXT_CONTRAST) return darker;
  return mix(accent, "#FFFFFF", 0.12);
}

function variant(hex: string, theme: Theme): AccentVariant {
  const { hex: a, adjusted } = nudgeForPage(hex, THEME_COLOR[theme]);
  const on = textOn(a);
  const [r, g, b] = hexToRgb(a);
  return { a, on, h: hoverFor(a, on), t: `rgba(${r}, ${g}, ${b}, ${theme === "dark" ? 0.2 : 0.14})`, adjusted };
}

/** Why a colour cannot be an accent, or null when it can. */
export function accentRefusal(input: string): string | null {
  const hex = normalizeHex(input);
  if (!hex) return "Enter a colour as #RRGGBB.";
  const rgb = hexToRgb(hex);
  for (const s of SEMANTIC) {
    const o = hexToRgb(s.hex);
    const d = Math.hypot(rgb[0] - o[0], rgb[1] - o[1], rgb[2] - o[2]);
    if (d < SEMANTIC_MIN_DISTANCE) return `Too close to ${s.what}, which keeps its meaning. Pick another colour.`;
  }
  return null;
}

/** The picked colour resolved for both themes; null when it is refused (see accentRefusal). */
export function deriveAccent(input: string): StoredAccent | null {
  const hex = normalizeHex(input);
  if (!hex || accentRefusal(hex)) return null;
  return { v: 1, hex, light: variant(hex, "light"), dark: variant(hex, "dark") };
}

/** True when this is the site's own accent (picking it is a reset). */
export const isDefaultAccent = (hex: string | null | undefined): boolean => normalizeHex(hex) === DEFAULT_ACCENT;

// ---- in the browser ----------------------------------------------------------------------------------------

const VARS = { a: "--orange", on: "--on-orange", h: "--orange-hover", t: "--hatch" } as const;
const HEX6 = /^#[0-9A-Fa-f]{6}$/;
const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, 0\.\d+\)$/;

/** A stored accent that every field of is well-formed, or null. */
export function parseStoredAccent(raw: string | null): StoredAccent | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as StoredAccent;
    const ok = (v: AccentVariant | undefined) => Boolean(v && HEX6.test(v.a) && HEX6.test(v.on) && HEX6.test(v.h) && RGBA.test(v.t));
    return s && s.v === 1 && HEX6.test(s.hex) && ok(s.light) && ok(s.dark) ? s : null;
  } catch {
    return null;
  }
}

/**
 * Inline script for <head>, after the theme's: the stored accent goes on <html> before the first paint, so
 * the server's rescue orange never flashes. Every value is checked against a strict pattern before it is
 * set; anything else leaves the default in place.
 */
export const ACCENT_BOOT = `try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(ACCENT_KEY)})),d=document.documentElement,v=s&&s.v===1&&(d.dataset.theme==="dark"?s.dark:s.light),x=/^#[0-9A-Fa-f]{6}$/;if(v&&x.test(v.a)&&x.test(v.on)&&x.test(v.h)&&/^rgba\\(\\d{1,3}, \\d{1,3}, \\d{1,3}, 0\\.\\d+\\)$/.test(v.t)){d.style.setProperty("${VARS.a}",v.a);d.style.setProperty("${VARS.on}",v.on);d.style.setProperty("${VARS.h}",v.h);d.style.setProperty("${VARS.t}",v.t)}}catch(e){}`;

export function readAccent(): StoredAccent | null {
  try {
    return parseStoredAccent(localStorage.getItem(ACCENT_KEY));
  } catch {
    return null;
  }
}

const currentTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

/** The logo's tile in the accent, as the open tab's icon (the served /icon stays rescue orange). */
function faviconHref(tile: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="${LOGO_TILE_RX}" fill="${tile}"/><path d="${LOGO_MARK_PATH}" fill="#FFFFFF"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function setFavicon(tile: string | null) {
  for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))) {
    if (tile) {
      if (!link.dataset.servedHref) link.dataset.servedHref = link.getAttribute("href") ?? "";
      link.dataset.servedType = link.dataset.servedType ?? link.getAttribute("type") ?? "";
      link.setAttribute("type", "image/svg+xml");
      link.setAttribute("href", faviconHref(tile));
    } else if (link.dataset.servedHref !== undefined) {
      link.setAttribute("href", link.dataset.servedHref);
      if (link.dataset.servedType) link.setAttribute("type", link.dataset.servedType);
      else link.removeAttribute("type");
      delete link.dataset.servedHref;
      delete link.dataset.servedType;
    }
  }
}

/** Put the stored accent (or the default) on the page, for the theme in use now. */
export function applyStoredAccent(): void {
  const root = document.documentElement;
  const s = readAccent();
  const v = s ? s[currentTheme()] : null;
  for (const [k, name] of Object.entries(VARS) as [keyof typeof VARS, string][]) {
    if (v) root.style.setProperty(name, v[k]);
    else root.style.removeProperty(name);
  }
  setFavicon(v ? v.a : null);
}

/** Keep `hex` as this browser's accent (the default clears it). Returns the refusal when it cannot be one. */
export function setAccent(hex: string | null): string | null {
  try {
    if (!hex || isDefaultAccent(hex)) localStorage.removeItem(ACCENT_KEY);
    else {
      const why = accentRefusal(hex);
      if (why) return why;
      const s = deriveAccent(hex);
      if (!s) return "Enter a colour as #RRGGBB.";
      localStorage.setItem(ACCENT_KEY, JSON.stringify(s));
    }
  } catch {
    // Storage blocked (private mode, policy): there is nothing to read the colour back from.
    return "This browser does not allow saving the colour.";
  }
  applyStoredAccent();
  window.dispatchEvent(new Event(ACCENT_EVENT));
  return null;
}

export const resetAccent = (): void => {
  setAccent(null);
};

/** For useSyncExternalStore: this tab's changes and another tab's. */
export function subscribeAccent(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACCENT_KEY || e.key === null) {
      applyStoredAccent();
      onChange();
    }
  };
  window.addEventListener(ACCENT_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ACCENT_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The picked colour ("#RRGGBB"), or null for the default. A string, so useSyncExternalStore can compare it. */
export const readAccentHex = (): string | null => readAccent()?.hex ?? null;
