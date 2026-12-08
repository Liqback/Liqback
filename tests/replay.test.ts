/**
 * F1 Liqback Replay: the pure model, the Phoenix history reader (paging, "not found", 429, side),
 * wallet validation, the per-visitor limit and the share card's data. The model runs on a response
 * recorded once from the live Phoenix API (tests/fixtures/phoenix/HUByaw-positions.json); nothing
 * here touches the network.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hashIp } from "@keeper/limits";
import { REPLAY, REPLAY_FETCH } from "@/config/replay";
import { REPLAY_EXAMPLES } from "@/config/replayExamples";
import { PhoenixHttpError } from "@/lib/adapters/phoenix";
import { DEFAULT_VOL, SEED_BPS_MAX, SEED_BPS_MIN, touchProbability } from "@/lib/engine/barrier";
import {
  fetchLiquidatedPositions,
  fetchLiquidationEvents,
  isNoAccountError,
  matchLiquidationEvents,
  parseLiquidatedPositions,
  parseLiquidationEvents,
  type LiquidatedPosition,
  type LiquidationEvent,
  type PhoenixClosedPositionRaw,
  type PhoenixGetter,
} from "@/lib/phoenix/history";
import {
  coverPricePerDollar,
  heldWords,
  replayRow,
  replayStrike,
  replayTotals,
  spanWords,
  touchFromEntry,
  windowsOpen,
  type ReplayInput,
} from "@/lib/replay/model";
import { buildReplay, readReplay } from "@/lib/replay/service";
import { replayCardCopy, replayCardData, REPLAY_CARD_BADGES } from "@/lib/replay/share-card";
import { replayLimits, resetReplayLimits, takeReplaySlot } from "@/lib/server/replay-limit";
import { walletFromQuery, walletQuerySchema } from "@/lib/server/schemas";
import { GET as replayGET } from "@/app/api/replay/route";
import { REPLAY_HONESTY, replayNetLine } from "@/lib/replay/copy";
import fixture from "./fixtures/phoenix/HUByaw-positions.json";

const HUB = "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU";
const HOUR = 3_600_000;

const input = (over: Partial<ReplayInput> = {}): ReplayInput => ({
  positionId: "p1",
  symbol: "SOL",
  side: "long",
  openedAtMs: 0,
  closedAtMs: 2 * HOUR,
  size: 10,
  entryPrice: 100,
  exitPrice: 90,
  netPnl: -50,
  txSignature: null,
  ...over,
});

function fixtureReplay() {
  const positions = parseLiquidatedPositions(fixture.positionsPages[0].data as PhoenixClosedPositionRaw[]);
  const events = parseLiquidationEvents(fixture.liquidationHistory.data);
  return buildReplay(
    fixture.wallet,
    { ok: true, noAccount: false, positions, scannedPositions: fixture.positionsPages[0].data.length, pagesRead: 1, moreHistory: false, partial: false },
    { ok: true, noAccount: false, events },
    Date.parse(fixture.recordedAt),
  );
}

describe("touch pricing (the keeper's function, imported)", () => {
  it("the touch probability falls with distance and rises with time", () => {
    const near = touchFromEntry("long", 100, 97, 0.85, 3600);
    const far = touchFromEntry("long", 100, 90, 0.85, 3600);
    expect(near).toBeGreaterThan(far);
    expect(touchFromEntry("short", 100, 103, 0.85, 86_400)).toBeGreaterThan(touchFromEntry("short", 100, 103, 0.85, 3600));
    // Same number the keeper seeds pools with: it is the keeper's function, not a copy.
    expect(touchFromEntry("long", 100, 97, 0.85, 3600)).toBe(touchProbability(100, 97, 0.85, 3600));
  });

  it("a strike the entry is already past is a certain touch", () => {
    expect(touchFromEntry("long", 100, 101, 0.85, 3600)).toBe(1);
    expect(touchFromEntry("short", 100, 99, 0.85, 3600)).toBe(1);
  });

  it("price per $1 is clamped to the keeper's seed floor and cap", () => {
    expect(REPLAY.priceFloor).toBe(SEED_BPS_MIN / 10_000);
    expect(REPLAY.priceCap).toBe(SEED_BPS_MAX / 10_000);
    expect(coverPricePerDollar("long", 100, 50, 0.85, 3600)).toBe(REPLAY.priceFloor);
    expect(coverPricePerDollar("long", 100, 101, 0.85, 3600)).toBe(REPLAY.priceCap);
    const mid = coverPricePerDollar("long", 100, 98.5, 0.85, 3600);
    expect(mid).toBeCloseTo(REPLAY.priceMult * touchProbability(100, 98.5, 0.85, 3600), 12);
  });

  it("σ defaults live in the config and match what the keeper seeds with", () => {
    expect(REPLAY.sigma).toEqual({ SOL: 0.85, BTC: 0.75, ETH: 0.8 });
    expect(REPLAY.sigma).toEqual(DEFAULT_VOL);
  });
});

describe("replay model", () => {
  it("puts the strike 0.5% on the safe side of the fill: below for a short, above for a long", () => {
    expect(replayStrike("short", 100)).toBeCloseTo(99.5, 10);
    expect(replayStrike("long", 100)).toBeCloseTo(100.5, 10);
    const short = replayRow(input({ side: "short", entryPrice: 90, exitPrice: 100 }));
    const long = replayRow(input({ side: "long", entryPrice: 110, exitPrice: 100 }));
    expect(short.strike).toBeLessThan(short.liqPrice);
    expect(long.strike).toBeGreaterThan(long.liqPrice);
  });

  it("rolling cover buys ceil(hours open) one-hour windows, at least one", () => {
    expect(windowsOpen(0, 0, 3600)).toBe(1);
    expect(windowsOpen(0, 30 * 60_000, 3600)).toBe(1);
    expect(windowsOpen(0, HOUR, 3600)).toBe(1);
    expect(windowsOpen(0, HOUR + 1000, 3600)).toBe(2);
    expect(windowsOpen(0, 2 * HOUR, 3600)).toBe(2);
    expect(windowsOpen(0, 4.93 * HOUR, 3600)).toBe(5);
    const r = replayRow(input({ openedAtMs: 0, closedAtMs: 2 * HOUR + 1 }));
    expect(r.rolling.covers).toBe(3);
    expect(r.rolling.costUsdc).toBeCloseTo(r.payoutUsdc * r.rolling.pricePerDollar * 3, 10);
    expect(r.single.costUsdc).toBeCloseTo(r.payoutUsdc * r.single.pricePerDollar, 10);
  });

  it("pays the loss, capped at one cover's maximum; a profit pays and costs nothing", () => {
    const big = replayRow(input({ netPnl: -900 }));
    expect(big.lossUsdc).toBe(900);
    expect(big.payoutUsdc).toBe(REPLAY.maxPayoutUsdc);
    expect(big.payoutCapped).toBe(true);
    const small = replayRow(input({ netPnl: -50 }));
    expect(small.payoutUsdc).toBe(50);
    expect(small.payoutCapped).toBe(false);
    const won = replayRow(input({ netPnl: 3 }));
    expect([won.lossUsdc, won.payoutUsdc, won.rolling.costUsdc, won.single.costUsdc]).toEqual([0, 0, 0, 0]);
  });

  it("matches the recorded HUByaw liquidations: −$115.15 lost, ≈$34 rolling, ≈$104 single", () => {
    const r = fixtureReplay();
    expect(r.rows).toHaveLength(3);
    expect(r.rows.every((x) => x.symbol === "SOL")).toBe(true);
    expect(r.totals.lossUsdc).toBeGreaterThanOrEqual(115.15 - 0.05);
    expect(r.totals.lossUsdc).toBeLessThanOrEqual(115.15 + 0.05);
    expect(r.totals.payoutUsdc).toBeCloseTo(r.totals.lossUsdc, 2);
    expect(Math.abs(r.totals.rollingCostUsdc - 34) / 34).toBeLessThanOrEqual(0.1);
    expect(Math.abs(r.totals.singleCostUsdc - 104) / 104).toBeLessThanOrEqual(0.1);
    // The row the spec works through: long 52.16 SOL, −$67.21 → $27.17 rolling, $61.46 single.
    const long = r.rows.find((x) => x.side === "long")!;
    expect(long.lossUsdc).toBeCloseTo(67.21, 2);
    expect(long.rolling.covers).toBe(5);
    expect(long.rolling.costUsdc).toBeCloseTo(27.17, 1);
    expect(long.single.costUsdc).toBeCloseTo(61.46, 1);
    // Each liquidation found its fill, so each row links its mainnet transaction.
    expect(r.rows.every((x) => typeof x.txSignature === "string" && x.txSignature.length > 60)).toBe(true);
    expect(r.eventsUnavailable).toBe(false);
  });

  it("uses the position's side, never the liquidation order's", () => {
    // In the recording every fill reads "LONG", the two shorts included.
    expect(fixture.liquidationHistory.data.every((e) => e.side === "LONG")).toBe(true);
    const r = fixtureReplay();
    expect(r.rows.map((x) => x.side).sort()).toEqual(["long", "short", "short"]);
    for (const row of r.rows) {
      if (row.side === "short") expect(row.strike).toBeLessThan(row.liqPrice);
      else expect(row.strike).toBeGreaterThan(row.liqPrice);
    }
  });

  it("totals and words for the summary", () => {
    const rows = [replayRow(input({ closedAtMs: 2 * HOUR })), replayRow(input({ positionId: "p2", symbol: "BTC", closedAtMs: 9 * HOUR }))];
    const t = replayTotals(rows);
    expect(t.count).toBe(2);
    expect(t.symbols).toEqual(["SOL", "BTC"]);
    expect(replayTotals([])).toMatchObject({ count: 0, lossUsdc: 0, payoutUsdc: 0, rollingCostUsdc: 0, singleCostUsdc: 0, rollingNetUsdc: 0, firstClosedAtMs: null });
    // FINAL_SWEEP B9: the net with rolling 1h cover is the two figures on screen, subtracted.
    expect(t.rollingNetUsdc).toBe(Math.round((t.payoutUsdc - t.rollingCostUsdc) * 100) / 100);
    expect(spanWords(0, 7 * HOUR)).toBe("7 hours");
    expect(spanWords(0, 10_000)).toBe("1 minute");
    expect(spanWords(0, 72 * HOUR)).toBe("3 days");
    expect(heldWords(161 * 60)).toBe("2h 41m");
    expect(heldWords(45 * 60)).toBe("45m");
  });
});

describe("Phoenix history reader", () => {
  const rawPos = (i: number, over: Partial<PhoenixClosedPositionRaw> = {}): PhoenixClosedPositionRaw => ({
    positionId: `pos-${i}`,
    marketSymbol: "SOL",
    side: "short",
    subaccountIndex: 1,
    openedAt: "2026-12-05T10:00:00Z",
    closedAt: "2026-12-05T11:00:00Z",
    closeKey: { slot: 1000 + i },
    closeReason: i % 2 ? "liquidated" : "closed",
    entrySize: "1",
    avgEntryPrice: "50",
    avgExitPrice: "52",
    netPnl: "-2",
    ...over,
  });

  /** A Phoenix that always has another page. */
  function endless(): { get: PhoenixGetter; paths: string[] } {
    const paths: string[] = [];
    return {
      paths,
      get: async (p) => {
        paths.push(p);
        const n = paths.length;
        return { data: [rawPos(2 * n), rawPos(2 * n + 1)], hasMore: true, nextCursor: `cursor-${n}` };
      },
    };
  }

  it("reads at most 8 pages and says there is more", async () => {
    const { get, paths } = endless();
    const r = await fetchLiquidatedPositions(HUB, { get, pauseMs: 0 });
    expect(paths).toHaveLength(8);
    expect(REPLAY_FETCH.maxPages).toBe(8);
    if (!r.ok) throw new Error("expected ok");
    expect(r.pagesRead).toBe(8);
    expect(r.scannedPositions).toBe(16);
    expect(r.positions).toHaveLength(8);
    expect(r.moreHistory).toBe(true);
    // No caller can ask for more than 8.
    const more = endless();
    await fetchLiquidatedPositions(HUB, { get: more.get, pauseMs: 0, maxPages: 50 });
    expect(more.paths).toHaveLength(8);
  });

  it("asks with traderPdaIndex=0 and follows the cursor", async () => {
    const { get, paths } = endless();
    await fetchLiquidatedPositions(HUB, { get, pauseMs: 0, maxPages: 3 });
    expect(paths[0]).toBe(`/v1/users/${HUB}/positions?traderPdaIndex=0&status=closed&limit=50`);
    expect(paths[1]).toContain("traderPdaIndex=0");
    expect(paths[1]).toContain("cursor=cursor-1");
    expect(paths[2]).toContain("cursor=cursor-2");
  });

  it("stops when Phoenix says there is no more, or the cursor does not move", async () => {
    let calls = 0;
    const done = await fetchLiquidatedPositions(HUB, {
      get: async () => (calls++, { data: [rawPos(1)], hasMore: false }),
      pauseMs: 0,
    });
    expect(calls).toBe(1);
    expect(done.ok && done.moreHistory).toBe(false);
    calls = 0;
    await fetchLiquidatedPositions(HUB, { get: async () => (calls++, { data: [], hasMore: true, nextCursor: "same" }), pauseMs: 0 });
    expect(calls).toBe(2);
  });

  it("keeps what it read when a later page fails", async () => {
    let n = 0;
    const r = await fetchLiquidatedPositions(HUB, {
      get: async () => {
        n++;
        if (n === 3) throw new PhoenixHttpError(429, 30);
        return { data: [rawPos(1)], hasMore: true, nextCursor: `c${n}` };
      },
      pauseMs: 0,
    });
    expect(r).toMatchObject({ ok: true, partial: true, pagesRead: 2, scannedPositions: 2 });
  });

  it('"User not found" / "Trader not found" is no account, not a failure', async () => {
    for (const msg of ["User not found", "Trader not found"]) {
      const e = new PhoenixHttpError(404, undefined, msg);
      expect(isNoAccountError(e)).toBe(true);
      const r = await fetchLiquidatedPositions(HUB, { get: async () => Promise.reject(e) });
      expect(r).toMatchObject({ ok: true, noAccount: true, positions: [], scannedPositions: 0 });
      expect(await fetchLiquidationEvents(HUB, { get: async () => Promise.reject(e) })).toMatchObject({ ok: true, noAccount: true });
    }
    // Any other 404 is a failure: the page says "unavailable", never zero.
    expect(isNoAccountError(new PhoenixHttpError(404, undefined, "Not Found"))).toBe(false);
    expect(await fetchLiquidatedPositions(HUB, { get: async () => Promise.reject(new PhoenixHttpError(404)) })).toEqual({ ok: false, busy: false });
  });

  it("a 429 on the first page is busy, with Phoenix's Retry-After", async () => {
    const r = await fetchLiquidatedPositions(HUB, { get: async () => Promise.reject(new PhoenixHttpError(429, 7)) });
    expect(r).toEqual({ ok: false, busy: true, retryAfterSecs: 7 });
    const answer = await readReplay(HUB, { get: async () => Promise.reject(new PhoenixHttpError(429, 7)) });
    expect(answer).toEqual({ ok: false, busy: true, retryAfterSecs: 7 });
  });

  it("parses only liquidated SOL/BTC/ETH rows with sane numbers; side comes from the position", () => {
    const rows = [
      rawPos(1),
      rawPos(3, { side: "LONG" }),
      rawPos(5, { marketSymbol: "SPY" }),
      rawPos(7, { avgExitPrice: null }),
      rawPos(9, { avgEntryPrice: "0" }),
      rawPos(11, { side: "sideways" }),
      rawPos(2),
    ];
    const parsed = parseLiquidatedPositions(rows);
    expect(parsed.map((p) => [p.positionId, p.side])).toEqual([
      ["pos-1", "short"],
      ["pos-3", "long"],
    ]);
  });

  it("pairs a position with its fill by slot, else within 120 s, never across markets or subaccounts", () => {
    const pos = (id: string, closedAtMs: number, over: Partial<LiquidatedPosition> = {}): LiquidatedPosition => ({
      positionId: id,
      symbol: "SOL",
      side: "short",
      subaccountIndex: 1,
      openedAtMs: closedAtMs - HOUR,
      closedAtMs,
      closeSlot: null,
      size: 1,
      entryPrice: 50,
      exitPrice: 52,
      netPnl: -2,
      ...over,
    });
    const ev = (sig: string, timestampMs: number, over: Partial<LiquidationEvent> = {}): LiquidationEvent => ({
      symbol: "SOL",
      timestampMs,
      signature: sig,
      slot: null,
      subaccountIndex: 1,
      price: 52,
      size: 1,
      ...over,
    });
    const t = 1_800_000_000_000;
    const m = matchLiquidationEvents(
      [
        pos("near", t),
        pos("far", t + 10 * HOUR),
        pos("btc", t + 20 * HOUR, { symbol: "BTC" }),
        pos("slot", t + 30 * HOUR, { closeSlot: 42 }),
        pos("sub", t + 40 * HOUR, { subaccountIndex: 2 }),
      ],
      [
        ev("A", t + 119_000),
        ev("B", t + 10 * HOUR + 121_000),
        ev("C", t + 20 * HOUR, { symbol: "SOL" }),
        ev("D", t + 30 * HOUR + 5000),
        ev("E", t + 30 * HOUR + 90_000, { slot: 42 }),
        ev("F", t + 40 * HOUR, { subaccountIndex: 1 }),
      ],
    );
    expect(m.get("near")?.signature).toBe("A");
    expect(m.get("far")).toBeNull();
    expect(m.get("btc")).toBeNull();
    expect(m.get("slot")?.signature).toBe("E");
    expect(m.get("sub")).toBeNull();
  });

  it("without the fills, rows still show and say the transaction is unavailable", () => {
    const positions = parseLiquidatedPositions(fixture.positionsPages[0].data as PhoenixClosedPositionRaw[]);
    const r = buildReplay(
      HUB,
      { ok: true, noAccount: false, positions, scannedPositions: 16, pagesRead: 1, moreHistory: false, partial: false },
      { ok: false, busy: true },
      0,
    );
    expect(r.rows).toHaveLength(3);
    expect(r.rows.every((x) => x.txSignature === null)).toBe(true);
    expect(r.eventsUnavailable).toBe(true);
  });
});

