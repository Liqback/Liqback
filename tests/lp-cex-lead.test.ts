/**
 * LP lever 2 (src/config/lp-levers.ts CEX_LEAD): the CEX-lead pull rule, from fixtures. No network: the Binance
 * read is given a fake fetch. The lead price may only pull or halt, never loosen.
 */
import { afterEach, describe, expect, it } from "vitest";
import { LP_LEVERS } from "../src/config/lp-levers";
import { cexLeadCheck, cexLeadRefusal, distPct, towardPct, type LeadPoint } from "../src/lib/risk/cex-lead";
import { BINANCE_SYMBOL, leadCheckFor, leadRing, noteLead, parseTicker, pollLead, readLead, resetLead } from "../keeper/cex-lead";

const T0 = 1_800_000_000_000;
const at = (secs: number, px: number): LeadPoint => ({ t: T0 + secs * 1000, px });
const NOW = T0 + 60_000;
// A long-cover (DN) pool 2% under 100, halt zone 1%.
const POOL = { dir: "DN" as const, strike: 98, zonePct: 1 };
const flat = [at(0, 100), at(30, 100), at(60, 100)];

describe("LP lever 2: the rule (pure)", () => {
  it("is off by default", () => {
    expect(LP_LEVERS.CEX_LEAD.ENABLED).toBe(false);
  });

  it("no lead, no pull", () => {
    expect(cexLeadCheck({ ...POOL, lead: flat, feed: flat, nowMs: NOW }).pull).toBe(false);
  });

  it("pulls when Binance is inside the halt zone before Phoenix is", () => {
    const lead = [at(0, 100), at(60, 98.9)]; // 0.92% from the strike
    const feed = [at(0, 100), at(60, 99.6)]; // Phoenix still 1.6% away
    const c = cexLeadCheck({ ...POOL, lead, feed, nowMs: NOW });
    expect(c).toMatchObject({ pull: true, why: "zone" });
    expect(c.leadDistPct).toBeCloseTo(distPct("DN", 98, 98.9), 10);
  });

  it("pulls when Binance runs toward the trigger LEAD_MOVE_PCT more than Phoenix", () => {
    const lead = [at(0, 100), at(60, 99.6)]; // −0.40%
    const feed = [at(0, 100), at(60, 99.95)]; // −0.05%
    expect(cexLeadCheck({ ...POOL, lead, feed, nowMs: NOW })).toMatchObject({ pull: true, why: "lead" });
    // Phoenix keeping up: no lead.
    expect(cexLeadCheck({ ...POOL, lead, feed: [at(0, 100), at(60, 99.7)], nowMs: NOW }).pull).toBe(false);
  });

  it("a move away from the trigger never pulls (UP pool on a drop, DN pool on a rise)", () => {
    const drop = [at(0, 100), at(60, 99.2)];
    expect(cexLeadCheck({ dir: "UP", strike: 102, zonePct: 1, lead: drop, feed: flat, nowMs: NOW }).pull).toBe(false);
    const rise = [at(0, 100), at(60, 100.8)];
    expect(cexLeadCheck({ ...POOL, lead: rise, feed: flat, nowMs: NOW }).pull).toBe(false);
    expect(cexLeadCheck({ dir: "UP", strike: 102, zonePct: 1, lead: rise, feed: flat, nowMs: NOW })).toMatchObject({ pull: true, why: "lead" });
  });

  it("a stale, missing or implausible Binance price decides nothing", () => {
    const lead = [at(0, 100), at(60, 98.9)];
    // Stale: the last reading is older than MAX_AGE_MS.
    expect(cexLeadCheck({ ...POOL, lead, feed: flat, nowMs: NOW + LP_LEVERS.CEX_LEAD.MAX_AGE_MS + 1 }).pull).toBe(false);
    expect(cexLeadCheck({ ...POOL, lead: [], feed: flat, nowMs: NOW }).pull).toBe(false);
    // No Phoenix price to compare with.
    expect(cexLeadCheck({ ...POOL, lead, feed: [], nowMs: NOW }).pull).toBe(false);
    // 3% from Phoenix: a bad read or another market.
    expect(cexLeadCheck({ ...POOL, lead: [at(0, 100), at(60, 96.9)], feed: flat, nowMs: NOW }).pull).toBe(false);
    // Garbage in the ring.
    expect(cexLeadCheck({ ...POOL, lead: [at(60, Number.NaN)], feed: flat, nowMs: NOW }).pull).toBe(false);
  });

  it("the result is only ever 'pull' or 'nothing': there is no output that loosens a rule", () => {
    const keys = Object.keys(cexLeadCheck({ ...POOL, lead: flat, feed: flat, nowMs: NOW })).sort();
    expect(keys).toEqual(["feedMovePct", "leadDistPct", "leadMovePct", "pull", "why"]);
  });

  it("toward moves and distances", () => {
    expect(towardPct("DN", 100, 99)).toBeCloseTo(1, 10);
    expect(towardPct("DN", 100, 101)).toBe(0);
    expect(towardPct("UP", 100, 101)).toBeCloseTo(1, 10);
    expect(distPct("UP", 102, 101)).toBeCloseTo((1 / 102) * 100, 10);
  });

  it("the refusal words name the reason, with no banned word", () => {
    const z = cexLeadRefusal({ pull: true, why: "zone", leadDistPct: 0.5, leadMovePct: null, feedMovePct: null }, "SOL")!;
    const l = cexLeadRefusal({ pull: true, why: "lead", leadDistPct: 1.5, leadMovePct: 0.4, feedMovePct: 0 }, "SOL")!;
    expect(z).toMatch(/halt zone/);
    expect(l).toMatch(/moving fast/);
    expect(cexLeadRefusal({ pull: false, why: null, leadDistPct: 3, leadMovePct: 0, feedMovePct: 0 }, "SOL")).toBeNull();
    for (const s of [z, l]) for (const re of [/\btoken/i, /airdrop/i, /\breward/i, /insurance/i, /guaranteed/i, /\binstant/i, /risk-free/i, /money is safe/i]) expect(s).not.toMatch(re);
  });
});

