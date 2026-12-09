import { describe, expect, it } from "vitest";
import {
  COVER_MARKET_STATUS,
  STATE_MARKETS,
  computeTraction,
  coverMarketStatus,
  isCoverMarketAnswer,
  isAddress,
  listMarkets,
  lookupMarket,
  markTestEvents,
  parseWalletList,
  pathExtremes,
  toPublic,
} from "../keeper/public";
import type { KeeperMarket, PolicyEvent } from "../src/lib/types";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const TEST_WALLET = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const TRADER_A = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const TRADER_B = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const POOL = "CZfatAuEmzvw4WChHZvQVyBhNcrcbToVw15bPLTiK9AX";
const NOW = 1_796_333_000;

/** A base58 address that differs per index (valid alphabet, 44 chars). */
const addr = (i: number): string => {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const a = alphabet[i % 58];
  const b = alphabet[Math.floor(i / 58) % 58];
  return `Poo1${b}${a}`.padEnd(44, "x");
};

const market = (i: number, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda: addr(i),
  marketId: 1000 + i,
  name: `ABG:SOL:DN:${6500 + i}:5m:D`,
  symbol: "SOL",
  dir: "DN",
  strike: 65 + i / 100,
  endTs: NOW - i * 300,
  demo: true,
  createdAt: NOW - i * 300 - 300,
  createSig: `create-${i}`,
  minPx: 66,
  maxPx: 70,
  samples: 150,
  touch: null,
  resolved: { side: "no", sig: `resolve-${i}`, ts: NOW - i * 300 + 4 },
  residualsClaimed: true,
  ...over,
});

const store = (n: number): Record<string, KeeperMarket> => Object.fromEntries(Array.from({ length: n }, (_, i) => [addr(i), market(i)]));

const ev = (kind: PolicyEvent["kind"], wallet: string, yes: number, usdc: number, n = 0): PolicyEvent => ({
  sig: `${kind}-${wallet.slice(0, 4)}-${n}`,
  market: POOL,
  wallet,
  ts: NOW - n,
  kind,
  yes,
  usdc,
});

describe("the pool list in /state", () => {
  it("carries the newest pools only, open ones first", () => {
    const all = store(STATE_MARKETS + 25);
    const open = market(900, { endTs: NOW + 240, resolved: null });
    all[open.pda] = open;
    const list = listMarkets(all);
    expect(list).toHaveLength(STATE_MARKETS);
    expect(list[0].pda).toBe(open.pda);
    expect(list.map((m) => m.endTs)).toEqual([...list.map((m) => m.endTs)].sort((a, b) => b - a));
    // The oldest pools are the ones left out.
    expect(list.some((m) => m.pda === addr(STATE_MARKETS + 24))).toBe(false);
  });

  it("never leaks keeper bookkeeping", () => {
    const stored = {
      ...market(1),
      lastIndexMs: 123,
      indexedSig: "cursor",
      resolveSigAttempts: 3,
      lastResolveSigAttemptMs: 456,
    } as KeeperMarket;
    const pub = toPublic(stored) as unknown as Record<string, unknown>;
    expect(Object.keys(pub).sort()).toEqual(
      ["createSig", "createdAt", "demo", "dir", "endTs", "marketId", "maxPx", "minPx", "name", "pda", "residualsClaimed", "resolved", "samples", "strike", "symbol", "touch"].sort(),
    );
  });
});

describe("looking up one pool by address", () => {
  it("finds a pool that has aged out of the /state list, proof and resolution intact", () => {
    const all = store(STATE_MARKETS + 25);
    const oldest = addr(STATE_MARKETS + 24);
    const touch = { ts: NOW - 31_000, px: 64.9, source: "phoenix-mark" } as unknown as KeeperMarket["touch"];
    all[oldest] = { ...all[oldest], touch, resolved: { side: "yes", sig: "resolve-old", ts: NOW - 30_000 } };
    expect(listMarkets(all).some((m) => m.pda === oldest)).toBe(false);

    const found = lookupMarket(all, oldest);
    expect(found?.pda).toBe(oldest);
    expect(found?.touch).toEqual(touch);
    expect(found?.resolved).toEqual({ side: "yes", sig: "resolve-old", ts: NOW - 30_000 });
  });

  it("returns nothing for a pool the keeper does not know", () => {
    expect(lookupMarket(store(3), POOL)).toBeNull();
  });

  it("returns nothing for anything that is not an address, including object internals", () => {
    const all = store(3);
    for (const bad of ["", "abc", "__proto__", "constructor", "toString", "hasOwnProperty", "0OIl".repeat(10), `${addr(0)}/../x`, null, undefined, 42, {}]) {
      expect(lookupMarket(all, bad)).toBeNull();
    }
  });
});

