"use client";

import { useApp } from "@/lib/app-context";
import { crisisAssets, riskRulesView, UNAVAILABLE } from "@/lib/risk/panel";
import { CRISIS_BANNER_TITLE, SETTLE_AS_USUAL } from "@/lib/risk/regime";
import { SYMBOLS } from "@/lib/types";

const TONE: Record<string, string> = {
  ok: "text-ink",
  warn: "text-orange",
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
                {loading ? "reading…" : r.key === "regime" && r.value !== UNAVAILABLE ? <RegimeChips regimes={v.regimes} /> : r.value}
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

function RegimeChips({ regimes }: { regimes: ReturnType<typeof riskRulesView>["regimes"] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {SYMBOLS.map((s) => {
        const r = regimes[s];
        const cls = r === "CRISIS" ? "badge badge-orange" : r === "ELEVATED" ? "badge" : "badge badge-muted";
        return (
          <span key={s} className={cls} data-regime={s}>
            {s} {r === undefined ? UNAVAILABLE : (r ?? "not measured")}
          </span>
        );
      })}
    </span>
  );
}

/** COVER PAUSED — MARKET VOLATILITY, while any asset is in the CRISIS regime (Option D orange hatch). */
export function CrisisBanner() {
  const { keeper, keeperUnreachable } = useApp();
  const assets = crisisAssets(keeper, keeperUnreachable);
  if (assets.length === 0) return null;
  return (
    <section role="status" aria-label="Cover paused" className="hatch-orange mt-5 rounded-xl px-5 py-4 sm:px-7" data-part="crisis-banner">
      <p className="font-display px-3 text-[18px] font-bold leading-tight tracking-tight text-ink">{CRISIS_BANNER_TITLE}</p>
      <p className="mt-1.5 px-3 text-[13.5px] leading-snug text-ink">
        {assets.map((a) => (
          <span key={a.symbol} className="block">
            <span className="mono font-medium">{a.symbol}</span>: {a.reason ?? "market volatility."}
          </span>
        ))}
        <span className="block text-ink-2">New cover on {assets.map((a) => a.symbol).join(", ")} is paused. {SETTLE_AS_USUAL}</span>
      </p>
    </section>
  );
}
