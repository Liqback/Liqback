/**
 * Wick Tape (F3): pagination, the 24h cut-off, the sign rule, the notional sum,
 * stale handling and the request budget. Unit tests only: the fills pages are
 * recorded Phoenix responses (tests/fixtures/phoenix/fills-*.json, one page per
 * asset, Dec 5 2026 18:45 UTC), cut into smaller pages where paging is tested.
 * The live feed is exercised by `npm run smoke` and scripts/verify-tape-sign.ts.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import solPage from "./fixtures/phoenix/fills-SOL.json";
import btcPage from "./fixtures/phoenix/fills-BTC.json";
import ethPage from "./fixtures/phoenix/fills-ETH.json";
import { TAPE_MAX_REQUESTS, TAPE_STALE_SECS, TAPE_WINDOW_SECS } from "@/config/tape";
import { PhoenixHttpError } from "@/lib/adapters/phoenix";
import { collectTape, fillsPath } from "@/lib/tape/collect";
import {
  fillAsset,
  fmtCompactUsd,
  groupLatest,
  isTapeSnapshot,
  liquidatedSide,
  parseLiquidation,
  readPage,
  solscanMainnetTx,
  summarizeTape,
  tapeHealth,
  tapeStatus,
  type FillsPage,
  type LiquidationFill,
  type PhoenixFill,
  type TapeSnapshot,
} from "@/lib/tape/tape";
import type { Sym } from "@/lib/types";
import { WickTapeView } from "@/components/WickTapeView";
import { applyTapeResult, leaseHeldByMe, tapeDueInMs } from "@keeper/tape";
import type { StoreData } from "@keeper/store";

const PAGES: Record<Sym, FillsPage> = { SOL: solPage, BTC: btcPage, ETH: ethPage };
/** The recording time: every fixture row is inside the 24h window before it. */
const RECORDED_MS = Date.parse("2026-12-05T18:45:45Z");

/**
 * A fake fills feed made of the recorded rows, `per` rows a page, cursors "c1", "c2", …
 * It honours startTime/endTime like Phoenix's (inclusive start, exclusive end).
 */
function feed(rowsByAsset: Partial<Record<Sym, PhoenixFill[]>>, per: number) {
  const calls: string[] = [];
  const fetchPage = async (path: string): Promise<FillsPage> => {
    calls.push(path);
    const u = new URL(path, "https://phoenix.test");
    const asset = u.pathname.split("/")[3] as Sym;
    const start = Number(u.searchParams.get("startTime"));
    const end = Number(u.searchParams.get("endTime"));
    const rows = (rowsByAsset[asset] ?? []).filter((r) => Date.parse(r.timestamp) >= start && Date.parse(r.timestamp) < end);
    const from = Number((u.searchParams.get("cursor") ?? "c0").slice(1)) * per;
    const data = rows.slice(from, from + per);
    const more = from + per < rows.length;
    return { data, hasMore: more, nextCursor: more ? `c${from / per + 1}` : null, prevCursor: null };
  };
  return { fetchPage, calls };
}

const noSleep = async () => undefined;
const fill = (over: Partial<PhoenixFill>): PhoenixFill => ({
  marketSymbol: "SOL",
  baseQty: "1",
  quoteQty: "-56",
  price: "56",
  timestamp: "2026-12-05T18:00:00Z",
  transactionSignature: "sig",
  instructionType: "LiquidateViaMarketOrder",
  ...over,
});

describe("sign rule", () => {
  it("baseQty > 0 is a liquidated SHORT, < 0 a liquidated LONG, 0 or junk is neither", () => {
    expect(liquidatedSide(5.39)).toBe("short");
    expect(liquidatedSide(-5.39)).toBe("long");
    expect(liquidatedSide(0)).toBeNull();
    expect(liquidatedSide(NaN)).toBeNull();
  });

  it("reads the recorded SOL liquidation (baseQty −5.39) as a long", () => {
    const row = solPage.data.find((r) => r.instructionType === "LiquidateViaMarketOrder")!;
    const l = parseLiquidation(row, "SOL")!;
    expect(l).toMatchObject({ asset: "SOL", liquidated: "long", baseQty: 5.39, notionalUsd: 301.7322 });
    expect(l.ts).toBe(Date.parse("2026-12-05T18:44:30Z") / 1000);
  });

  it("a positive baseQty liquidation is a short; non-liquidation rows and other markets are ignored", () => {
    expect(parseLiquidation(fill({ baseQty: "6.23", quoteQty: "-350.1" }), "SOL")?.liquidated).toBe("short");
    expect(parseLiquidation(fill({ instructionType: "PlaceMarketOrder" }), "SOL")).toBeNull();
    expect(parseLiquidation(fill({ marketSymbol: "BTC" }), "SOL")).toBeNull();
    expect(parseLiquidation(fill({ marketSymbol: "SOL-PERP" }), "SOL")?.asset).toBe("SOL");
    expect(parseLiquidation(fill({ timestamp: "not a time" }), "SOL")).toBeNull();
    expect(parseLiquidation(fill({ baseQty: "0" }), "SOL")).toBeNull();
    expect(fillAsset("eth-perp")).toBe("ETH");
    expect(fillAsset("JUP")).toBeNull();
  });
});