describe("wallet list from the environment", () => {
  it("reads commas, spaces and new lines, drops junk and repeats", () => {
    expect(parseWalletList(` ${TEST_WALLET}, ${TRADER_A}\n${TEST_WALLET} not-an-address ,, `)).toEqual([TEST_WALLET, TRADER_A]);
  });

  it("is empty when unset", () => {
    expect(parseWalletList(undefined)).toEqual([]);
    expect(parseWalletList("")).toEqual([]);
  });

  it("knows an address from a lookalike", () => {
    expect(isAddress(KEEPER)).toBe(true);
    expect(isAddress(KEEPER.replace("D", "0"))).toBe(false);
    expect(isAddress(KEEPER.slice(0, 20))).toBe(false);
  });
});

describe("traction", () => {
  const events: PolicyEvent[] = [
    ev("lp-deposit", KEEPER, 0, 5000, 1),
    ev("buy", TRADER_A, 100, 4.2, 2),
    ev("buy", TRADER_A, 50, 2.1, 3),
    ev("sell", TRADER_A, 50, 1.9, 4),
    ev("buy", TRADER_B, 200, 9, 5),
    ev("claim", TRADER_B, 200, 200, 6),
    ev("buy", TEST_WALLET, 125, 4.45, 7),
    ev("sell", TEST_WALLET, 125, 3.3, 8),
    ev("lp-deposit", TEST_WALLET, 0, 50, 9),
    ev("lp-withdraw", TEST_WALLET, 50, 50, 10),
    ev("claim", KEEPER, 3970, 4220, 11),
  ];

  it("is zero when nothing has happened", () => {
    expect(computeTraction([], 0, [KEEPER])).toEqual({ wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, premiumsUsd: 0, pools: 0 });
  });

  it("counts cover bought and traded, not liquidity moves or claims, and never the keeper", () => {
    const t = computeTraction(events, 12, [KEEPER]);
    expect(t.wallets).toBe(3);
    expect(t.policies).toBe(4);
    expect(t.coverUsd).toBeCloseTo(100 + 50 + 200 + 125, 6);
    expect(t.volumeUsd).toBeCloseTo(4.2 + 2.1 + 1.9 + 9 + 4.45 + 3.3, 6);
    // Premiums are the buys alone (the home strip and /stats both call them that); volume adds sell-backs.
    const buys = events.filter((e) => e.kind === "buy" && e.wallet !== KEEPER);
    expect(t.premiumsUsd).toBeCloseTo(buys.reduce((s, e) => s + e.usdc, 0), 6);
    expect(t.premiumsUsd!).toBeLessThan(t.volumeUsd);
    expect(t.pools).toBe(12);
  });

  it("leaves listed test wallets out, so a test run does not read as adoption", () => {
    const t = computeTraction(events, 12, [KEEPER, TEST_WALLET]);
    expect(t.wallets).toBe(2);
    expect(t.policies).toBe(3);
    expect(t.coverUsd).toBeCloseTo(350, 6);
    expect(t.volumeUsd).toBeCloseTo(4.2 + 2.1 + 1.9 + 9, 6);
    // Pools are on-chain facts whoever traded in them.
    expect(t.pools).toBe(12);
  });

  it("with every buyer excluded it says zero, not a leftover", () => {
    const t = computeTraction(events, 12, [KEEPER, TEST_WALLET, TRADER_A, TRADER_B, undefined, null]);
    expect(t).toEqual({ wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, premiumsUsd: 0, pools: 12 });
  });

  it("flags in the feed exactly the events it leaves out of the counts", () => {
    const exclude = [KEEPER, TEST_WALLET, undefined, null];
    const marked = markTestEvents(events, exclude);
    expect(marked).toHaveLength(events.length);
    for (const [i, e] of marked.entries()) {
      const { test, ...rest } = e;
      expect(rest).toEqual(events[i]);
      expect(Boolean(test)).toBe(e.wallet === KEEPER || e.wallet === TEST_WALLET);
    }
    // What is not flagged is what is counted: the two must never drift apart.
    const counted = marked.filter((e) => !e.test);
    expect(computeTraction(counted, 12, [])).toEqual(computeTraction(events, 12, exclude));
    // The stored events are left as they were.
    expect(events.some((e) => "test" in e)).toBe(false);
    // A real trader's row carries no flag at all, not `test: false`.
    expect(marked.filter((e) => e.wallet === TRADER_A).every((e) => !("test" in e))).toBe(true);
  });
});

