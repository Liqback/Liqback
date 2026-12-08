/**
 * Portfolio (src/lib/portfolio.ts): covered / pool open / not covered per position, the estimate, the
 * notification line, and that the Liqback for Phoenix extension reads the same states and words.
 * No network: positions and pools are built inline or read from extension/fixtures (recorded from the
 * live site on 2026-12-08).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { embedQuote } from "@/lib/embed/card";
import {
  PORTFOLIO_FOOT,
  PORTFOLIO_LABEL,
  POOL_OPEN_NOTE,
  buildPortfolio,
  coverStateFor,
  estimateFor,
  nudgeDismissKey,
  nudgeLine,
  nudgeVisible,
  readNudgeClosed,
  receiptFor,
  sizeLabel,
} from "@/lib/portfolio";
import type { KeeperMarket, PerpPosition, PolicyReceipt } from "@/lib/types";
// The extension's own pure logic: plain JS with no build step and no type declarations.
// @ts-expect-error -- untyped JS module (allowJs is off); the tests below check its answers.
import * as ext from "../extension/lib/watch.js";

const W = "HetHjDEXhjjnYMpq2JkDhcb1B2hdrox6QWrhjgdrnrdN";
const NOW = 1_796_758_000;

const pos = (over: Partial<PerpPosition> = {}): PerpPosition => ({
  id: `${W}:1:SOL`,
  source: "phoenix-live",
  authority: W,
  symbol: "SOL",
  side: "long",
  sizeBase: 64.88,
  notionalUsd: 3918.1,
  entryPrice: 59.02,
  markPrice: 60.39,
  oraclePrice: 60.38,
  leverage: 11.41,
  collateralUsd: 343.25,
  liqPrice: 56.22,
  distanceToLiqPct: 6.9,
  unrealizedPnlUsd: 88.9,
  ...over,
});

const pool = (over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda: "Pool1111111111111111111111111111111111111111",
  marketId: 1,
  name: "ABG:SOL:DN:56.6000:1796761600",
  symbol: "SOL",
  dir: "DN",
  strike: 56.6,
  endTs: NOW + 3600,
  demo: false,
  createdAt: NOW - 60,
  minPx: null,
  maxPx: null,
  samples: 0,
  touch: null,
  resolved: null,
  ...over,
});

const receipt = (over: Partial<PolicyReceipt> = {}): PolicyReceipt => ({
  id: "policy-1",
  market: pool().pda,
  marketId: 1,
  wallet: "Buyer111111111111111111111111111111111111111",
  symbol: "SOL",
  side: "long",
  strike: 56.6,
  endTs: NOW + 3600,
  demo: false,
  positionSource: "phoenix-live",
  positionAuthority: W,
  positionId: `${W}:1:SOL`,
  leverage: 11.41,
  collateralUsd: 343.25,
  coverPct: 100,
  yesRaw: 1,
  premiumRaw: 1,
  buySig: "sig",
  createdAt: NOW - 30,
  ...over,
});

describe("cover state, strongest evidence first", () => {
  it("is Covered when this browser's receipt names the position and the cover is in play", () => {
    expect(coverStateFor(pos(), [pool()], [receipt()], NOW)).toEqual({ state: "covered", policyId: "policy-1" });
    // Even when the pool list was not read: the receipt alone says it.
    expect(coverStateFor(pos(), null, [receipt()], NOW).state).toBe("covered");
    // Touched (payout locked) and settling still count: the cover is in play.
    expect(coverStateFor(pos(), [pool({ touch: { price: 56.5 } as KeeperMarket["touch"] })], [receipt()], NOW).state).toBe("covered");
    expect(coverStateFor(pos(), [pool({ endTs: NOW - 1 })], [receipt({ endTs: NOW - 1 })], NOW).state).toBe("covered");
  });

  it("does not take a receipt that is over, for another position, or a demo", () => {
    for (const r of [
      receipt({ claimSig: "c" }),
      receipt({ exitSig: "e" }),
      receipt({ positionId: `${W}:2:SOL` }),
      receipt({ positionAuthority: "Other11111111111111111111111111111111111111" }),
      receipt({ demo: true }),
      receipt({ positionSource: "simulated" }),
    ]) {
      expect(receiptFor(pos(), [r], [pool()], NOW)).toBeNull();
    }
    // Resolved NO: expired, not covered any more.
    expect(receiptFor(pos(), [receipt()], [pool({ resolved: { side: "no", sig: null, ts: NOW } })], NOW)).toBeNull();
  });

  it("is Pool open by the site's join rule when there is no receipt, never Covered", () => {
    expect(coverStateFor(pos(), [pool()], [], NOW)).toEqual({ state: "pool-open", policyId: null });
    // 56.44 sits under the 0.5% buffer above 56.22: it does not serve this line.
    expect(coverStateFor(pos(), [pool({ strike: 56.44 })], [], NOW).state).toBe("not-covered");
    for (const m of [pool({ dir: "UP" }), pool({ symbol: "ETH" }), pool({ demo: true }), pool({ endTs: NOW }), pool({ resolved: { side: "yes", sig: null, ts: NOW } })]) {
      expect(coverStateFor(pos(), [m], [], NOW).state).toBe("not-covered");
    }
  });

  it("is unknown without a receipt or a pool list, and Not covered with no liquidation line", () => {
    expect(coverStateFor(pos(), null, [], NOW).state).toBe("unknown");
    expect(coverStateFor(pos({ liqPrice: null }), [pool()], [], NOW).state).toBe("not-covered");
  });
});

describe("the estimate", () => {
  it("is the /embed card's own figure, and only where the card would price", () => {
    const p = pos();
    const q = embedQuote(p)!;
    expect(estimateFor(p)).toEqual({ premiumUsdc: q.premiumUsdc, payoutUsdc: q.payoutUsdc, capped: q.capped, window: "1h window" });
    expect(estimateFor(pos({ liqPrice: null }))).toBeNull();
    expect(estimateFor(pos({ liqPrice: 40 }))).toBeNull(); // 34% away: too far for liquidation cover
    expect(estimateFor(pos({ liqPrice: 60.3 }))).toBeNull(); // 0.15% away: too close to place a strike
  });
});

describe("the portfolio", () => {
  const eth = pos({ id: `${W}:2:ETH`, symbol: "ETH", markPrice: 1438.9, liqPrice: 1280.3, sizeBase: 1, notionalUsd: 1438.9, leverage: 7.8, collateralUsd: 184 });
  const btc = pos({ id: `${W}:3:BTC`, symbol: "BTC", side: "short", markPrice: 47517, liqPrice: 51000, sizeBase: 0.01, notionalUsd: 475, leverage: 5, collateralUsd: 95 });

  it("orders Not covered first, nearest to liquidation first, and counts them", () => {
    const pf = buildPortfolio({ authority: W, positions: [pos(), eth, btc], markets: [pool()], receipts: [], now: NOW });
    expect(pf.rows.map((r) => [r.symbol, r.state])).toEqual([
      ["BTC", "not-covered"],
      ["ETH", "not-covered"],
      ["SOL", "pool-open"],
    ]);
    expect(pf.uncovered).toBe(2);
    const cheapest = Math.min(...pf.rows.filter((r) => r.state === "not-covered").map((r) => r.estimate!.premiumUsdc));
    expect(pf.cheapest!.premiumUsdc).toBe(cheapest);
    expect(pf.rows[0].coverHref).toBe(`/?wallet=${W}&symbol=BTC&autostart=1&window=1h`);
  });

  it("puts a covered row last, without an estimate", () => {
    const pf = buildPortfolio({ authority: W, positions: [pos(), eth], markets: [pool()], receipts: [receipt()], now: NOW });
    expect(pf.rows.at(-1)).toMatchObject({ symbol: "SOL", state: "covered", policyId: "policy-1", estimate: null });
    expect(pf.uncovered).toBe(1);
  });

  it("leaves out positions of another wallet and simulated ones", () => {
    const pf = buildPortfolio({ authority: W, positions: [pos({ authority: "x" }), pos({ source: "simulated" })], markets: [], now: NOW });
    expect(pf.rows).toEqual([]);
    expect(pf).toMatchObject({ uncovered: 0, cheapest: null });
  });

  it("says the count and the lowest estimate, and nothing when all are covered", () => {
    expect(nudgeLine({ uncovered: 2, cheapest: { symbol: "SOL", premiumUsdc: 3.1 } })).toBe("2 open positions not covered · Cover from $3.10 (estimate)");
    expect(nudgeLine({ uncovered: 1, cheapest: null })).toBe("1 open position not covered");
    expect(nudgeLine({ uncovered: 0, cheapest: null })).toBeNull();
    expect(nudgeDismissKey(W)).toBe(`liqback:portfolio-nudge-closed:${W}`);
  });

  it("shows the card once per wallet: closed, it comes back only for a new uncovered position", () => {
    expect(nudgeVisible(2, null)).toBe(true);
    expect(nudgeVisible(0, null)).toBe(false); // nothing to say
    expect(nudgeVisible(2, 2)).toBe(false); // closed at 2
    expect(nudgeVisible(1, 2)).toBe(false); // one was covered or closed since
    expect(nudgeVisible(3, 2)).toBe(true); // a new one opened
    expect(nudgeVisible(1, 0)).toBe(true);
    expect(readNudgeClosed(null)).toBeNull();
    expect(readNudgeClosed("2")).toBe(2);
    expect(readNudgeClosed("0")).toBe(0);
    for (const bad of ["", "x", "-1", "1.5", "NaN"]) expect(readNudgeClosed(bad), bad).toBeNull();
  });

  it("says the network, the money and where positions are read", () => {
    expect(PORTFOLIO_FOOT).toMatch(/Public Beta · Devnet · test money/);
    expect(PORTFOLIO_FOOT).toMatch(/Phoenix mainnet, read-only/);
    expect(PORTFOLIO_FOOT).toMatch(/Solana devnet/);
    const words = /\b(tokens?|airdrops?|rewards?|instant(ly)?|guarantee[ds]?|risk-free|insur(ance|ed|er)|money is safe)\b/i;
    for (const s of [PORTFOLIO_FOOT, ...Object.values(PORTFOLIO_LABEL), nudgeLine({ uncovered: 3, cheapest: { symbol: "BTC", premiumUsdc: 1 } })!]) {
      expect(s).not.toMatch(words);
    }
  });
});

describe("the extension reads the same states, in the same words", () => {
  const dir = path.join(__dirname, "..", "extension", "fixtures");
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const state = read("keeper-state.json");

  it("reads a portfolio answer that is still what the site builds from the recorded reads", () => {
    const three = read("positions-three-longs.json");
    const answer = read("portfolio-three-longs.json");
    const pf = buildPortfolio({ authority: three.authority, positions: three.positions, markets: state.markets, now: state.now });
    expect({ authority: answer.authority, rows: answer.rows, uncovered: answer.uncovered, cheapest: answer.cheapest }).toEqual(pf);
    expect(answer.foot).toBe(PORTFOLIO_FOOT);
  });

  it("uses the site's labels for the states it can see", () => {
    expect(ext.STATUS_WORDS["not-covered"].chip).toBe(PORTFOLIO_LABEL["not-covered"]);
    expect(ext.STATUS_WORDS["pool-open"].chip).toBe(PORTFOLIO_LABEL["pool-open"]);
    expect(ext.STATUS_WORDS.unknown.chip).toBe(PORTFOLIO_LABEL.unknown);
    expect(ext.STATUS_WORDS.covered.chip).toBe(PORTFOLIO_LABEL.covered);
    // A one-line chip; what it means is said beside it, in the same words on both surfaces.
    expect(PORTFOLIO_LABEL["pool-open"]).toBe("Pool open");
    expect(ext.STATUS_WORDS["pool-open"].sub).toBe(POOL_OPEN_NOTE);
  });

  it("labels the dollar figure beside a position as its size, the same way", () => {
    expect(sizeLabel(19.0068)).toBe("size $19.01");
    expect(sizeLabel(3918.1)).toBe("size $3,918.10");
    for (const n of [19.0068, 3918.1, 0.5]) expect(ext.sizeText({ symbol: "BTC", sizeBase: 1, notionalUsd: n })).toBe(sizeLabel(n));
  });

  it("agrees with the site on every recorded position, with and without a pool at the line", () => {
    for (const f of ["positions-one-sol-long.json", "positions-three-longs.json"]) {
      const answer = read(f);
      const extPools = ext.readPoolsAnswer(state);
      const extra = { symbol: "SOL", dir: "DN", strike: 56.6, endTs: state.now + 3600 };
      for (const [markets, pools] of [
        [state.markets as KeeperMarket[], extPools],
        [[...(state.markets as KeeperMarket[]), pool({ ...extra, endTs: state.now + 3600 } as Partial<KeeperMarket>)], { ok: true, pools: [...extPools.pools, extra] }],
      ] as const) {
        const site = buildPortfolio({ authority: answer.authority, positions: answer.positions, markets, now: state.now });
        const mine = ext.readPositionsAnswer(200, answer, answer.authority).positions;
        for (const row of site.rows) {
          const p = mine.find((x: { id: string }) => x.id === row.id);
          expect(ext.coverStatus(p, pools), `${f} ${row.id}`).toBe(row.state);
        }
      }
    }
  });
});

describe("GET /api/portfolio", () => {
  const reads = vi.hoisted(() => ({ positions: null as unknown, markets: null as unknown, stateThrows: false }));
  vi.mock("@/lib/server/phoenix-positions", () => ({ readTraderPositions: async () => reads.positions }));
  vi.mock("@/lib/server/keeper-proxy", () => ({ hasWorker: () => false, forward: async () => ({ status: 500, json: null }) }));
  vi.mock("@keeper/core", () => ({
    getState: async () => {
      if (reads.stateThrows) throw new Error("down");
      return { markets: reads.markets };
    },
  }));

  // The route reads the clock; the pools above are built around NOW. Only Date is faked.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  const get = async (q: string) => {
    const { GET } = await import("@/app/api/portfolio/route");
    const res = await GET(new Request(`http://localhost/api/portfolio${q}`, { headers: { "x-forwarded-for": "203.0.113.9" } }));
    return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") };
  };

  it("refuses anything that is not an address", async () => {
    expect((await get("?wallet=abc")).status).toBe(400);
    expect((await get("")).status).toBe(400);
  });

  it("answers the wallet's rows by the pool rule, with the foot, cached 5 s", async () => {
    reads.positions = { ok: true, positions: [pos()] };
    reads.markets = [pool()];
    reads.stateThrows = false;
    const r = await get(`?wallet=${W}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, authority: W, uncovered: 0, poolsRead: true, foot: PORTFOLIO_FOOT });
    expect(r.body.rows[0]).toMatchObject({ symbol: "SOL", state: "pool-open", policyId: null });
    expect(r.cache).toBe("public, max-age=0, s-maxage=5");
  });

  it("says unknown when the pool list fails, and passes Phoenix being busy on without caching it", async () => {
    reads.positions = { ok: true, positions: [pos()] };
    reads.stateThrows = true;
    const r = await get(`?wallet=${W}`);
    expect(r.body).toMatchObject({ ok: true, poolsRead: false, uncovered: 0 });
    expect(r.body.rows[0].state).toBe("unknown");
    reads.positions = { ok: false, busy: true };
    const busy = await get(`?wallet=${W}`);
    expect(busy.status).toBe(429);
    expect(busy.body).toMatchObject({ ok: false, retrying: true });
    expect(busy.cache).toBe("no-store");
    reads.positions = { ok: false, busy: false };
    expect((await get(`?wallet=${W}`)).status).toBe(502);
  });
});