describe("notional sum and counts (recorded pages; recounted independently in Python: BTC 7 / 6 txs / $13,215.8554)", () => {
  const reads = (assets: Sym[]) => {
    const startSecs = RECORDED_MS / 1000 - TAPE_WINDOW_SECS;
    return Object.fromEntries(
      (["SOL", "BTC", "ETH"] as Sym[]).map((s) => {
        const r = readPage(PAGES[s], s, startSecs, RECORDED_MS / 1000);
        return [s, { liquidations: assets.includes(s) ? r.liquidations : [], complete: true, pages: 1 }];
      }),
    ) as Record<Sym, { liquidations: LiquidationFill[]; complete: boolean; pages: number }>;
  };
  const tape = summarizeTape({
    reads: reads(["SOL", "BTC", "ETH"]),
    asOf: RECORDED_MS / 1000,
    windowStart: RECORDED_MS / 1000 - TAPE_WINDOW_SECS,
    windowEnd: RECORDED_MS / 1000,
    requests: 3,
  });

  it("counts liquidation fill rows and sums |quoteQty| per asset", () => {
    expect(tape.byAsset.SOL).toMatchObject({ fills: 1, txs: 1, notionalUsd: 301.73 });
    expect(tape.byAsset.BTC).toMatchObject({ fills: 7, txs: 6, notionalUsd: 13215.86 });
    // Zero is zero, not missing.
    expect(tape.byAsset.ETH).toMatchObject({ fills: 0, txs: 0, notionalUsd: 0, complete: true });
    expect(tape.total).toEqual({ fills: 8, txs: 7, notionalUsd: 13517.59, complete: true });
  });

  it("matches a manual recount within 2%", () => {
    const manual = btcPage.data
      .filter((r) => r.instructionType === "LiquidateViaMarketOrder")
      .reduce((t, r) => t + Math.abs(Number(r.quoteQty)), 0);
    expect(Math.abs(tape.byAsset.BTC.notionalUsd - manual) / manual).toBeLessThan(0.02);
  });

  it("the latest list has one row per transaction, newest first, with the average fill price", () => {
    expect(tape.latest).toHaveLength(7);
    expect(tape.latest[0]).toMatchObject({ asset: "SOL", liquidated: "long", fills: 1 });
    const two = tape.latest.find((r) => r.sig.startsWith("4DFNg8va2nQQ"))!;
    expect(two.fills).toBe(2);
    expect(two.baseQty).toBeCloseTo(0.0081, 9);
    expect(two.notionalUsd).toBeCloseTo(357.93, 2);
    expect(two.price).toBeCloseTo(357.9297 / 0.0081, 4);
    for (let i = 1; i < tape.latest.length; i++) expect(tape.latest[i - 1].ts).toBeGreaterThanOrEqual(tape.latest[i].ts);
  });

  it("keeps at most 20 rows", () => {
    const many = Array.from({ length: 30 }, (_, i): LiquidationFill => ({
      asset: "SOL",
      ts: 1000 + i,
      liquidated: "long",
      baseQty: 1,
      notionalUsd: 50,
      sig: `s${i}`,
    }));
    const rows = groupLatest(many);
    expect(rows).toHaveLength(20);
    expect(rows[0].sig).toBe("s29");
  });
});