describe("LP lever 2: the keeper's Binance read (fixtures, no network)", () => {
  afterEach(() => resetLead());

  it("parses Binance's ticker answer and ignores anything else", () => {
    expect(parseTicker([{ symbol: "SOLUSDT", price: "142.31" }, { symbol: "BTCUSDT", price: "90000.5" }, { symbol: "XRPUSDT", price: "2" }])).toEqual({ SOL: 142.31, BTC: 90000.5 });
    expect(parseTicker({ code: -1121, msg: "Invalid symbol." })).toEqual({});
    expect(parseTicker([{ symbol: "ETHUSDT", price: "-1" }, { symbol: "ETHUSDT", price: "abc" }])).toEqual({});
  });

  it("a read stores one reading per asset; a failed read stores nothing and does not throw", async () => {
    const urls: string[] = [];
    const ok = async (url: string) => {
      urls.push(url);
      return { ok: true, json: async () => [{ symbol: "SOLUSDT", price: "100" }, { symbol: "ETHUSDT", price: "3000" }] };
    };
    await readLead(ok, () => T0);
    expect(leadRing("SOL")).toEqual([{ t: T0, px: 100 }]);
    expect(leadRing("ETH")).toEqual([{ t: T0, px: 3000 }]);
    expect(leadRing("BTC")).toEqual([]);
    expect(urls[0]).toContain("data-api.binance.vision/api/v3/ticker/price");
    for (const s of Object.values(BINANCE_SYMBOL)) expect(decodeURIComponent(urls[0])).toContain(s);
    await readLead(async () => {
      throw new Error("offline");
    });
    await readLead(async () => ({ ok: false, json: async () => ({}) }));
    expect(leadRing("SOL")).toHaveLength(1);
  });

  it("the ring keeps time order and drops repeats", () => {
    noteLead("SOL", { t: T0, px: 100 });
    noteLead("SOL", { t: T0, px: 101 });
    noteLead("SOL", { t: T0 - 1, px: 102 });
    noteLead("SOL", { t: T0 + 1, px: Number.NaN });
    expect(leadRing("SOL")).toEqual([{ t: T0, px: 100 }]);
  });

  it("with the lever off nothing is fetched and no pool is ever pulled", async () => {
    let calls = 0;
    await pollLead(T0, async () => {
      calls++;
      return { ok: true, json: async () => [] };
    });
    expect(calls).toBe(0);
    noteLead("SOL", { t: NOW - 1000, px: 98.5 });
    const c = leadCheckFor({ symbol: "SOL", dir: "DN", strike: 98 }, 1, [{ t: NOW - 1000, mark: 100, oracle: 100 }], NOW);
    expect(c.pull).toBe(false);
  });
});
