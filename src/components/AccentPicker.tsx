"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, RotateCcw } from "lucide-react";
import {
  accentRefusal,
  applyStoredAccent,
  contrast,
  DEFAULT_ACCENT,
  deriveAccent,
  INK_ON,
  WHITE_ON,
  normalizeHex,
  readAccentHex,
  resetAccent,
  setAccent,
  subscribeAccent,
  SWATCHES,
  TEXT_CONTRAST,
} from "@/lib/accent";
import { DEFAULT_THEME, readTheme, subscribeTheme, THEME_COLOR, type Theme } from "@/lib/theme";

const serverHex = (): string | null => null;
const serverTheme = (): Theme => DEFAULT_THEME;

/** The visitor's accent ("#RRGGBB"; null: the default), kept in step with this tab and others. */
export function useAccentHex(): string | null {
  return useSyncExternalStore(subscribeAccent, readAccentHex, serverHex);
}

/**
 * Mounted once (Providers): puts the stored accent back after a theme switch, since each theme has its own
 * variant of it (lib/accent.ts). The first paint already has it from the inline boot script.
 */
export function AccentSync() {
  useEffect(() => {
    applyStoredAccent();
    return subscribeTheme(applyStoredAccent);
  }, []);
  return null;
}

/** The swatches, a custom colour and the reset, with what the colour becomes on this theme's paper. */
export function AccentPanel({ part = "accent-panel", className = "" }: { part?: string; className?: string }) {
  const hex = useAccentHex();
  const theme = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const picked = hex ?? DEFAULT_ACCENT;
  const resolved = hex ? deriveAccent(hex)?.[theme] : null;
  const shown = resolved?.a ?? DEFAULT_ACCENT;
  const on = resolved?.on ?? INK_ON;

  const choose = (value: string) => {
    const why = setAccent(value);
    setError(why);
    if (!why) setDraft("");
  };

  return (
    <div className={className} data-part={part}>
      <p className="label" id={`${ids}-title`}>
        Site colour
      </p>
      <p className="mt-1 text-[12px] leading-snug text-ink-2">
        Your accent for this browser only. Red and green keep their meaning: liquidation and payout.
      </p>
      <div role="radiogroup" aria-labelledby={`${ids}-title`} className="mt-3 flex flex-wrap gap-3" data-part="accent-swatches">
        {SWATCHES.map((s) => {
          const checked = picked === s.hex;
          return (
            <button
              key={s.hex}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={s.name}
              title={s.name}
              data-hex={s.hex}
              onClick={() => choose(s.hex)}
              className="hit relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[1.5px] border-edge"
              style={{ background: s.hex }}
            >
              {checked && <Check aria-hidden size={16} strokeWidth={3} style={{ color: deriveAccent(s.hex)?.[theme].on ?? INK_ON }} />}
            </button>
          );
        })}
      </div>
      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const why = accentRefusal(draft);
          if (why) return setError(why);
          choose(normalizeHex(draft)!);
        }}
      >
        <label className="inline-flex shrink-0 items-center" title="Custom colour">
          <span className="sr-only">Custom colour</span>
          <input
            type="color"
            value={picked.toLowerCase()}
            onChange={(e) => choose(e.target.value)}
            className="h-8 w-10 cursor-pointer rounded-md border-[1.5px] border-edge bg-card p-0.5"
            data-part="accent-custom"
          />
        </label>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Colour as #RRGGBB</span>
          <input
            type="text"
            inputMode="text"
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            placeholder={picked}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="mono h-8 w-full rounded-md border-[1.5px] border-edge bg-card px-2 text-[12px] text-ink"
            data-part="accent-hex"
          />
        </label>
        <button type="submit" className="bar-key h-8 px-2.5 text-[12px] font-semibold">
          Apply
        </button>
      </form>
      <p className="mt-2 flex items-center gap-2 text-[11.5px] leading-snug text-ink-2" role="status" data-part="accent-status">
        <span
          aria-hidden
          className="mono inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-[11px] font-bold"
          style={{ background: shown, color: on }}
        >
          Aa
        </span>
        <span>
          {error ? (
            <span className="text-red">{error}</span>
          ) : (
            <>
              <span className="mono">{shown}</span> · text on it {on === INK_ON ? "ink" : on === WHITE_ON ? "white" : "black"}{" "}
              {contrast(on, shown).toFixed(1)}:1 (needs {TEXT_CONTRAST}:1)
              {resolved?.adjusted && (
                <>
                  {" "}
                  · adjusted from <span className="mono">{hex}</span> to read on this theme&apos;s paper ({contrast(shown, THEME_COLOR[theme]).toFixed(1)}:1)
                </>
              )}
            </>
          )}
        </span>
      </p>
      <button
        type="button"
        onClick={() => {
          resetAccent();
          setError(null);
          setDraft("");
        }}
        disabled={!hex}
        className="mt-2 flex items-center gap-1.5 rounded-md px-1 py-1 text-[12.5px] font-semibold text-ink hover:bg-bone disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
        data-part="accent-reset"
      >
        <RotateCcw size={14} aria-hidden /> Reset to default
      </button>
    </div>
  );
}

/** The header's colour key, beside the theme switch (from `sm` up; a phone finds the same panel in the wallet menu). */
export function AccentPicker() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative max-sm:hidden" data-part="accent-picker">
      <button
        type="button"
        aria-label="Site colour"
        title="Site colour"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        data-part="accent-key"
        className="hit bar-key w-9"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="4.5" fill="var(--orange)" stroke="none" />
        </svg>
      </button>
      {open && (
        <div role="dialog" aria-label="Site colour" className="absolute right-0 z-30 mt-2 w-[300px] rounded-xl border-[1.5px] border-ink bg-card p-4">
          <AccentPanel />
        </div>
      )}
    </div>
  );
}