describe("24h cut-off", () => {
  const start = Date.parse("2026-12-05T18:00:00Z") / 1000;
  const end = Date.parse("2026-12-05T19:00:00Z") / 1000;
  const page = (rows: PhoenixFill[], more = true): FillsPage => ({ data: rows, hasMore: more, nextCursor: more ? "next" : null });

  it("counts a fill at the start of the window and not one at its end or before it", () => {
    const r = readPage(
      page([
        fill({ timestamp: "2026-12-05T19:00:00Z", transactionSignature: "at-end" }),
        fill({ timestamp: "2026-12-05T18:30:00Z", transactionSignature: "inside" }),
        fill({ timestamp: "2026-12-05T18:00:00Z", transactionSignature: "at-start" }),
        fill({ timestamp: "2026-12-05T17:59:59Z", transactionSignature: "before" }),
      ]),
      "SOL",
      start,
      end,
    );
    expect(r.liquidations.map((l) => l.sig)).toEqual(["inside", "at-start"]);
    expect(r.done).toBe(true); // the page reaches back past the start: no need for the next one
  });

  it("keeps paging while the page is still inside the window", () => {
    const r = readPage(page([fill({ timestamp: "2026-12-05T18:10:00Z" })]), "SOL", start, end);
    expect(r).toMatchObject({ done: false, nextCursor: "next" });
  });

  it("stops at the last page, an empty page, or a page without a cursor", () => {
    expect(readPage(page([fill({})], false), "SOL", start, end).done).toBe(true);
    expect(readPage(page([]), "SOL", start, end).done).toBe(true);
    expect(readPage({ data: [fill({})], hasMore: true, nextCursor: null }, "SOL", start, end).done).toBe(true);
  });

  it("asks Phoenix for the 24h window ending now", async () => {
    const { fetchPage, calls } = feed({}, 10);
    await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    const u = new URL(calls[0], "https://phoenix.test");
    expect(u.pathname).toBe("/v1/trades/SOL/fills");
    expect(Number(u.searchParams.get("startTime"))).toBe(RECORDED_MS - 86_400_000);
    expect(Number(u.searchParams.get("endTime"))).toBe(RECORDED_MS);
    expect(u.searchParams.get("limit")).toBe("1000");
    expect(fillsPath("BTC", { limit: 5, startMs: 1, endMs: 2, cursor: "a b" })).toBe("/v1/trades/BTC/fills?limit=5&startTime=1&endTime=2&cursor=a+b");
  });
});

describe("pagination", () => {
  it("follows nextCursor to the end and adds up every page (the recorded pages cut 50 rows a page)", async () => {
    const { fetchPage, calls } = feed({ SOL: solPage.data, BTC: btcPage.data, ETH: ethPage.data }, 50);
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep, clock: () => RECORDED_MS });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(calls).toHaveLength(30); // 10 pages per asset
    expect(r.tape.requests).toBe(30);
    expect(r.tape.byAsset.BTC).toMatchObject({ fills: 7, txs: 6, notionalUsd: 13215.86, complete: true, pages: 10 });
    expect(r.tape.byAsset.SOL).toMatchObject({ fills: 1, complete: true, pages: 10 });
    expect(r.tape.byAsset.ETH).toMatchObject({ fills: 0, complete: true, pages: 10 });
    expect(r.tape.asOf).toBe(RECORDED_MS / 1000);
    // Each later page carries the cursor the previous one gave.
    expect(calls.filter((c) => c.includes("/SOL/")).map((c) => new URL(c, "https://x").searchParams.get("cursor"))).toEqual([
      null, "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9",
    ]);
  });

  it("reads the assets round-robin, so a quiet one finishes early and a busy one cannot starve it", async () => {
    const { fetchPage, calls } = feed({ SOL: solPage.data, BTC: btcPage.data.slice(0, 40), ETH: ethPage.data.slice(0, 10) }, 20);
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    const order = calls.slice(0, 6).map((c) => c.split("/")[3]);
    expect(order).toEqual(["SOL", "BTC", "ETH", "SOL", "BTC", "SOL"]);
    expect(r.ok && r.tape.total.complete).toBe(true);
  });

  it("gives up on a cursor the feed already handed out instead of looping", async () => {
    const fetchPage = async (): Promise<FillsPage> => ({ data: [fill({})], hasMore: true, nextCursor: "same" });
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("repeated cursor") });
  });
});

