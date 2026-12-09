/**
 * Jupiter Perps, read-only (src/lib/venues/jupiter.ts), on accounts recorded from Solana mainnet on 2026-12-09
 * (tests/fixtures/jupiter/positions.json): position PDAs derived from the wallet, the custodies and dovesAg oracles,
 * and beside them Jupiter's own positions API for the same wallets, the figures its app shows. Our liquidation price is
 * checked against Jupiter's on every recorded position. The switch is off, and the keeper never reads Jupiter.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { JUPITER_COVER_HOLD, JUPITER_LABEL, VENUES } from "../src/config/venues";
import { getVenue, jupiterVenue } from "../src/lib/venues/index";
import {
  computeJupLiq,
  decodeJupCustody,
  decodeJupOracle,
  decodeJupPosition,
  JUP_CUSTODIES,
  jupLiqRead,
  jupPositionSlots,
  parseJupPositions,
  readJupiterOracles,
  readJupiterPositions,
  type JupCustody,
  type JupCustodyName,
  type JupPrices,
} from "../src/lib/venues/jupiter";
import { positionsUrl, receiptSource, VENUE_META, venueOfAccount, venuePriceNote, venuesOn } from "../src/lib/venues/meta";
import { VENUE_PREFIX } from "../src/lib/venues/pool-name";
import { LIQ_AGREE_REL } from "../src/lib/venues/types";

type Rpc = { date: string; readMs: number; body: { result: { context: { slot: number }; value: ({ data: [string, string]; owner: string } | null)[] } } };
interface ApiPosition {
  positionPubkey: string;
  side: "long" | "short";
  marketMint: string;
  entryPrice: string;
  liquidationPrice: string;
  leverage: string;
  collateralUsd: string;
  size: string;
}
interface Recorded {
  wallets: Record<string, { pdas: { symbol: string; side: string; collateral: string; key: string }[]; positions: Rpc; api: { date: string; body: { dataList: ApiPosition[]; count: number } } }>;
  custodies: { keys: Record<JupCustodyName, string>; read: Rpc };
  oracles: { keys: string[]; read: Rpc };
}
const REC = JSON.parse(readFileSync(join(__dirname, "fixtures", "jupiter", "positions.json"), "utf8")) as Recorded;
const bytes = (a: { data: [string, string] } | null) => (a ? Uint8Array.from(Buffer.from(a.data[0], "base64")) : null);
const NAMES = Object.keys(JUP_CUSTODIES) as JupCustodyName[];
const CUSTODIES = Object.fromEntries(NAMES.map((n, i) => [n, decodeJupCustody(bytes(REC.custodies.read.body.result.value[i])!)!])) as Record<JupCustodyName, JupCustody>;
const ORACLES = REC.oracles.read.body.result.value.map((a) => decodeJupOracle(bytes(a)!)!);
const PRICES: JupPrices = { SOL: ORACLES[0], ETH: ORACLES[1], BTC: ORACLES[2] };
const WALLETS = Object.keys(REC.wallets);
const TRADERS = WALLETS.filter((w) => REC.wallets[w].api.body.count > 0);
const NEVER = "11111111111111111111111111111112";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the switch", () => {
  it("Jupiter stays off: the paste flow does not offer it and the registry does not hand it out", () => {
    expect(VENUES.JUPITER_ENABLED).toBe(false);
    expect(venuesOn()).toEqual(["phoenix"]);
    expect(getVenue("jupiter")).toBeNull();
    expect(getVenue("jupiter", { JUPITER_ENABLED: true })).toBe(jupiterVenue);
    expect(venuesOn({ PACIFICA_ENABLED: true, JUPITER_ENABLED: true })).toEqual(["phoenix", "pacifica", "jupiter"]);
    expect(venueOfAccount(TRADERS[0], ["phoenix", "jupiter"], "jupiter")).toBe("jupiter");
    expect(positionsUrl("jupiter", TRADERS[0])).toBe(`/api/venues/jupiter/position?wallet=${TRADERS[0]}`);
  });

  it("the route answers 404 while the switch is off, and reads nothing", async () => {
    const { GET } = await import("../src/app/api/venues/jupiter/position/route");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/jupiter/position?wallet=${TRADERS[0]}`));
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 30_000);

  it("the keeper reads Jupiter only behind the switch or for its own open ABG-JP pools, and sells cover only behind the switch", () => {
    expect(VENUE_PREFIX.jupiter).toBe("ABG-JP");
    const core = readFileSync(join(__dirname, "..", "keeper", "core.ts"), "utf8").replace(/\s+/g, " ");
    // The pass and the verifier run with the switch on, or while a pool of the venue is still there (security review
    // L3: switching off stops new pools, never the guard on open ones). /state's risk view is the switch's alone.
    expect(core.match(/if \(VENUES\.JUPITER_ENABLED\) \{/g)).toBeNull();
    expect(core).toContain('if (VENUES.JUPITER_ENABLED || openOn(markets, "jupiter")) {');
    expect(core).toContain('if (VENUES.JUPITER_ENABLED || markets.some((m) => m.venue === "jupiter")) {');
    expect(core).toContain("...(VENUES.JUPITER_ENABLED ? { jupRisk: JUP_RISK.riskView(jupTicksCached()) } : {}),");
    // discover adopts the keeper's own ABG-JP pools either way: they exist, so they are guarded and resolved.
    expect(core).toContain("const venued = phoenix ? null : decodeVenueMarketName(name);");
    expect(core).toContain('if (venue === "jupiter" && (!VENUES.JUPITER_ENABLED || demo)) throw new Error("Jupiter cover is switched off on this deployment.");');
    expect(core).toContain("on: () => VENUES.JUPITER_ENABLED,");
    // Only these keeper files name Jupiter.
    const naming = readdirSync(join(__dirname, "..", "keeper"))
      .filter((n) => n.endsWith(".ts") && /jupiter/i.test(readFileSync(join(__dirname, "..", "keeper", n), "utf8")))
      .sort();
    expect(naming).toEqual(["core.ts", "hl-risk.ts", "hl-watch.ts", "jup-watch.ts", "resolver.ts", "store.ts"]);
    expect(() => receiptSource("jupiter-live")).toThrow("Cover is not sold on this venue's positions yet.");
  });
});

describe("the accounts, as recorded", () => {
  it("each wallet's nine position PDAs are derived as the program derives them: every position Jupiter lists is among them", () => {
    for (const w of WALLETS) {
      const slots = jupPositionSlots(w);
      expect(slots.map((s) => s.key)).toEqual(REC.wallets[w].pdas.map((p) => p.key));
      for (const p of REC.wallets[w].api.body.dataList) expect(slots.map((s) => s.key)).toContain(p.positionPubkey);
    }
    expect(jupPositionSlots(NEVER).map((s) => `${s.symbol}:${s.side}:${s.collateral}`)).toEqual([
      "SOL:long:SOL",
      "SOL:short:USDC",
      "SOL:short:USDT",
      "ETH:long:ETH",
      "ETH:short:USDC",
      "ETH:short:USDT",
      "BTC:long:BTC",
      "BTC:short:USDC",
      "BTC:short:USDT",
    ]);
  });

  it("custodies decode to the pool's own settings: 500x, a 0.06% close fee, each its own mint", () => {
    expect(CUSTODIES.SOL).toMatchObject({ mint: "So11111111111111111111111111111111111111112", decimals: 9, maxLeverage: 5_000_000n, decreasePositionBps: 6n });
    expect(CUSTODIES.USDC).toMatchObject({ mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, tradeImpactFeeScalar: 0n });
    expect(NAMES.map((n) => CUSTODIES[n].dovesAgOracle).slice(0, 3)).toEqual(REC.oracles.keys);
  });

  it("each oracle is its market's (same mint), with Jupiter's on-chain time, written a second before the read", () => {
    const readSecs = Math.floor(REC.oracles.read.readMs / 1000);
    (["SOL", "ETH", "BTC"] as const).forEach((s, i) => {
      expect(ORACLES[i].mint).toBe(CUSTODIES[s].mint);
      expect(Math.abs(readSecs - ORACLES[i].publishTs)).toBeLessThanOrEqual(5);
    });
    expect(ORACLES[0].price).toBeGreaterThan(50);
    expect(ORACLES[2].price).toBeGreaterThan(40_000);
  });

  it("anything that is not the account asked for decodes to null", () => {
    const sol = bytes(REC.custodies.read.body.result.value[0])!;
    expect(decodeJupPosition(sol)).toBeNull();
    expect(decodeJupOracle(sol)).toBeNull();
    expect(decodeJupCustody(bytes(REC.oracles.read.body.result.value[0])!)).toBeNull();
    expect(decodeJupPosition(new Uint8Array(216))).toBeNull();
  });
});

describe("our liquidation price, against the figure Jupiter's app shows", () => {
  const cases = TRADERS.flatMap((w) =>
    REC.wallets[w].api.body.dataList.map((api) => {
      const i = REC.wallets[w].pdas.findIndex((p) => p.key === api.positionPubkey);
      const position = decodeJupPosition(bytes(REC.wallets[w].positions.body.result.value[i])!)!;
      const slot = REC.wallets[w].pdas[i];
      return { w, api, position, custody: CUSTODIES[slot.symbol as JupCustodyName], collateral: CUSTODIES[slot.collateral as JupCustodyName] };
    }),
  );

  it("covers every open position in the recording: twelve, on SOL, ETH and BTC, longs and shorts", () => {
    expect(cases).toHaveLength(12);
    expect(new Set(cases.map((c) => c.api.marketMint))).toEqual(new Set([CUSTODIES.SOL.mint, CUSTODIES.ETH.mint, CUSTODIES.BTC.mint]));
    expect(new Set(cases.map((c) => c.api.side))).toEqual(new Set(["long", "short"]));
  });

  it("agrees with Jupiter's within 0.01% (LIQ_AGREE_REL, the bound Hyperliquid's check uses) on every one", () => {
    let worst = 0;
    for (const c of cases) {
      const ours = computeJupLiq({ position: c.position, custody: c.custody, collateralCustody: c.collateral })!;
      const theirs = Number(c.api.liquidationPrice);
      expect(Math.abs(ours - theirs) / theirs, `${c.api.positionPubkey} ours ${ours} Jupiter ${theirs}`).toBeLessThanOrEqual(LIQ_AGREE_REL);
      worst = Math.max(worst, Math.abs(ours - theirs));
    }
    // Jupiter shows the figure to the cent; ours is never more than 1.2 cents from it (BTC, at $45,161.77).
    expect(worst).toBeLessThan(0.012);
  });

  it("is the one the page uses: Jupiter publishes none on chain", () => {
    const c = cases[0];
    const read = jupLiqRead({ position: c.position, custody: c.custody, collateralCustody: c.collateral });
    expect(read.reported).toBeNull();
    expect(read.agrees).toBeNull();
    expect(read.price).toBe(read.computed);
  });
});

describe("positions", () => {
  it("each wallet's open positions, as Jupiter lists them; closed ones (size 0, still on chain) are left out", () => {
    for (const w of WALLETS) {
      const slots = jupPositionSlots(w);
      const accounts = REC.wallets[w].positions.body.result.value.map(bytes);
      const positions = parseJupPositions(w, slots, accounts, CUSTODIES, PRICES);
      const api = REC.wallets[w].api.body.dataList;
      expect(positions).toHaveLength(api.length);
      for (const a of api) {
        const slot = slots.find((s) => s.key === a.positionPubkey)!;
        const p = positions.find((x) => x.id === `${w}:jup:${slot.symbol}:${slot.side}:${slot.collateral}`)!;
        expect(p).toMatchObject({ source: "jupiter-live", venue: "jupiter", authority: w, side: a.side });
        expect(p.entryPrice.toFixed(2)).toBe(a.entryPrice);
        expect(p.collateralUsd).toBeCloseTo(Number(a.collateralUsd) / 1e6, 6);
        expect(Math.abs(p.leverage - Number(a.leverage))).toBeLessThanOrEqual(0.01);
        expect(Math.abs(p.liqPrice! - Number(a.liquidationPrice)) / Number(a.liquidationPrice)).toBeLessThanOrEqual(LIQ_AGREE_REL);
        expect(p.markPrice).toBe(PRICES[slot.symbol]!.price);
        expect(p.oraclePrice).toBe(p.markPrice);
      }
    }
    // HRvT… holds five position accounts on chain, one of them open.
    const hr = "HRvTmGuf9JfksCKU32QJCkfMKNsryUEJo7B2J6KfR3Yy";
    expect(REC.wallets[hr].positions.body.result.value.filter(Boolean)).toHaveLength(5);
  });
});

describe("the read, on recorded RPC answers (Solana mainnet RPC only)", () => {
  /** getMultipleAccounts answered from the recording by key; any other request fails the test. */
  const byKey = new Map<string, { data: [string, string]; owner: string } | null>();
  beforeAll(() => {
    for (const w of WALLETS) REC.wallets[w].pdas.forEach((p, i) => byKey.set(p.key, REC.wallets[w].positions.body.result.value[i]));
    NAMES.forEach((n, i) => byKey.set(JUP_CUSTODIES[n], REC.custodies.read.body.result.value[i]));
    REC.oracles.keys.forEach((k, i) => byKey.set(k, REC.oracles.read.body.result.value[i]));
  });
  function serve() {
    const hosts = new Set<string>();
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      hosts.add(new URL(String(url)).host);
      const body = JSON.parse(String(init?.body)) as { method: string; params: [string[]] };
      if (body.method !== "getMultipleAccounts") throw new Error(`unexpected ${body.method}`);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { context: { slot: 479225388 }, value: body.params[0].map((k) => byKey.get(k) ?? null) } }), { status: 200 });
    }) as typeof fetch;
    return hosts;
  }

  it("a wallet's positions, through the venue", async () => {
    const hosts = serve();
    const w = "2Fez1qzNj9FQqBZZcUGsaLzKbbhu24gcbYp5munEduBx";
    const r = await jupiterVenue.positions(` ${w} `);
    expect(r.ok && r.positions.map((p) => `${p.symbol}:${p.side}`).sort()).toEqual(REC.wallets[w].api.body.dataList.map((a) => `SOL:${a.side}`).sort());
    expect([...hosts]).toEqual(["api.mainnet-beta.solana.com"]);
  });

  it("a wallet that never traded: no positions, said so", async () => {
    serve();
    expect(await readJupiterPositions(NEVER)).toEqual({ ok: true, positions: [], noAccount: true });
  });

  it("the oracle, as a keeper sample would record it: value, on-chain time, account, slot", async () => {
    serve();
    const o = await readJupiterOracles();
    expect(o.SOL).toMatchObject({ symbol: "SOL", price: ORACLES[0].price, publishTs: ORACLES[0].publishTs, account: REC.oracles.keys[0], slot: 479225388 });
    expect(Object.keys(o).sort()).toEqual(["BTC", "ETH", "SOL"]);
    const tick = await jupiterVenue.markPrice("BTC");
    expect(tick).toMatchObject({ mark: ORACLES[2].price, oracle: ORACLES[2].price, sourceMs: ORACLES[2].publishTs * 1000 });
  });

  it("busy RPC (429) is said as busy", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 429 })) as typeof fetch;
    expect(await readJupiterPositions("So11111111111111111111111111111111111111112")).toEqual({ ok: false, busy: true });
  });

  it("there is no history to check a touch against", async () => {
    expect(jupiterVenue.candleBasis).toBe("none");
    expect(await jupiterVenue.candles("SOL", 0, 60)).toEqual([]);
  });
});

