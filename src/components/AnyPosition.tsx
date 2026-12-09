"use client";

import { useEffect, useState } from "react";
import { ANY_POSITION_REFERENCE } from "@/config/any-position";
import { ANY_POSITION_ASSETS, NOTHING_CHECKED, basisBox, capLine, type AnyCheck, type AnyField, type AnyPositionDraft } from "@/lib/any-position";
import { fmtPct, fmtPrice, sideLabel } from "@/lib/format";
import type { Side, Sym } from "@/lib/types";

/**
 * Any position mode (src/config/any-position.ts, docs/ANY_POSITION.md): the form a trader on any venue types
 * their position into, and the basis-risk box said above Activate. Venue-agnostic: nothing here reads a venue,
 * so it can sit behind a venue picker's "Any position" entry as well as beside the other position sources.
 */

const sameDraft = (a: AnyPositionDraft | null, b: AnyPositionDraft) =>
  a != null && a.symbol === b.symbol && a.side === b.side && a.liq === b.liq && a.margin === b.margin && a.entry === b.entry && a.leverage === b.leverage;

const FIELD =
  "mono w-full min-w-0 rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-2.5 text-[13px] text-ink placeholder:text-ink-3 aria-[invalid=true]:border-red";

export function AnyPositionForm(p: {
  /** The position last put on the card (null before the first time). */
  applied: AnyPositionDraft | null;
  /** The check of `applied` against the live reference price. */
  check: AnyCheck | null;
  /** The reference price now, per asset (the Phoenix mark), for the "how close" line. */
  marks: Partial<Record<Sym, number>>;
  onApply: (d: AnyPositionDraft) => void;
}) {
  const [draft, setDraft] = useState<AnyPositionDraft>(p.applied ?? { symbol: "SOL", side: "long", liq: "", margin: "", entry: "", leverage: "" });
  // A policy opened from My policies puts its own position back in the form.
  useEffect(() => {
    if (p.applied) setDraft(p.applied);
  }, [p.applied]);
  const set = (k: keyof AnyPositionDraft, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  // A refusal is about what is on the card: said only while the form still holds those figures.
  const refusal = p.check && !p.check.ok && sameDraft(p.applied, draft) ? p.check : null;
  const errorFor = (f: AnyField) => (refusal?.field === f ? refusal.reason : null);
  const mark = p.marks[draft.symbol];

  const field = (k: "liq" | "margin" | "entry" | "leverage", label: string, hint: string, placeholder: string) => {
    const err = errorFor(k);
    const id = `any-${k}`;
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="label">
          {label}
        </label>
        <input
          id={id}
          value={draft[k]}
          onChange={(e) => set(k, e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-invalid={err ? true : undefined}
          aria-describedby={`${id}-hint${err ? ` ${id}-err` : ""}`}
          className={FIELD}
          data-part={`any-${k}`}
        />
        <span id={`${id}-hint`} className="text-[11.5px] leading-snug text-ink-3">
          {hint}
        </span>
        {err && (
          <span id={`${id}-err`} role="alert" className="text-[12.5px] leading-snug text-red" data-part="any-refusal">
            {err}
          </span>
        )}
      </div>
    );
  };

  return (
    <form
      className="flex flex-col gap-4"
      data-part="any-position-form"
      onSubmit={(e) => {
        e.preventDefault();
        p.onApply(draft);
      }}
    >
      <p className="text-[13px] leading-snug text-ink-2">
        On a venue Liqback cannot read? Type your position in. The cover pays on {ANY_POSITION_REFERENCE.name}, not on your venue&apos;s price.
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="label">Asset</span>
        <div className="pill-group" role="group" aria-label="Asset">
          {ANY_POSITION_ASSETS.map((s) => (
            <button key={s} type="button" className="pill" aria-pressed={draft.symbol === s} onClick={() => setDraft((d) => ({ ...d, symbol: s }))}>
              {s}
            </button>
          ))}
        </div>
        <span className="label">Side</span>
        <div className="pill-group" role="group" aria-label="Side">
          {(["long", "short"] as const satisfies readonly Side[]).map((s) => (
            <button key={s} type="button" className="pill" aria-pressed={draft.side === s} onClick={() => setDraft((d) => ({ ...d, side: s }))}>
              {sideLabel(s)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field(
          "liq",
          "Liquidation price",
          `From your venue's position screen. Phoenix ${draft.symbol} mark now: ${fmtPrice(draft.symbol, mark)}.`,
          "as your venue shows it",
        )}
        {field("margin", "Margin (USD)", "What liquidation would cost you. Cover % applies to it.", "your margin")}
        {field("entry", "Entry price (optional)", "Shown on the card only.", "optional")}
        {field("leverage", "Leverage (optional)", "Shown on the card only.", "optional")}
      </div>
      {errorFor("price") && (
        <p role="alert" className="text-[12.5px] leading-snug text-red" data-part="any-refusal">
          {errorFor("price")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="key key-ink px-4 py-2.5 text-[13px]" disabled={!draft.liq.trim() || !draft.margin.trim()} data-part="any-apply">
          Use this position
        </button>
        {p.check?.ok && sameDraft(p.applied, draft) && (
          <span className="mono text-[12px] text-ink-2" role="status" data-part="any-closeness">
            {fmtPrice(draft.symbol, p.check.liqPrice)} is {fmtPct(p.check.distancePct, 2)} from the Phoenix mark
          </span>
        )}
      </div>
      <p className="text-[12px] leading-snug text-ink-3" data-part="any-nothing-checked">
        {NOTHING_CHECKED} {capLine()}
      </p>
    </form>
  );
}

/**
 * The basis-risk box: what the cover pays on, that the trader's venue can differ, and the measured gap (or that
 * none is measured). Said whole, above Activate, on every typed-in position (CoverCard `basisNote`).
 */
export function BasisBox(p: { symbol: Sym; side: Side; strike: number | null; liqPrice: number | null }) {
  const b = basisBox(p);
  return (
    <div className="mb-3 rounded-lg border-[1.5px] border-orange bg-bone px-3 py-2.5" role="note" aria-label="Before you buy" data-part="basis-box">
      <p className="text-[14px] font-semibold leading-snug text-ink" data-part="basis-pays">
        {b.pays} {b.differs}
      </p>
      {b.trigger && (
        <p className="mt-1.5 text-[12.5px] leading-snug text-ink-2" data-part="basis-trigger">
          {b.trigger}
        </p>
      )}
      {b.gaps.map((g) => (
        <p key={g} className="mt-1.5 text-[12.5px] leading-snug text-ink-2" data-part="basis-gap">
          {g}
        </p>
      ))}
      <p className="mono mt-1.5 text-[11px] leading-snug text-ink-3" data-part="basis-rule">
        {b.rule}
      </p>
    </div>
  );
}