describe("wallet validation", () => {
  it("takes a base58 address of 32 to 44 characters and nothing else", () => {
    const q = (s: string) => walletFromQuery(new URLSearchParams(s));
    expect(q(`wallet=${HUB}`)).toBe(HUB);
    expect(q(`wallet=%20${HUB}%20`)).toBe(HUB);
    expect(q("wallet=11111111111111111111111111111111")).toBe("11111111111111111111111111111111");
    expect(q("")).toBeNull();
    expect(q("wallet=")).toBeNull();
    expect(q("wallet=abc")).toBeNull();
    expect(q(`wallet=${HUB}x`)).toBeNull(); // 45 characters
    expect(q(`wallet=${HUB.slice(0, 30)}0OIl`)).toBeNull(); // not base58
    expect(q("wallet=<script>alert(1)</script>")).toBeNull();
    expect(walletQuerySchema.safeParse({ wallet: "1".repeat(33) }).success).toBe(false); // base58, but not 32 bytes
  });

  it("reads only the wallet: anything else in the query is ignored", () => {
    expect(walletFromQuery(new URLSearchParams(`wallet=${HUB}&price=1&liqPrice=2&netPnl=-999`))).toBe(HUB);
    expect(walletQuerySchema.parse({ wallet: HUB, price: 1 } as unknown)).toEqual({ wallet: HUB });
  });

  it("the route refuses a bad wallet before reading anything", async () => {
    const res = await replayGET(new Request("http://localhost/api/replay?wallet=nope&price=5"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("rate limit: 10 lookups a minute per visitor", () => {
  afterEach(() => resetReplayLimits());
  const visitor = (ip: string) => ({ ipKey: hashIp(ip), operator: false });

  it("the 11th lookup in a minute waits, and the minute frees it", () => {
    const now = 1_800_000_000;
    for (let i = 0; i < 10; i++) expect(takeReplaySlot(visitor("203.0.113.5"), now + i)).toEqual({ ok: true });
    const refused = takeReplaySlot(visitor("203.0.113.5"), now + 10);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.retryAfter).toBe(50);
    // Another visitor is not held up.
    expect(takeReplaySlot(visitor("198.51.100.9"), now + 10)).toEqual({ ok: true });
    expect(takeReplaySlot(visitor("203.0.113.5"), now + 61)).toEqual({ ok: true });
  });

  it("as in P0-1, the operator's local server has no per-visitor cap", () => {
    expect(replayLimits({ ipKey: "x", operator: true })).toEqual([]);
    expect(replayLimits(visitor("203.0.113.5"))).toEqual([{ key: `replay:ip:${hashIp("203.0.113.5")}`, max: 10, windowSecs: 60 }]);
  });

  it("the route answers 429 with Retry-After, before any Phoenix read", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 10; i++) takeReplaySlot(visitor("203.0.113.77"), now);
    const res = await replayGET(new Request(`http://localhost/api/replay?wallet=${HUB}`, { headers: { "x-forwarded-for": "203.0.113.77" } }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ ok: false, code: "rate-limited" });
  });
});

describe("copy and share card", () => {
  it("the card's data never holds the wallet", () => {
    const r = fixtureReplay();
    const fonts = { display: "a", sans: "b", mono: "c" };
    const data = replayCardData(r.rows, r.totals, "airbag-seven.vercel.app", fonts);
    const text = JSON.stringify(data) + JSON.stringify(replayCardCopy(data));
    expect(text).not.toContain(HUB);
    expect(text).not.toContain(HUB.slice(0, 4));
    expect(text).not.toContain(HUB.slice(-4));
    expect(Object.keys(data)).not.toContain("wallet");
    expect(REPLAY_CARD_BADGES).toEqual(["PHOENIX MAINNET DATA", "MODELLED"]);
    const copy = replayCardCopy(data);
    expect(copy.headline).toBe("Phoenix liquidated 3× in 7 hours.");
    expect(copy.lead).toContain("pays up to");
    expect(copy.cost).toMatch(/^Modelled cost \$34\.00/);
  });

  it("the net line leads with rolling 1h cover and says it is modelled (FINAL_SWEEP B9)", () => {
    expect(replayNetLine(86.89)).toBe("Net with rolling 1h cover: +$86.89 vs no cover (modelled)");
    expect(replayNetLine(-3.5)).toBe("Net with rolling 1h cover: −$3.50 vs no cover (modelled)");
    expect(replayNetLine(0)).toBe("Net with rolling 1h cover: $0.00 vs no cover (modelled)");
    const r = fixtureReplay();
    expect(replayNetLine(r.totals.rollingNetUsdc)).toMatch(/^Net with rolling 1h cover: [+−]?\$[\d,]+\.\d{2} vs no cover \(modelled\)$/);
  });

  it("never says the cover would have saved anyone, and keeps the honesty block verbatim", () => {
    const files = [
      "src/components/ReplayView.tsx",
      "src/components/ReplayShareCard.tsx",
      "src/lib/replay/share-card.ts",
      "src/lib/replay/model.ts",
      "src/lib/replay/copy.ts",
      "src/app/replay/page.tsx",
    ].map((f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8"));
    for (const src of files) expect(src).not.toMatch(/would have saved|saved you|guaranteed/i);
    expect(REPLAY_HONESTY).toBe(
      "Modelled, not a quote. Costs use your entry distance; real premiums rise as price nears your liquidation line. Shows liquidated positions only, not premiums for positions that survived. SOL, BTC and ETH only. Liqback pays on a price touch, not on your account's liquidation event.",
    );
  });

  it("the example chips are valid wallets, seeded with the three spec wallets", () => {
    expect(REPLAY_EXAMPLES.map((x) => x.wallet)).toEqual([
      HUB,
      "EHxXnewGRhgC5EXWKSSuSXwGMNhmKqkdeX2hNVZfnkRH",
      "FqyPPkAgcbkeX1PVdMSzPbHeMUF6CYyzTViUnum296DF",
    ]);
    for (const x of REPLAY_EXAMPLES) expect(walletFromQuery(new URLSearchParams({ wallet: x.wallet }))).toBe(x.wallet);
  });
});