describe("request budget", () => {
  /** A feed that never ends: every page is inside the window and has a fresh cursor. */
  const endless = () => {
    let n = 0;
    const calls: string[] = [];
    const fetchPage = async (path: string): Promise<FillsPage> => {
      calls.push(path);
      n += 1;
      return { data: [fill({ timestamp: "2026-12-05T18:40:00Z", marketSymbol: path.split("/")[3] })], hasMore: true, nextCursor: `n${n}` };
    };
    return { fetchPage, calls };
  };

  it("never makes more than 80 requests; an unfinished asset is published as a lower bound", async () => {
    const { fetchPage, calls } = endless();
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    expect(TAPE_MAX_REQUESTS).toBe(80);
    expect(calls).toHaveLength(80);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tape.requests).toBe(80);
    expect(r.tape.total.complete).toBe(false);
    expect(r.tape.byAsset.SOL.complete).toBe(false);
    // Round-robin: 27 / 27 / 26 pages.
    expect([r.tape.byAsset.SOL.pages, r.tape.byAsset.BTC.pages, r.tape.byAsset.ETH.pages]).toEqual([27, 27, 26]);
  });

  it("honours a smaller budget", async () => {
    const { fetchPage, calls } = endless();
    await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep, budget: 7 });
    expect(calls).toHaveLength(7);
  });

  it("waits out a 429 for its Retry-After, and the retry counts against the budget", async () => {
    const slept: number[] = [];
    let first = true;
    const { fetchPage: inner, calls } = feed({ SOL: solPage.data.slice(0, 5) }, 10);
    const fetchPage = async (path: string) => {
      if (first) {
        first = false;
        calls.push(path);
        throw new PhoenixHttpError(429, 7);
      }
      return inner(path);
    };
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: async (ms) => void slept.push(ms), spacingMs: 350 });
    expect(r.ok).toBe(true);
    expect(slept).toContain(7000);
    expect(calls).toHaveLength(4); // the refused one, its retry, BTC, ETH
    expect(r.ok && r.tape.requests).toBe(4);
    // Requests are spaced, never back to back.
    expect(slept.filter((ms) => ms === 350)).toHaveLength(3);
  });

  it("a 429 without Retry-After waits the default 5 s", async () => {
    const slept: number[] = [];
    let first = true;
    const { fetchPage: inner } = feed({}, 10);
    const fetchPage = async (path: string) => {
      if (first) {
        first = false;
        throw new PhoenixHttpError(429);
      }
      return inner(path);
    };
    await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: async (ms) => void slept.push(ms) });
    expect(slept).toContain(5000);
  });

  it("a Retry-After over 60 s ends the pass and says how long to wait", async () => {
    const fetchPage = async (): Promise<FillsPage> => {
      throw new PhoenixHttpError(429, 300);
    };
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    expect(r).toEqual({ ok: false, error: "Phoenix rate limit (429), retry after 300s", requests: 1, retryAfterSecs: 300 });
  });

  it("gives up after 3 waited-out 429s in one pass", async () => {
    let n = 0;
    const fetchPage = async (): Promise<FillsPage> => {
      n += 1;
      throw new PhoenixHttpError(429, 1);
    };
    const r = await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep });
    expect(r.ok).toBe(false);
    expect(n).toBe(4);
  });

  it("any other failure ends the pass without a snapshot", async () => {
    const fetchPage = async (): Promise<FillsPage> => {
      throw new PhoenixHttpError(502);
    };
    expect(await collectTape({ baseUrl: "", nowMs: RECORDED_MS, fetchPage, sleep: noSleep })).toMatchObject({
      ok: false,
      error: "Phoenix fills SOL: HTTP 502",
    });
  });
});

