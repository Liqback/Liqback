// /stats traction split: "all pm-AMM activity" beside "outside wallets" (DEV_PROMPT_TONIGHT session 4, item 4).
// The split is arithmetic on the keeper's own /stats answer, so "ours" has one definition: the keeper's.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeStats, type PublicStats, type StatsInput } from "../keeper/stats";
import { ActivitySplit } from "../src/components/ActivitySplit";
import { activitySplit, outsideBreakdown, OUTSIDE_WALLETS_RULE } from "../src/lib/stats/split";
import type { KeeperMarket, PolicyEvent } from "../src/lib/types";

// Made-up addresses: no real wallet is named in a test.
const KEEPER = "KeeperTestAddr11111111111111111111111111111";
const TEAM = "TeamTestAddr1111111111111111111111111111111";
const VISITOR_A = "VisitorTestAddrA111111111111111111111111111";
const VISITOR_B = "VisitorTestAddrB111111111111111111111111111";
const LIVE = "LivePoolTestAddr111111111111111111111111111";
const DEMO = "DemoPoolTestAddr111111111111111111111111111";
const GONE = "GonePoolTestAddr111111111111111111111111111";
const T0 = 1_796_400_000;

const market = (pda: string, demo: boolean): KeeperMarket => ({
  pda,
  marketId: 1,
  name: `ABG:SOL:DN:50.0000:${T0}${demo ? ":D" : ""}`,
  symbol: "SOL",
  dir: "DN",
  strike: 50,
  endTs: T0 + 300,
  demo,
  createdAt: T0,
  minPx: 51,
  maxPx: 52,
  samples: 10,
  touch: null,
  resolved: null,
});

let n = 0;
const ev = (kind: PolicyEvent["kind"], wallet: string, pool: string, yes: number, usdc: number): PolicyEvent => ({
  sig: `sig${++n}`,
  market: pool,
  wallet,
  ts: T0 + 10 + n,
  kind,
  yes,
  usdc,
});

const stats = (events: PolicyEvent[], over: Partial<StatsInput> = {}): PublicStats =>
  computeStats({
    markets: { [LIVE]: market(LIVE, false), [DEMO]: market(DEMO, true) },
    events,
    now: T0 + 1000,
    keeper: KEEPER,
    keeperSol: 5,
    exclude: [KEEPER, TEAM],
    maxPayoutUsdc: 500,
    ...over,
  });

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");
const render = (s: PublicStats | null, unavailable = false) => renderToStaticMarkup(createElement(ActivitySplit, { stats: s, unavailable }));
const cell = (html: string, id: string) => new RegExp(`data-split="${id}"[^]*?data-part="split-value">([^<]*)<`).exec(html)?.[1];