describe("the page's words", () => {
  it("every Jupiter position carries the honest label, and its cover card says cover is not on sale", () => {
    expect(JUPITER_LABEL).toBe("Jupiter Perps on Solana mainnet, read-only; cover on Solana devnet, test money");
    expect(VENUE_META.jupiter).toMatchObject({ name: "Jupiter", label: JUPITER_LABEL, coverHold: JUPITER_COVER_HOLD, liqSource: "computed" });
  });

  it("the card says the liquidation price is ours, worked out from Jupiter's accounts, not Jupiter's own", () => {
    expect(venuePriceNote("jupiter")).toBe(
      "Entry and the oracle price above are Jupiter's own, read every 10 seconds. The liquidation price is worked out from Jupiter's accounts the way its own code does, and can differ from its app by a cent.",
    );
    expect(venuePriceNote("pacifica")).toBe("Mark, entry and liquidation above are Pacifica's own, read every 10 seconds.");
    expect(venuePriceNote("hyperliquid")).toBe("Mark, entry and liquidation above are Hyperliquid's own, read every 10 seconds.");
    const card = readFileSync(join(__dirname, "..", "src", "components", "PositionCard.tsx"), "utf8").replace(/\s+/g, " ");
    expect(card).toContain("positions yet. {venuePriceNote(positionVenue(pos))}");
    expect(card).not.toContain("the chart draws Phoenix prices");
    expect(card).toContain('data-part="venue-no-chart"');
  });
});
