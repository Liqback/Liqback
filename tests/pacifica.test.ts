/**
 * Pacifica, read-only (src/lib/venues/pacifica.ts), on recorded answers of its public REST API
 * (tests/fixtures/pacifica, recorded 2026-12-09 ~02:05 UTC): positions with Pacifica's own liquidation price, mark
 * candles fed to the Phoenix checker unchanged, the switch (off), and the page's labels. The keeper never reads it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectedOutcome } from "../keeper/verifier";
import { PACIFICA_COVER_HOLD, PACIFICA_LABEL, VENUES } from "../src/config/venues";
import { getVenue, pacificaVenue } from "../src/lib/venues/index";
import { positionsUrl, receiptSource, VENUE_META, venueOfAccount, venuesOn } from "../src/lib/venues/meta";
import {
  asCheckerCandles,
  pacLiqRead,
  parsePacCandles,
  parsePacMarkets,
  parsePacPositions,
  parsePacTicks,
  readPacificaPositions,
  type PacAccount,
  type PacCandle,
  type PacMarketInfo,
  type PacPosition,
  type PacPrice,
} from "../src/lib/venues/pacifica";
import { decodeVenueMarketName, VENUE_PREFIX } from "../src/lib/venues/pool-name";

const fx = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, "fixtures", "pacifica", name), "utf8")) as T;
type Read<T> = { status?: number; date: string; readMs: number; body: { success: boolean; data: T } };

const CROSS = fx<{ account: string; info: Read<PacMarketInfo[]>; prices: Read<PacPrice[]>; positions: Read<PacPosition[]>; accountInfo: Read<PacAccount> }>(
  "account-cross.json",
);
const UNKNOWN = fx<{ positions: Read<PacPosition[]>; accountInfo: Read<null> }>("account-unknown.json");
const MARK = fx<Read<PacCandle[]> & { start: number; end: number }>("kline-mark-sol-1m.json");
const TRADE = fx<Read<PacCandle[]>>("kline-trade-sol-1m.json");
const MARKETS = parsePacMarkets(CROSS.prices.body.data, CROSS.info.body.data);
const FIRST = MARK.start; // 01:11 UTC, the first recorded minute
const at = (minute: number) => FIRST + minute * 60;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the switch", () => {
  it("Pacifica stays off: the paste flow does not offer it and the registry does not hand it out", () => {
    expect(VENUES.PACIFICA_ENABLED).toBe(false);
    expect(venuesOn()).toEqual(["phoenix"]);
    expect(getVenue("pacifica")).toBeNull();
    expect(getVenue("pacifica", { PACIFICA_ENABLED: true })).toBe(pacificaVenue);
    expect(venuesOn({ PACIFICA_ENABLED: true })).toEqual(["phoenix", "pacifica"]);
    expect(venuesOn({ HYPERLIQUID_ENABLED: true, PACIFICA_ENABLED: true })).toEqual(["phoenix", "hyperliquid", "pacifica"]);
  });

  it("a Solana wallet stays on the venue picked; with nothing picked it is Phoenix's, as before", () => {
    const wallet = CROSS.account;
    const on = venuesOn({ HYPERLIQUID_ENABLED: true, PACIFICA_ENABLED: true });
    expect(venueOfAccount(wallet, on)).toBe("phoenix");
    expect(venueOfAccount(wallet, on, "pacifica")).toBe("pacifica");
    expect(venueOfAccount(wallet, on, "phoenix")).toBe("phoenix");
    // A 0x address is Hyperliquid's whichever venue is picked; with Pacifica off, a wallet never lands there.
    expect(venueOfAccount("0x98cfe73b3f1e5c4b2d66f3a2c1c6a0d5e3b7f9a1", on, "pacifica")).toBe("hyperliquid");
    expect(venueOfAccount(wallet, ["phoenix"], "pacifica")).toBe("phoenix");
    expect(positionsUrl("pacifica", wallet)).toBe(`/api/venues/pacifica/position?account=${wallet}`);
  });

  it("the route answers 404 while the switch is off, and reads nothing", async () => {
    const { GET } = await import("../src/app/api/venues/pacifica/position/route");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/pacifica/position?account=${CROSS.account}`));
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 30_000);

  it("no pool can settle on Pacifica, and the keeper never reads it", () => {
    expect(Object.keys(VENUE_PREFIX)).toEqual(["phoenix", "hyperliquid", "jupiter"]);
    expect(decodeVenueMarketName("ABG-PC:SOL:DN:59.7:1796782260")).toBeNull();
    for (const f of readdirSync(join(__dirname, "..", "keeper")).filter((n) => n.endsWith(".ts"))) {
      expect(readFileSync(join(__dirname, "..", "keeper", f), "utf8"), f).not.toMatch(/pacifica/i);
    }
    expect(() => receiptSource("pacifica-live")).toThrow("Cover is not sold on this venue's positions yet.");
  });
});

describe("positions, from a recorded cross account", () => {
  const positions = parsePacPositions(CROSS.account, CROSS.positions.body.data, CROSS.accountInfo.body.data, MARKETS);
  const by = (s: string) => positions.find((p) => p.symbol === s)!;
  const EQUITY = 454274.788925;

  it("keeps SOL, BTC and ETH, each with its side, size and Pacifica's mark and oracle", () => {
    expect(positions.map((p) => `${p.symbol}:${p.side}`).sort()).toEqual(["BTC:long", "ETH:short", "SOL:short"]);
    expect(by("SOL")).toMatchObject({
      id: `${CROSS.account}:pc:SOL`,
      source: "pacifica-live",
      venue: "pacifica",
      authority: CROSS.account,
      sizeBase: 4670.44,
      entryPrice: 65.55296,
      markPrice: 59.91,
      oraclePrice: 59.934956,
      collateralUsd: EQUITY,
      marginShared: 8,
    });
    expect(by("SOL").notionalUsd).toBeCloseTo(4670.44 * 59.91, 6);
    expect(by("SOL").unrealizedPnlUsd).toBeCloseTo(4670.44 * (65.55296 - 59.91), 6);
    expect(by("BTC").unrealizedPnlUsd).toBeCloseTo(4.39154 * (47631.58 - 47316.504708), 6);
  });

  it("uses Pacifica's own liquidation price; a negative one is none", () => {
    expect(by("SOL").liqPrice).toBe(153.36967);
    expect(by("ETH").liqPrice).toBe(18785.901972);
    expect(by("BTC").liqPrice).toBeNull(); // Pacifica: -56375.627497
    expect(by("SOL").distanceToLiqPct).toBeCloseTo(((153.36967 - 59.91) / 59.91) * 100, 6);
    expect(by("BTC").distanceToLiqPct).toBeNull();
    // Ours is not worked out (its published formula misses cross positions by 1-48%), so `agrees` is null.
    expect(pacLiqRead({ position: CROSS.positions.body.data.find((p) => p.symbol === "SOL")! })).toEqual({ price: 153.36967, reported: 153.36967, computed: null, agrees: null });
  });

  it("all eight cross positions share the equity: the account's leverage counts every symbol at its mark", () => {
    const all = CROSS.positions.body.data;
    const notional = all.reduce((s, p) => s + Number(p.amount) * MARKETS[p.symbol].mark, 0);
    expect(by("ETH").accountLeverage).toBeCloseTo(notional / EQUITY, 9);
    expect(by("ETH").leverage).toBeCloseTo(1.5326711306, 8);
  });

  it("an isolated position (constructed: none was open among the accounts read) uses its own margin", () => {
    const iso: PacPosition = { symbol: "SOL", side: "bid", amount: "10", entry_price: "60", margin: "120", isolated: true, liquidation_price: "54.3" };
    const [p] = parsePacPositions(CROSS.account, [iso], CROSS.accountInfo.body.data, MARKETS);
    expect(p).toMatchObject({ id: `${CROSS.account}:pc:SOL:iso`, side: "long", collateralUsd: 120, liqPrice: 54.3 });
    expect(p.leverage).toBeCloseTo((10 * 59.91) / 120, 9);
    expect(p.marginShared).toBeUndefined();
  });

  it("ticks carry Pacifica's own time", () => {
    const ticks = parsePacTicks(MARKETS, 1);
    expect(ticks.SOL).toEqual({ symbol: "SOL", mark: 59.91, oracle: 59.934956, ts: 1, sourceMs: 1796782115497 });
    expect(Object.keys(ticks).sort()).toEqual(["BTC", "ETH", "SOL"]);
  });
});

describe("the read, on recorded answers (Pacifica's host only)", () => {
  /** Serves the recordings by path; any other host fails the test. */
  function serve(positions: Read<unknown>, account: Read<unknown>) {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      urls.push(u);
      if (!u.startsWith("https://api.pacifica.fi/api/v1/")) throw new Error(`unexpected request to ${u}`);
      const path = u.slice("https://api.pacifica.fi/api/v1/".length).split("?")[0];
      const r = path === "positions" ? positions : path === "account" ? account : path === "info" ? CROSS.info : path === "info/prices" ? CROSS.prices : null;
      if (!r) throw new Error(`unexpected path ${path}`);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }) as typeof fetch;
    return urls;
  }

  it("an account Pacifica has never seen: no positions, said so", async () => {
    const urls = serve(UNKNOWN.positions, UNKNOWN.accountInfo);
    const r = await readPacificaPositions("11111111111111111111111111111112");
    expect(r).toEqual({ ok: true, positions: [], noAccount: true });
    expect(urls.every((u) => u.startsWith("https://api.pacifica.fi/"))).toBe(true);
  });

  it("the recorded account, through the venue", async () => {
    serve(CROSS.positions, CROSS.accountInfo);
    const r = await pacificaVenue.positions(` ${CROSS.account} `);
    expect(r.ok && r.positions.map((p) => p.symbol).sort()).toEqual(["BTC", "ETH", "SOL"]);
  });

  it("busy (429) is said as busy, not as a failure", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "3" } })) as typeof fetch;
    expect(await readPacificaPositions("So11111111111111111111111111111111111111112")).toEqual({ ok: false, busy: true, retryAfterSecs: 3 });
  });
});