describe("stale handling", () => {
  const tape = (asOf: number): TapeSnapshot =>
    summarizeTape({
      reads: {
        SOL: { liquidations: [{ asset: "SOL", ts: asOf - 60, liquidated: "short", baseQty: 2, notionalUsd: 112, sig: "x" }], complete: true, pages: 1 },
        BTC: { liquidations: [], complete: true, pages: 1 },
        ETH: { liquidations: [], complete: true, pages: 1 },
      },
      asOf,
      windowStart: asOf - TAPE_WINDOW_SECS,
      windowEnd: asOf,
      requests: 3,
    });

  it("fresh up to 30 minutes, stale after, unavailable when there is no snapshot", () => {
    const t = tape(10_000);
    expect(tapeStatus(t, 10_000 + TAPE_STALE_SECS)).toBe("fresh");
    expect(tapeStatus(t, 10_000 + TAPE_STALE_SECS + 1)).toBe("stale");
    expect(tapeStatus(null, 10_000)).toBe("unavailable");
    expect(tapeStatus(undefined, 10_000)).toBe("unavailable");
    expect(tapeStatus({ asOf: 1 } as unknown as TapeSnapshot, 10_000)).toBe("unavailable");
    expect(isTapeSnapshot(t)).toBe(true);
  });

  it("the health summary carries numbers only while fresh", () => {
    const t = tape(10_000);
    expect(tapeHealth(t, 10_100)).toEqual({ status: "fresh", asOf: 10_000, ageSecs: 100, fills: 1, notionalUsd: 112, complete: true });
    expect(tapeHealth(t, 10_000 + 3600)).toEqual({ status: "stale", asOf: 10_000, ageSecs: 3600 });
    expect(tapeHealth(null, 10_000)).toEqual({ status: "unavailable", asOf: null, ageSecs: null });
  });

  it("the keeper keeps its last good snapshot when a pass fails, and waits as long as Phoenix asked", () => {
    const d = { tape: tape(10_000) } as StoreData;
    applyTapeResult(d, { ok: false, error: "Phoenix rate limit (429), retry after 900s", requests: 1, retryAfterSecs: 900 }, 2_000_000);
    expect(d.tape?.asOf).toBe(10_000);
    expect(d.tapeJob).toEqual({ lastAttemptMs: 2_000_000, retryAtMs: 2_900_000, lastError: "Phoenix rate limit (429), retry after 900s" });
    expect(tapeDueInMs(d.tapeJob, 2_000_000)).toBe(900_000);
    applyTapeResult(d, { ok: true, tape: tape(20_000) }, 3_000_000);
    expect(d.tape?.asOf).toBe(20_000);
    expect(d.tapeJob).toEqual({ lastAttemptMs: 3_000_000 });
  });

  it("the job runs every 10 minutes, at once on a keeper that never ran it", () => {
    expect(tapeDueInMs(undefined, 5)).toBe(0);
    expect(tapeDueInMs({ lastAttemptMs: 1_000_000 }, 1_000_000)).toBe(600_000);
    expect(tapeDueInMs({ lastAttemptMs: 1_000_000 }, 1_700_000)).toBe(0);
  });
});

