/**
 * `/proof`: Hyperliquid pools and the independent check of each one (docs/MULTI_VENUE.md §5). Hyperliquid pools
 * settle on Hyperliquid's mark price as the keeper sampled it, and the receipt on chain carries those samples.
 * Hyperliquid publishes no mark-price history, so the keeper re-derives every resolution from Hyperliquid's public
 * 1-minute TRADE candles within a band, and keeps the verdict with the pool (`crossCheck`). Every verdict is listed,
 * disagreements first. Renders nothing while the keeper's state has no Hyperliquid pool, which is always the case
 * with VENUES.HYPERLIQUID_ENABLED off.
 *
 * `venue="jupiter"` lists Jupiter pools the same way (VENUES.JUPITER_ENABLED, keeper/jup-watch.ts): checked against the
 * rule the keeper's own oracle reads must follow, and against Pyth's candles (src/lib/venues/jupiter-check.ts).
 */
import Link from "next/link";
import { poolLabel } from "@/components/ProofStrip";
import { fmtCstDateTime, fmtNum } from "@/lib/format";
import type { KeeperMarket } from "@/lib/types";
import { HL_TRADE_BAND_REL } from "@/lib/venues/hyperliquid-check";

const LINK = "mono text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange";

const ORDER = { disagrees: 0, unknown: 1, agrees: 2 } as const;
type CheckedVenue = "hyperliquid" | "jupiter";

/** Each venue's words. The figures and rows are the same for both. */
const WORDS: Record<CheckedVenue, { name: string; verdict: Record<"agrees" | "disagrees" | "unknown", string>; labels: [string, string, string]; title: string }> = {
  hyperliquid: {
    name: "Hyperliquid",
    verdict: { agrees: "agrees", disagrees: "DISAGREES", unknown: "trades cannot settle it" },
    labels: ["Trades agree", "Trades disagree", "Trades cannot settle it"],
    title: "Hyperliquid pools, checked against public trades",
  },
  jupiter: {
    name: "Jupiter",
    verdict: { agrees: "agrees", disagrees: "DISAGREES", unknown: "cannot be settled" },
    labels: ["Checks agree", "Checks disagree", "Cannot be settled"],
    title: "Jupiter pools, checked against the keeper's reads and Pyth",
  },
};

export function hlCrossCheckCounts(markets: readonly KeeperMarket[], venue: CheckedVenue = "hyperliquid") {
  const hl = markets.filter((m) => m.venue === venue);
  const resolved = hl.filter((m) => m.resolved);
  const checked = resolved.filter((m) => m.crossCheck);
  const count = (v: "agrees" | "disagrees" | "unknown") => checked.filter((m) => m.crossCheck?.verdict === v).length;
  return { pools: hl.length, resolved: resolved.length, checked: checked.length, agrees: count("agrees"), disagrees: count("disagrees"), unknown: count("unknown") };
}

export function HlCrossCheck({ markets, venue = "hyperliquid" }: { markets: readonly KeeperMarket[]; venue?: CheckedVenue }) {
  const c = hlCrossCheckCounts(markets, venue);
  if (c.pools === 0) return null;
  const w = WORDS[venue];
  const band = `${(HL_TRADE_BAND_REL * 100).toFixed(1)}%`;
  const rows = markets
    .filter((m) => m.venue === venue && m.resolved)
    .sort((a, b) => ORDER[a.crossCheck?.verdict ?? "unknown"] - ORDER[b.crossCheck?.verdict ?? "unknown"] || b.endTs - a.endTs);
  const p = venue === "jupiter" ? "jp" : "hl";
  const figs: { id: string; label: string; value: number; alert?: boolean }[] = [
    { id: `${p}-checked`, label: "Resolved and checked", value: c.checked },
    { id: `${p}-agrees`, label: w.labels[0], value: c.agrees },
    { id: `${p}-disagrees`, label: w.labels[1], value: c.disagrees, alert: c.disagrees > 0 },
    { id: `${p}-unknown`, label: w.labels[2], value: c.unknown },
  ];
  return (
    <section className="card mt-4 px-4 py-5 sm:px-7" aria-labelledby={`proof-${p}-crosscheck`} data-part={`proof-${p}-crosscheck`}>
      <h3 id={`proof-${p}-crosscheck`} className="font-display text-[20px] font-semibold tracking-[-0.01em] text-ink">
        {w.title}
      </h3>
      {venue === "jupiter" ? (
        <p className="mt-1 max-w-[80ch] text-[13.5px] leading-relaxed text-ink-2">
          A Jupiter pool settles on Jupiter&apos;s oracle price as the keeper read it from the oracle account on Solana. Each touch receipt on chain
          names the two reads that decided it: the price, its on-chain publish time, the oracle account and the slot. Jupiter keeps no price
          history, so every resolution is checked again two ways: against the rule the keeper&apos;s own reads must follow, and against Pyth&apos;s
          1-minute candles within {band} when the keeper can read them. Neither shows that the account held those prices at those slots: that
          needs the account&apos;s history from an archive node. Each disagreement is listed here.
        </p>
      ) : (
        <p className="mt-1 max-w-[80ch] text-[13.5px] leading-relaxed text-ink-2">
          A Hyperliquid pool settles on Hyperliquid&apos;s mark price as the keeper sampled it. Each touch receipt on chain carries the samples that
          decided it: the price, Hyperliquid&apos;s own time and the endpoint read. Hyperliquid publishes no mark-price history, so every resolution
          is checked again from its public 1-minute trade candles, within {band}. Each disagreement is listed here.
        </p>
      )}
      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {figs.map((f) => (
          <div key={f.id} className="min-w-0" data-part="proof-fig" data-fig={f.id}>
            <dt className="label text-[10.5px]">{f.label}</dt>
            <dd className={`mono mt-1 text-[20px] font-semibold leading-tight ${f.alert ? "text-red" : "text-ink"}`} data-part="proof-value">
              {fmtNum(f.value, 0)}
            </dd>
          </div>
        ))}
      </dl>
      <ul className="mt-4 flex flex-col gap-2" data-part={`proof-${p}-rows`}>
        {rows.map((m) => {
          const v = m.crossCheck?.verdict ?? null;
          return (
            <li key={m.pda} className="mono text-[11.5px] leading-snug" data-part={`proof-${p}-row`} data-verdict={v ?? "pending"}>
              <Link href={`/cover/${m.pda}`} className={LINK}>
                {poolLabel(m)}
              </Link>
              <span className="text-ink-2">
                {" "}
                · {w.name} · resolved {m.resolved!.side.toUpperCase()} ·{" "}
              </span>
              {v ? (
                <span className={v === "disagrees" ? "font-semibold text-red" : "text-ink"}>
                  {w.verdict[v]}: {m.crossCheck!.reason} ({fmtCstDateTime(m.crossCheck!.checkedAt)})
                </span>
              ) : (
                <span className="text-ink-3">not checked yet</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mono mt-3 text-[10.5px] leading-snug text-ink-3" data-part="proof-field">
        keeper state: markets[venue = {venue}].crossCheck · {fmtNum(c.resolved, 0)} resolved of {fmtNum(c.pools, 0)} in the keeper&apos;s recent window
      </p>
    </section>
  );
}
