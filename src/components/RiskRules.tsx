"use client";

import { useApp } from "@/lib/app-context";
import { DECLUTTER_N2 } from "@/lib/config";
import { rulesRowLabel, rulesRowNote } from "@/lib/folds";
import { regimeChips } from "@/lib/risk/breaker";
import { riskRulesView, UNAVAILABLE } from "@/lib/risk/panel";
import { Fold } from "./Fold";
import { RegimeChips } from "./RegimeChip";
import { WARN_TEXT } from "./ui";

const TONE: Record<string, string> = {
  ok: "text-ink",
  warn: WARN_TEXT,
  down: "text-ink-3",
  quiet: "text-ink-3",
};

/** Finding 7: a pause sentence is body text; an orange underline under a paragraph reads as an alarm. A rule mark beside it instead. */
const PAUSE_TEXT = "text-ink border-l-2 border-orange pl-2";

/**
 * The sale rules and the keeper's live risk numbers (DEV_POLISH_ROUND P0-3). A failed read says "unavailable".
 * `inCard`: a row inside another card (HOME_SIMPLE's "More about Liqback"), with no card of its own; there it
 * stays closed through a pause too, since the breaker banner and the cover card's chips already say so.
 */
export function RiskRules({ inCard = false }: { inCard?: boolean } = {}) {
  const { keeper, keeperUnreachable } = useApp();
  const loading = keeper === undefined && !keeperUnreachable;
  const v = riskRulesView(keeper, keeperUnreachable);
  const body = (
    <>
      <dl className={`${DECLUTTER_N2 ? "" : "mt-3 "}grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2`}>
        {v.rows.map((r) => (
          <div key={r.key} className="flex min-w-0 flex-col" data-risk={r.key}>
            <dt className="label">{r.label}</dt>
            <dd className={`mono mt-0.5 text-[13px] leading-snug ${r.key === "pause" && r.tone === "warn" ? PAUSE_TEXT : TONE[r.tone]}`}>
              {loading ? "reading…" : r.key === "regime" && r.value !== UNAVAILABLE ? <RegimeChips chips={regimeChips(keeper, keeperUnreachable)} /> : r.value}
            </dd>
          </div>
        ))}
      </dl>
      <ul className="mt-3 list-none text-[12px] leading-snug text-ink-2" data-part="rule-lines">
        {v.rules.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
  // DECLUTTER_SPEC RR1: one row, "Safety rules (8) · max payout $500 per cover"; the live numbers and the rule
  // lines are inside, word for word. A pause is live state: while one is on, the row starts open.
  const maxPayout = v.rows.find((row) => row.key === "max-payout")?.value ?? UNAVAILABLE;
  const pauseOn = !inCard && !loading && v.rows.some((row) => row.key === "pause" && row.tone === "warn");
  return (
    <section className={inCard ? "" : `card mt-5 px-5 sm:px-7 ${DECLUTTER_N2 ? "py-2" : "py-4"}`} aria-label="Risk rules" data-part="risk-rules" data-tour="rules">
      <div className={inCard ? "" : "sm:px-3"}>
        {DECLUTTER_N2 ? (
          <Fold part="rules-fold" label={rulesRowLabel(v.rules.length)} note={rulesRowNote(maxPayout, loading)} defaultOpen={pauseOn}>
            {body}
          </Fold>
        ) : (
          <>
            <span className="label">Risk rules</span>
            {body}
          </>
        )}
      </div>
    </section>
  );
}