describe("activitySplit: all pm-AMM activity against outside wallets", () => {
  it("is all zeros when nothing has traded: zero is 0, not unavailable", () => {
    const s = activitySplit(stats([]));
    expect(s).toEqual({
      all: { swaps: 0, volumeUsd: 0, feesUsd: 0 },
      ours: { swaps: 0 },
      outside: { swaps: 0, demoSwaps: 0, overInsuredSwaps: 0, unknownPoolSwaps: 0, liveSwaps: 0, liveVolumeUsd: 0, liveFeesUsd: 0 },
    });
  });

  it("shows 0 outside when only the keeper, its tests and the team traded", () => {
    const s = activitySplit(stats([ev("buy", KEEPER, LIVE, 100, 10), ev("buy", TEAM, LIVE, 100, 20), ev("sell", TEAM, DEMO, 50, 5)]))!;
    expect(s.all.swaps).toBe(3);
    expect(s.ours.swaps).toBe(3);
    expect(s.outside).toEqual({ swaps: 0, demoSwaps: 0, overInsuredSwaps: 0, unknownPoolSwaps: 0, liveSwaps: 0, liveVolumeUsd: 0, liveFeesUsd: 0 });
    // The total still carries our own volume: it is labelled as everything, never as traction.
    expect(s.all.volumeUsd).toBe(35);
  });

  it("takes out ours by the keeper's wallet rule only, whatever pool the swap was in", () => {
    const events = [
      ev("buy", KEEPER, LIVE, 100, 10),
      ev("buy", TEAM, DEMO, 100, 10), // ours, in a demo pool: still ours (the wallet check runs first)
      ev("buy", VISITOR_A, LIVE, 100, 4), // outside, live: counted
      ev("sell", VISITOR_A, LIVE, 40, 1.5), // outside, live: counted
      ev("buy", VISITOR_B, DEMO, 250, 9), // outside, demo pool
      ev("buy", VISITOR_B, GONE, 10, 1), // outside, a pool the keeper no longer lists
      ev("buy", VISITOR_B, LIVE, 600, 30), // outside, over the 505 cover cap
      ev("lp-deposit", VISITOR_A, LIVE, 0, 500), // not a swap: in neither count
      ev("claim", VISITOR_A, LIVE, 0, 60), // not a swap
    ];
    const s = activitySplit(stats(events))!;
    expect(s.all.swaps).toBe(7);
    expect(s.ours.swaps).toBe(2);
    expect(s.outside.swaps).toBe(5);
    expect(s.outside.liveSwaps).toBe(2);
    expect(s.outside.demoSwaps).toBe(1);
    expect(s.outside.unknownPoolSwaps).toBe(1);
    expect(s.outside.overInsuredSwaps).toBe(1);
    // The parts are the whole.
    const o = s.outside;
    expect(o.liveSwaps + o.demoSwaps + o.unknownPoolSwaps + o.overInsuredSwaps).toBe(o.swaps);
    expect(s.ours.swaps + o.swaps).toBe(s.all.swaps);
    // Volume and fees: all wallets against outside wallets on live pools.
    expect(s.all.volumeUsd).toBe(65.5);
    expect(o.liveVolumeUsd).toBe(5.5);
    expect(o.liveFeesUsd).toBeCloseTo(0.11, 2); // 2% of the $4 buy, 2/98 of the $1.50 sale
  });

  it("a wallet added to the keeper's list moves from outside to ours, with no second list here", () => {
    const events = [ev("buy", VISITOR_A, LIVE, 100, 4), ev("buy", VISITOR_B, LIVE, 100, 4)];
    expect(activitySplit(stats(events))!.outside.swaps).toBe(2);
    const listed = activitySplit(stats(events, { exclude: [KEEPER, TEAM, VISITOR_B] }))!;
    expect(listed.ours.swaps).toBe(1);
    expect(listed.outside.swaps).toBe(1);
    // The module holds no address and imports no wallet list.
    const src = read("src/lib/stats/split.ts");
    expect(src).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
    expect(src).not.toMatch(/from\s+"[^"]*(test-wallets|env)"/);
  });

  it("is null for a failed read, a missing number or figures that do not add up", () => {
    expect(activitySplit(null)).toBeNull();
    expect(activitySplit(undefined)).toBeNull();
    const good = stats([ev("buy", VISITOR_A, LIVE, 100, 4), ev("buy", KEEPER, LIVE, 100, 4)]);
    expect(activitySplit(good)).not.toBeNull();
    // An older answer without the all-swaps total.
    const noAll = { ...good, pmAmm: { ...good.pmAmm, allSwaps: undefined as unknown as number } };
    expect(activitySplit(noAll)).toBeNull();
    const noReasons = { ...good, excluded: { trades: 1, byReason: undefined as unknown as PublicStats["excluded"]["byReason"] } };
    expect(activitySplit(noReasons)).toBeNull();
    const nan = { ...good, pmAmm: { ...good.pmAmm, allVolumeUsd: Number.NaN } };
    expect(activitySplit(nan)).toBeNull();
    // More of ours than swaps in all: the answer contradicts itself, so nothing is shown from it.
    const tooMany = { ...good, excluded: { ...good.excluded, byReason: { ...good.excluded.byReason, "not-user": 5 } } };
    expect(activitySplit(tooMany)).toBeNull();
    const negative = { ...good, pmAmm: { ...good.pmAmm, swaps: -1 } };
    expect(activitySplit(negative)).toBeNull();
  });

  it("works on an older keeper's recent window (statsFromState marks ours from the feed's test flag)", () => {
    const s = activitySplit(stats([ev("buy", VISITOR_A, DEMO, 10, 1), ev("buy", KEEPER, LIVE, 10, 1)], { scope: "recent" }))!;
    expect(s.outside.swaps).toBe(1);
    expect(s.outside.demoSwaps).toBe(1);
  });
});

