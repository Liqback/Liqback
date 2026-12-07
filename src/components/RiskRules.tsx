"use client";

import { useApp } from "@/lib/app-context";
import { regimeChips } from "@/lib/risk/breaker";
import { riskRulesView, UNAVAILABLE } from "@/lib/risk/panel";
import { RegimeChips } from "./RegimeChip";
import { WARN_TEXT } from "./ui";

const TONE: Record<string, string> = {
  ok: "text-ink",
  warn: WARN_TEXT,
  down: "text-ink-3",
  quiet: "text-ink-3",
};

/** The sale rules and the keeper's live risk numbers (DEV_POLISH_ROUND P0-3). A failed read says "unavailable". */
export function RiskRules() {
  const { keeper, keeperUnreachable } = useApp();
  const loading = keeper === undefined && !keeperUnreachable;
  const v = riskRulesView(keeper, keeperUnreachable);
  return (
    <section className="card mt-5 px-5 py-4 sm:px-7" aria-label="Risk rules" data-part="risk-rules" data-tour="rules">
      <div className="px-3">
        <span className="label">Risk rules</span>
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {v.rows.map((r) => (
            <div key={r.key} className="flex min-w-0 flex-col" data-risk={r.key}>
              <dt className="label">{r.label}</dt>
              <dd className={`mono mt-0.5 text-[13px] leading-snug ${TONE[r.tone]}`}>
                {loading ? "reading…" : r.key === "regime" && r.value !== UNAVAILABLE ? <RegimeChips chips={regimeChips(keeper, keeperUnreachable)} /> : r.value}
              </dd>
            </div>
          ))}
        </dl>
        <ul className="mt-3 list-none text-[12px] leading-snug text-ink-2">
          {v.rules.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
