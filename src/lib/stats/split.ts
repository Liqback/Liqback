/**
 * /stats and /proof: pm-AMM activity split into everything and what outside wallets did.
 *
 * "Ours" has one definition, the keeper's (keeper/stats.ts `exclusions`, reason "not-user"): the
 * keeper's own wallet, the test wallets derived from its key (keeper/test-wallets.ts) and the wallets
 * the operator lists in TRACTION_EXCLUDE_WALLETS. Nothing here keeps a second list: every figure is
 * arithmetic on what the keeper already publishes in GET /stats.
 *
 *   all swaps          pmAmm.allSwaps                      every wallet, every pool
 *   ours               excluded.byReason["not-user"]       the wallet check runs first, so this is every swap of ours
 *   outside            all − ours
 *     in demo pools    excluded.byReason.demo
 *     over the cap     excluded.byReason["over-insured"]
 *     unlisted pools   excluded.byReason["unknown-pool"]
 *     on live pools    pmAmm.swaps                         the swaps traction counts
 *
 * The keeper publishes volume and fees for all swaps and for the counted ones only, so the outside
 * wallets' volume and fees are given for live pools (the counted swaps), and labelled so.
 *
 * Pure. An answer whose numbers are missing or do not add up gives null: the page then says
 * "unavailable" instead of a figure it could not check.
 */
import type { PublicStats } from "@keeper/stats";

export interface ActivitySplit {
  /** Every swap in Liqback's pm-AMM markets, our own tests and demo pools included. */
  all: { swaps: number; volumeUsd: number; feesUsd: number };
  /** Swaps by the keeper, its derived test wallets and the operator's listed wallets. */
  ours: { swaps: number };
  /** Swaps by every other wallet. */
  outside: {
    swaps: number;
    /** Of `swaps`: in demo pools (the wick there is simulated). */
    demoSwaps: number;
    /** Of `swaps`: by a wallet holding more cover in the pool than the site sells. */
    overInsuredSwaps: number;
    /** Of `swaps`: in a pool the keeper no longer lists. */
    unknownPoolSwaps: number;
    /** Of `swaps`: on live pools within the cap, which is what traction counts. */
    liveSwaps: number;
    liveVolumeUsd: number;
    liveFeesUsd: number;
  };
}

const count = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
const amount = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);

/** The split from a /stats answer; null when it was not read, lacks a number or does not add up. */
export function activitySplit(s: PublicStats | null | undefined): ActivitySplit | null {
  if (!s || !s.pmAmm || !s.excluded || !s.excluded.byReason) return null;
  const by = s.excluded.byReason;
  const all = count(s.pmAmm.allSwaps);
  const ours = count(by["not-user"]);
  const demo = count(by.demo);
  const over = count(by["over-insured"]);
  const unknown = count(by["unknown-pool"]);
  const live = count(s.pmAmm.swaps);
  const allVolume = amount(s.pmAmm.allVolumeUsd);
  const allFees = amount(s.pmAmm.allFeesUsd);
  const liveVolume = amount(s.pmAmm.volumeUsd);
  const liveFees = amount(s.pmAmm.feesUsd);
  if (all == null || ours == null || demo == null || over == null || unknown == null || live == null) return null;
  if (allVolume == null || allFees == null || liveVolume == null || liveFees == null) return null;
  // Every swap is counted or left out for exactly one reason; an answer where that fails is not shown.
  if (all !== ours + demo + over + unknown + live) return null;
  return {
    all: { swaps: all, volumeUsd: allVolume, feesUsd: allFees },
    ours: { swaps: ours },
    outside: {
      swaps: all - ours,
      demoSwaps: demo,
      overInsuredSwaps: over,
      unknownPoolSwaps: unknown,
      liveSwaps: live,
      liveVolumeUsd: liveVolume,
      liveFeesUsd: liveFees,
    },
  };
}

/** The one line that says who is left out of "outside wallets", the same on /stats and /proof. */
export const OUTSIDE_WALLETS_RULE =
  "Outside wallets are every wallet except three kinds: the keeper's own wallet, the test wallets derived from the keeper's key, and the team and test wallets the operator lists by address.";

/** Where an outside wallet's swaps happened, for the line under the count. */
export function outsideBreakdown(o: ActivitySplit["outside"]): string {
  const n = (v: number) => v.toLocaleString("en-US");
  return `${n(o.liveSwaps)} on live pools · ${n(o.demoSwaps)} in demo pools · ${n(o.overInsuredSwaps)} over the cover cap · ${n(o.unknownPoolSwaps)} in pools the keeper no longer lists`;
}