describe("the split on /stats", () => {
  it("prints both blocks with labelled figures, and 0 as 0", () => {
    const html = render(stats([ev("buy", KEEPER, LIVE, 100, 1234.5), ev("buy", TEAM, DEMO, 10, 2)]));
    expect(html).toContain("All pm-AMM activity");
    expect(html).toContain("Outside wallets");
    expect(cell(html, "all-swaps")).toBe("2");
    expect(cell(html, "all-volume")).toBe("$1,236.50");
    expect(cell(html, "all-fees")).toBe("$24.73");
    expect(cell(html, "outside-swaps")).toBe("0");
    expect(cell(html, "outside-live-volume")).toBe("$0.00");
    expect(cell(html, "outside-live-fees")).toBe("$0.00");
    expect(html).toContain("0 on live pools · 0 in demo pools · 0 over the cover cap · 0 in pools the keeper no longer lists");
    expect(html).toContain("Ours: 2 of the 2 swaps.");
    expect(html).not.toContain("unavailable");
    // Each figure says what it counts.
    for (const label of ["Swaps, all wallets", "Swap volume, all wallets", "pm-AMM fees, all wallets", "Swaps by outside wallets, every pool", "Their swap volume on live pools", "pm-AMM fees they paid on live pools"]) {
      expect(html, label).toContain(label);
    }
  });

  it("states in one plain line who is excluded", () => {
    const html = render(stats([]));
    expect(html).toContain(OUTSIDE_WALLETS_RULE.replace(/'/g, "&#x27;"));
    expect(OUTSIDE_WALLETS_RULE).toMatch(/keeper's own wallet/);
    expect(OUTSIDE_WALLETS_RULE).toMatch(/test wallets derived from the keeper's key/);
    expect(OUTSIDE_WALLETS_RULE).toMatch(/team and test wallets the operator lists/);
    expect(OUTSIDE_WALLETS_RULE.split(". ").length).toBe(1);
  });

  it("says unavailable for a failed read or an unusable answer, and a grey bar while the first read is in flight", () => {
    const failed = render(null, true);
    for (const id of ["all-swaps", "all-volume", "all-fees", "outside-swaps", "outside-live-volume", "outside-live-fees"]) expect(cell(failed, id), id).toBe("unavailable");
    expect(failed).toContain("Ours: unavailable.");
    expect(failed).not.toMatch(/data-part="split-value">\$?0/);

    const good = stats([ev("buy", VISITOR_A, LIVE, 100, 4)]);
    const broken = render({ ...good, pmAmm: { ...good.pmAmm, allSwaps: 99 } });
    expect(cell(broken, "outside-swaps")).toBe("unavailable");
    expect(cell(broken, "all-swaps")).toBe("unavailable");

    const loading = render(null, false);
    expect(loading).toContain('data-part="skeleton"');
    expect(loading).not.toContain("unavailable");
    expect(loading).not.toMatch(/data-part="split-value">\$?\d/);
  });

  it("outsideBreakdown names every place a swap can be", () => {
    expect(outsideBreakdown({ swaps: 1234, demoSwaps: 1000, overInsuredSwaps: 4, unknownPoolSwaps: 30, liveSwaps: 200, liveVolumeUsd: 0, liveFeesUsd: 0 })).toBe(
      "200 on live pools · 1,000 in demo pools · 4 over the cover cap · 30 in pools the keeper no longer lists",
    );
  });

  it("/stats mounts the split and keeps the names of the two wallet counts", () => {
    const view = read("src/components/StatsView.tsx");
    expect(view).toMatch(/<ActivitySplit\s+stats=\{s\}\s+unavailable=\{unavailable\}\s*\/>/);
    expect(view).toContain('label="Unique cover buyers"');
    expect(view).toContain('label="Underwriter wallets"');
  });
});