describe("WickTapeView", () => {
  const now = RECORDED_MS / 1000;
  const startSecs = now - TAPE_WINDOW_SECS;
  const fixtureTape = (complete = true): TapeSnapshot =>
    summarizeTape({
      reads: Object.fromEntries(
        (["SOL", "BTC", "ETH"] as Sym[]).map((s) => [s, { liquidations: readPage(PAGES[s], s, startSecs, now).liquidations, complete: s === "SOL" ? complete : true, pages: 1 }]),
      ) as Record<Sym, { liquidations: LiquidationFill[]; complete: boolean; pages: number }>,
      asOf: now,
      windowStart: startSecs,
      windowEnd: now,
      requests: 3,
    });
  const render = (props: Parameters<typeof WickTapeView>[0]) => renderToStaticMarkup(createElement(WickTapeView, props));
  const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

  it("fresh: the stat line, its label and time, and the latest liquidations with Solscan mainnet links", () => {
    const html = render({ tape: fixtureTape(), now: now + 60 });
    const t = text(html);
    expect(t).toContain("PHOENIX MAINNET DATA · liquidation fills");
    expect(t).toContain("Phoenix liquidations, last 24h: 8 fills · $13.5K · SOL 1 · BTC 7 · ETH 0");
    expect(t).toContain("as of 12:45 PM CST");
    expect(t).toContain("Latest liquidations");
    expect(t).toContain("BTC long liquidated");
    expect(html).toContain('data-state="fresh"');
    expect(html.match(/data-part="wick-tape-row"/g)).toHaveLength(7);
    const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(7);
    for (const l of links) expect(l).toMatch(/^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{43,88}$/);
    expect(html).not.toContain("cluster=devnet");
  });

  it("shows 10 rows by default and fewer on request", () => {
    const base = fixtureTape();
    const many: TapeSnapshot = { ...base, latest: Array.from({ length: 20 }, (_, i) => ({ ...base.latest[0], sig: `${base.latest[0].sig.slice(0, 40)}${i}` })) };
    expect(render({ tape: many, now }).match(/data-part="wick-tape-row"/g)).toHaveLength(10);
    expect(render({ tape: many, now, rows: 3 }).match(/data-part="wick-tape-row"/g)).toHaveLength(3);
    expect(render({ tape: many, now, list: false })).not.toContain("Latest liquidations");
  });

  it("stale: says stale and when it was last read, and shows no count", () => {
    const html = render({ tape: fixtureTape(), now: now + TAPE_STALE_SECS + 60 });
    const t = text(html);
    expect(html).toContain('data-state="stale"');
    expect(t).toContain("Phoenix liquidations, last 24h: stale · last read 12:45 PM CST");
    expect(t).not.toMatch(/\d+ fills/);
  });

  it("unavailable when the job has not run: never a zero", () => {
    for (const tape of [null, undefined, { junk: true } as unknown as TapeSnapshot]) {
      const html = render({ tape, now });
      expect(text(html)).toContain("Phoenix liquidations, last 24h: unavailable");
      expect(html).toContain('data-state="unavailable"');
      expect(text(html)).not.toMatch(/\b0 fills/);
      expect(html).not.toContain("Latest liquidations");
    }
  });

  it("three mounts: full by default, the stat line alone for the proof strip, the list alone lower down", () => {
    const full = render({ tape: fixtureTape(), now: now + 60 });
    expect(full).toContain('data-mode="full"');

    const strip = render({ tape: fixtureTape(), now: now + 60, list: false });
    expect(strip).toContain('data-mode="stat"');
    expect(text(strip)).toContain("Phoenix liquidations, last 24h: 8 fills · $13.5K · SOL 1 · BTC 7 · ETH 0");
    expect(text(strip)).toContain("PHOENIX MAINNET DATA · liquidation fills");
    expect(text(strip)).toContain("as of 12:45 PM CST · 7 liquidation txs");
    expect(strip).not.toContain('data-part="wick-tape-row"');
    expect(text(strip)).not.toContain("Latest");

    const lower = render({ tape: fixtureTape(), now: now + 60, stat: false });
    expect(lower).toContain('data-mode="list"');
    expect(text(lower)).toContain("Latest Phoenix liquidations");
    expect(text(lower)).toContain("PHOENIX MAINNET DATA · liquidation fills");
    expect(text(lower)).toContain("as of 12:45 PM CST · Solscan mainnet");
    expect(lower.match(/data-part="wick-tape-row"/g)).toHaveLength(7);
    expect(lower).not.toContain('data-part="wick-tape-stat"');
    expect(text(lower)).not.toContain("last 24h");
  });

  it("the list alone says reading, unavailable or stale, never an empty card or a zero", () => {
    expect(text(render({ tape: undefined, now, loading: true, stat: false }))).toContain("reading…");
    const none = render({ tape: null, now, stat: false });
    expect(none).toContain('data-state="unavailable"');
    expect(text(none)).toContain("unavailable");
    expect(none).not.toContain('data-part="wick-tape-latest"');
    const stale = render({ tape: fixtureTape(), now: now + TAPE_STALE_SECS + 60, stat: false });
    expect(stale).toContain('data-state="stale"');
    expect(text(stale)).toMatch(/stale · last read 12:45 PM CST \(3\dm ago\) · Solscan mainnet/);
  });

  it("loading before the keeper state answers", () => {
    expect(text(render({ tape: undefined, now, loading: true }))).toContain("last 24h: reading…");
  });

  it("an asset the pass could not finish is a lower bound", () => {
    const t = text(render({ tape: fixtureTape(false), now }));
    expect(t).toContain("last 24h: ≥ 8 fills · ≥ $13.5K · SOL ≥ 1 · BTC 7 · ETH 0");
    expect(t).toContain("partial: request budget reached, counts are lower bounds");
  });

  it("formats notional compactly and links mainnet Solscan", () => {
    expect(fmtCompactUsd(1_318_402)).toBe("$1.32M");
    expect(fmtCompactUsd(97_420)).toBe("$97.4K");
    expect(fmtCompactUsd(812.4)).toBe("$812");
    expect(fmtCompactUsd(0)).toBe("$0");
    expect(fmtCompactUsd(NaN)).toBe("—");
    expect(solscanMainnetTx("abc")).toBe("https://solscan.io/tx/abc");
  });
});

describe("keeper timer jobs and the tick lease", () => {
  const me = { id: "fly-1:42:abc", host: "fly-1", pid: 42 };
  const rec = (holder: string, expiresMs: number) => ({ ...me, holder, id: holder, acquiredMs: 0, renewedMs: 0, expiresMs });

  it("run only in the keeper that holds an unexpired lease, and never take it themselves", () => {
    expect(leaseHeldByMe(1_000, rec(me.id, 60_000), me)).toBe(true);
    expect(leaseHeldByMe(1_000, rec("fly-1:7:old", 60_000), me)).toBe(false);
    expect(leaseHeldByMe(61_000, rec(me.id, 60_000), me)).toBe(false);
    expect(leaseHeldByMe(1_000, null, me)).toBe(false);
  });
});