describe("a pool's published price path", () => {
  const proof = (over: Partial<NonNullable<KeeperMarket["touch"]>> = {}): NonNullable<KeeperMarket["touch"]> => ({
    price: 58.1184,
    source: "demo-sim",
    ts: NOW - 100,
    mark: 60.54,
    oracle: 60.55,
    min: 58.1184,
    max: 60.61,
    simulated: true,
    ...over,
  });

  it("is the recorded min and max when there is no touch", () => {
    expect(pathExtremes({ minPx: 59.89, maxPx: 60.61, touch: null })).toEqual({ minPx: 59.89, maxPx: 60.61 });
    expect(pathExtremes({ minPx: null, maxPx: null, touch: null })).toEqual({ minPx: null, maxPx: null });
  });

  it("changes nothing when the receipt is already inside the recorded path", () => {
    expect(pathExtremes({ minPx: 58.1184, maxPx: 60.61, touch: proof() })).toEqual({ minPx: 58.1184, maxPx: 60.61 });
  });

  it("includes a touch adopted from the chain, which this keeper never sampled itself", () => {
    // Seen live on 4 Dec 2026: receipt at $58.1184 on a $58.84 down barrier, own samples no lower than $59.89.
    const adopted = { minPx: 59.89, maxPx: 60.61, touch: proof({ max: 60.58 }) };
    expect(pathExtremes(adopted)).toEqual({ minPx: 58.1184, maxPx: 60.61 });
    const pub = toPublic(market(1, { ...adopted, strike: 58.84 }));
    expect(pub.minPx).toBe(58.1184);
    expect(pub.minPx as number).toBeLessThanOrEqual(pub.strike);
    expect(pub.touch).toEqual(adopted.touch);
  });

  it("does the same upward for an up barrier, and when nothing was sampled at all", () => {
    const up = proof({ price: 63.2, min: 60.1, max: 63.2 });
    expect(pathExtremes({ minPx: 60.4, maxPx: 61.9, touch: up })).toEqual({ minPx: 60.1, maxPx: 63.2 });
    expect(pathExtremes({ minPx: null, maxPx: null, touch: up })).toEqual({ minPx: 60.1, maxPx: 63.2 });
  });

  it("ignores a receipt field that is not a number (an old memo without min/max)", () => {
    const old = proof({ min: Number.NaN, max: Number.NaN });
    expect(pathExtremes({ minPx: 59.89, maxPx: 60.61, touch: old })).toEqual({ minPx: 58.1184, maxPx: 60.61 });
  });
});

describe("the HTTP status of a find-or-create answer", () => {
  const refusal = (code: keyof typeof COVER_MARKET_STATUS) => ({ ok: false as const, code, error: "x" });

  it("answers the question with a 200, so a browser does not log a refusal the page shows as an error", () => {
    expect(coverMarketStatus({ ok: true, created: false, market: market(1), spot: 60 })).toBe(200);
    expect(coverMarketStatus(refusal("not-found"))).toBe(200);
    expect(coverMarketStatus({ ...refusal("uninsurable"), error: "Price is already at the liquidation buffer.", spot: 57.1 })).toBe(200);
    // Block E: the kill switch (no sales) and a sale cap are answers the page shows in the keeper's words.
    expect(coverMarketStatus(refusal("paused"))).toBe(200);
    expect(coverMarketStatus(refusal("capped"))).toBe(200);
    expect(isCoverMarketAnswer({ ok: false, code: "paused", error: "x" })).toBe(true);
  });

  it("keeps an error status for a failure of the service", () => {
    expect(coverMarketStatus(refusal("busy"))).toBe(429);
    expect(coverMarketStatus(refusal("unconfigured"))).toBe(503);
    expect(coverMarketStatus(refusal("underfunded"))).toBe(503);
    expect(coverMarketStatus(refusal("error"))).toBe(502);
    // A sale without a good signed quote (R-API-3): a conflict, never a 200 answer.
    expect(coverMarketStatus(refusal("quote"))).toBe(409);
    // Every refusal the type knows has a status: a new code without one fails the typecheck.
    expect(Object.keys(COVER_MARKET_STATUS).sort()).toEqual(["busy", "capped", "error", "not-found", "paused", "quote", "unconfigured", "underfunded", "uninsurable"]);
  });

  it("knows an answer in what the keeper worker sends back, whatever status the worker gave it", () => {
    expect(isCoverMarketAnswer({ ok: true, market: {} })).toBe(true);
    expect(isCoverMarketAnswer({ ok: false, code: "uninsurable", error: "Price is already at the liquidation buffer." })).toBe(true);
    expect(isCoverMarketAnswer({ ok: false, code: "not-found", error: "No pool yet." })).toBe(true);
    // Failures keep the worker's own status.
    for (const code of ["busy", "unconfigured", "underfunded", "error", "quote"]) expect(isCoverMarketAnswer({ ok: false, code, error: "x" })).toBe(false);
    // A worker that cannot be reached, or sends something else entirely, is not an answer.
    expect(isCoverMarketAnswer({ ok: false, error: "keeper worker unreachable (fetch failed)" })).toBe(false);
    expect(isCoverMarketAnswer({ ok: false, code: "toString", error: "x" })).toBe(false);
    expect(isCoverMarketAnswer({ ok: "true" })).toBe(false);
    for (const junk of [null, undefined, "ok", 200, []]) expect(isCoverMarketAnswer(junk)).toBe(false);
  });

  it("is the rule both the keeper server and the web route use", async () => {
    const { readFileSync } = await import("node:fs");
    const server = readFileSync("keeper/server.ts", "utf8");
    const route = readFileSync("src/app/api/cover/market/route.ts", "utf8");
    expect(server).toContain("send(res, coverMarketStatus(r), r)");
    expect(route).toContain("jsonAnswer(r.json, isCoverMarketAnswer(r.json) ? 200 : r.status)");
    expect(route).toContain("jsonAnswer(res, coverMarketStatus(res))");
    for (const src of [server, route]) expect(src).not.toMatch(/\b422\b/);
  });
});
