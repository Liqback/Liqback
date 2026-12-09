/**
 * Small shared state for the trigger moment (./moment), outside React so any component can set it:
 *
 *   prefs     the visitor's alert settings, kept in localStorage: sound muted, live touch toasts on or off
 *   holds     reasons to keep the moment and the toasts back for now: the demo wick still playing, a purchase
 *             in progress. Keyed, so each place clears only its own.
 *   touches   a touch the keeper answered with that `/state` may not list yet (the demo wick's own answer)
 *   shown     policies whose centred moment has been shown, kept in localStorage so a reload never repeats it
 */
import { useSyncExternalStore } from "react";
import type { TouchProof } from "../types";

export interface AlertPrefs {
  /** The lock sound is off. */
  muted: boolean;
  /** Toasts for touches on other covers are on. */
  feed: boolean;
}

export const PREFS_KEY = "liqback.alerts.v1";
export const SHOWN_KEY = "liqback.trigger-shown.v1";
export const DEFAULT_PREFS: AlertPrefs = { muted: false, feed: true };

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Read stored prefs; anything missing or malformed falls back to the default. */
export function parsePrefs(raw: string | null): AlertPrefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<AlertPrefs>) : {};
    return {
      muted: typeof v.muted === "boolean" ? v.muted : DEFAULT_PREFS.muted,
      feed: typeof v.feed === "boolean" ? v.feed : DEFAULT_PREFS.feed,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

let prefs: AlertPrefs | null = null;
const readPrefs = (): AlertPrefs => {
  if (prefs) return prefs;
  try {
    prefs = parsePrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    prefs = DEFAULT_PREFS;
  }
  return prefs;
};

export function setAlertPrefs(patch: Partial<AlertPrefs>): void {
  prefs = { ...readPrefs(), ...patch };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode: the choice lasts for this page.
  }
  emit();
}

export const useAlertPrefs = (): AlertPrefs => useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_PREFS);

// ---- holds ---------------------------------------------------------------------

const holds = new Set<string>();
let holdSnapshot = false;

/** Keep the moment and the feed back while `on` (each caller its own `key`). */
export function setAlertHold(key: string, on: boolean): void {
  const had = holds.has(key);
  if (on === had) return;
  if (on) holds.add(key);
  else holds.delete(key);
  holdSnapshot = holds.size > 0;
  emit();
}

export const isAlertHeld = (key?: string): boolean => (key ? holds.has(key) : holds.size > 0);
export const useAlertHeld = (): boolean => useSyncExternalStore(subscribe, () => holdSnapshot, () => false);

// ---- touches the keeper answered with ------------------------------------------

let touches: ReadonlyMap<string, TouchProof> = new Map();

export function reportTouch(market: string, touch: TouchProof): void {
  const next = new Map(touches);
  next.set(market, touch);
  touches = next;
  emit();
}

export const useReportedTouches = (): ReadonlyMap<string, TouchProof> => useSyncExternalStore(subscribe, () => touches, () => touches);

// ---- moments already shown -------------------------------------------------------

export function loadShown(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Remember these policies' moments as shown (the newest 200 are kept). */
export function saveShown(shown: ReadonlySet<string>): void {
  try {
    localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown].slice(-200)));
  } catch {
    // non-fatal
  }
}