describe("mark candles, checked by the Phoenix checker unchanged", () => {
  const candles = parsePacCandles(MARK.body.data, MARK.start, MARK.end);
  const checker = asCheckerCandles(candles);
  const pool = (createdMinute: number, endMinute: number, strike: number) => ({
    pda: "P",
    name: `ABG:SOL:DN:${strike}:${at(endMinute) + 7}`,
    dir: "DN" as const,
    strike,
    createdAt: at(createdMinute) + 7,
    endTs: at(endMinute) + 7,
    touch: null,
    resolved: null,
  });

  it("are mark candles, one per minute, and differ from Pacifica's trade candles", () => {
    expect(pacificaVenue.candleBasis).toBe("mark");
    expect(candles).toHaveLength(61);
    expect(candles.every((c) => c.basis === "mark")).toBe(true);
    expect(candles[27]).toMatchObject({ time: at(27) * 1000, low: 59.7 });
    const trade = new Map(TRADE.body.data.map((c) => [c.t, Number(c.l)]));
    expect(candles.filter((c) => trade.has(c.time) && trade.get(c.time) !== c.low).length).toBeGreaterThan(30);
  });

  it("NO: every minute covered and none reached K (59.7)", () => {
    expect(expectedOutcome(pool(0, 20, 59.7), checker)).toEqual({ verdict: "no", reason: "every minute of the window is covered and none crossed" });
  });

  it("YES: the 01:38 UTC mark candle reached 59.7", () => {
    expect(expectedOutcome(pool(25, 35, 59.7), checker)).toEqual({ verdict: "yes", reason: "the 01:38 UTC candle crossed 59.7" });
  });

  it("unknown: only the straddling minute at the window's end reached K (59.72)", () => {
    expect(expectedOutcome(pool(0, 20, 59.72), checker).verdict).toBe("unknown");
  });
});

describe("the page's words", () => {
  it("every Pacifica position carries the honest label, and its cover card says cover is not on sale", () => {
    expect(PACIFICA_LABEL).toBe("Pacifica mainnet, read-only; cover on Solana devnet, test money");
    expect(VENUE_META.pacifica).toMatchObject({ name: "Pacifica", label: PACIFICA_LABEL, coverHold: PACIFICA_COVER_HOLD });
    expect(VENUE_META.phoenix.label).toBeNull();
    const card = readFileSync(join(__dirname, "..", "src", "components", "PositionCard.tsx"), "utf8").replace(/\s+/g, " ");
    expect(card).toContain('data-part="venue-label"> {VENUE_META[positionVenue(pos)].label} </p>');
    const view = readFileSync(join(__dirname, "..", "src", "components", "ProtectView.tsx"), "utf8").replace(/\s+/g, " ");
    expect(view).toContain("venueHold={offVenue && position ? VENUE_META[positionVenue(position)].coverHold : null}");
  });
});
