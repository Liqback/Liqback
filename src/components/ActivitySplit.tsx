import type { ReactNode } from "react";
import type { PublicStats } from "@keeper/stats";
import { fmtNum, fmtUsd } from "@/lib/format";
import { activitySplit, outsideBreakdown, OUTSIDE_WALLETS_RULE } from "@/lib/stats/split";
import { Skeleton } from "./Skeleton";

function Cell({ id, label, value, sub }: { id: string; label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0" data-split={id}>
      <dt className="mono text-[11px] leading-snug text-ink-3">{label}</dt>
      <dd className="mono mt-0.5 text-[17px] font-semibold leading-tight text-ink [overflow-wrap:anywhere]" data-part="split-value">
        {value}
      </dd>
      {sub && <dd className="mono mt-0.5 text-[11px] leading-snug text-ink-3">{sub}</dd>}
    </div>
  );
}

const BLOCK = "min-w-0 rounded-[10px] border border-ink/15 px-3.5 py-3";
const CELLS = "mt-3 grid grid-cols-1 gap-x-4 gap-y-3 min-[520px]:grid-cols-3";

/**
 * /stats: pm-AMM activity as two labelled blocks side by side (one under the other on a phone):
 * everything, and what outside wallets did (src/lib/stats/split.ts). Zero is 0. A read that failed,
 * or an answer whose numbers do not add up, says "unavailable". No state of its own; it is one
 * group of the section's list.
 */
export function ActivitySplit({ stats, unavailable }: { stats: PublicStats | null; unavailable: boolean }) {
  const split = activitySplit(stats);
  // Loaded but not usable is as unavailable as a failed read: never a guessed figure.
  const missing = unavailable || (stats != null && split == null);
  const v = (text: string | undefined, w?: string): ReactNode => (split ? text : missing ? "unavailable" : <Skeleton w={w} />);
  const all = split?.all;
  const out = split?.outside;

  return (
    <div className="min-w-0 min-[420px]:col-span-2 lg:col-span-4" data-part="stats-split" aria-busy={!split && !missing}>
      <dt className="label text-[10.5px]">Who made the swaps</dt>
      <dd className="mt-2">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <section className={BLOCK} aria-labelledby="split-all-title" data-part="split-all">
            <h3 id="split-all-title" className="label text-[10.5px] text-ink-2">
              All pm-AMM activity
            </h3>
            <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">
              Every swap in Liqback&apos;s markets by every wallet: our own tests and demo pools included. Not traction.
            </p>
            <dl className={CELLS}>
              <Cell id="all-swaps" label="Swaps, all wallets" value={v(all && fmtNum(all.swaps, 0))} />
              <Cell id="all-volume" label="Swap volume, all wallets" value={v(all && fmtUsd(all.volumeUsd, 2), "4em")} />
              <Cell id="all-fees" label="pm-AMM fees, all wallets" value={v(all && fmtUsd(all.feesUsd, 2), "4em")} />
            </dl>
          </section>
          <section className={BLOCK} aria-labelledby="split-outside-title" data-part="split-outside">
            <h3 id="split-outside-title" className="label text-[10.5px] text-ink-2">
              Outside wallets
            </h3>
            <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">The same swaps with ours taken out. If nobody outside has traded, it says 0.</p>
            <dl className={CELLS}>
              <Cell
                id="outside-swaps"
                label="Swaps by outside wallets, every pool"
                value={v(out && fmtNum(out.swaps, 0))}
                sub={out && outsideBreakdown(out)}
              />
              <Cell id="outside-live-volume" label="Their swap volume on live pools" value={v(out && fmtUsd(out.liveVolumeUsd, 2), "4em")} />
              <Cell id="outside-live-fees" label="pm-AMM fees they paid on live pools" value={v(out && fmtUsd(out.liveFeesUsd, 2), "4em")} />
            </dl>
          </section>
        </div>
        <p className="mono mt-2.5 text-[11.5px] leading-relaxed text-ink-3" data-part="split-ours">
          {split ? (
            `Ours: ${fmtNum(split.ours.swaps, 0)} of the ${fmtNum(split.all.swaps, 0)} swaps. The keeper does not publish the outside wallets' volume in demo pools, so their volume and fees are given for live pools only.`
          ) : missing ? (
            "Ours: unavailable."
          ) : (
            <Skeleton w="22em" />
          )}
        </p>
        <p className="mt-1.5 max-w-[92ch] text-[13px] leading-relaxed text-ink-2" data-part="split-rule">
          {OUTSIDE_WALLETS_RULE}
        </p>
      </dd>
    </div>
  );
}
