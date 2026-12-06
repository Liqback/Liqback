/**
 * MASTER_DEV_HANDOFF §2 B2 / FINAL_SWEEP_e2ac717 B2 fix 2: a sandbox request joins an open, untouched
 * `:D` pool (same asset, side and window; ≥70% of its window left; strike within ±0.5% of the line a new
 * pool would get) before it opens one, and never a pool somebody else holds cover in (the wick guard
 * would refuse their wick). Pure: no RPC.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  chooseStrike,
  DURATION_SECS,
  SANDBOX_REUSE_MIN_LEFT,
  SANDBOX_REUSE_STRIKE_TOL,
  sandboxReusable,
  type PoolCandidate,
  type SandboxReuseRequest,
} from "../src/lib/engine/strikes";
import { forgetSandboxSales, netYesByWallet, noteSandboxSale, sandboxPoolTaken } from "../keeper/reuse";
import { liqPriceIsolated, DEMO_PRESET } from "../src/lib/engine/liq";

const NOW = Date.UTC(2026, 11, 6, 15, 0) / 1000;
const SPOT = 60;
const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const W5 = DURATION_SECS["5m"];

const pool = (over: Partial<PoolCandidate> = {}): PoolCandidate => ({
  pda: over.pda ?? `P${Math.random().toString(36).slice(2)}`,
  symbol: "SOL",
  dir: "DN",
  strike: 58.0,
  endTs: NOW + W5, // a whole 5m window left
  demo: true,
  touched: false,
  resolved: false,
  ...over,
});

const ask = (over: Partial<SandboxReuseRequest> = {}): SandboxReuseRequest => ({
  symbol: "SOL",
  side: "long",
  duration: "5m",
  spot: SPOT,
  now: NOW,
  strike: 58.0,
  liqPrice: null,
  ...over,
});

describe("sandbox reuse: which open pools a demo request may join", () => {
  it("is the handoff's rule: ≥70% of the window left, strike within ±0.5%", () => {
    expect(SANDBOX_REUSE_MIN_LEFT).toBe(0.7);
    expect(SANDBOX_REUSE_STRIKE_TOL).toBe(0.005);
  });

  it("joins an open, untouched sandbox pool on the same asset, side and window near the line", () => {
    const p = pool();
    expect(sandboxReusable([p], ask())).toEqual([p]);
    // ±0.5% of 58.00 is 0.29: 57.72 and 58.28 still join, 57.70 and 58.30 do not.
    expect(sandboxReusable([pool({ strike: 57.72 })], ask())).toHaveLength(1);
    expect(sandboxReusable([pool({ strike: 58.28 })], ask())).toHaveLength(1);
    expect(sandboxReusable([pool({ strike: 57.7 })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool({ strike: 58.3 })], ask())).toHaveLength(0);
  });

  it("needs at least 70% of the window left", () => {
    expect(sandboxReusable([pool({ endTs: NOW + Math.ceil(0.7 * W5) })], ask())).toHaveLength(1);
    expect(sandboxReusable([pool({ endTs: NOW + Math.floor(0.69 * W5) })], ask())).toHaveLength(0);
    // The live join rule takes a pool from 50% left; reuse does not.
    expect(sandboxReusable([pool({ endTs: NOW + 0.6 * W5 })], ask())).toHaveLength(0);
  });

  it("never a live pool, a touched or resolved one, another asset, side or window", () => {
    expect(sandboxReusable([pool({ demo: false })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool({ touched: true })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool({ resolved: true })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool({ symbol: "BTC" })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool({ dir: "UP", strike: 62 })], ask({ strike: 58 }))).toHaveLength(0);
    // A 1h pool is not a 5m one, and a 5m pool does not serve a 15m request.
    expect(sandboxReusable([pool({ endTs: NOW + 3600 })], ask())).toHaveLength(0);
    expect(sandboxReusable([pool()], ask({ duration: "15m" }))).toHaveLength(0);
  });

  it("keeps the barrier ahead of the price and before the simulated position's liquidation line", () => {
    // Long: the barrier must be under spot.
    expect(sandboxReusable([pool({ strike: 60.2 })], ask({ strike: 60.0, spot: 59.9 }))).toHaveLength(0);
    // Liquidation at 57.95, new pool at 58.10: 57.90 is within 0.5% but past the liquidation line.
    const liq = { liqPrice: 57.95, strike: 58.1 };
    expect(sandboxReusable([pool({ strike: 57.96 })], ask(liq))).toHaveLength(1);
    expect(sandboxReusable([pool({ strike: 57.9 })], ask(liq))).toHaveLength(0);
    expect(sandboxReusable([pool({ strike: 57.95 })], ask(liq))).toHaveLength(0); // on the line is not before it
    // Short: mirror image.
    const short = { side: "short" as const, strike: 62.0, liqPrice: 62.2 };
    expect(sandboxReusable([pool({ dir: "UP", strike: 62.19 })], ask(short))).toHaveLength(1);
    expect(sandboxReusable([pool({ dir: "UP", strike: 62.25 })], ask(short))).toHaveLength(0);
  });

  it("nearest strike first, then the most time left", () => {
    const far = pool({ pda: "far", strike: 58.2 });
    const nearShort = pool({ pda: "nearShort", strike: 58.05, endTs: NOW + 0.8 * W5 });
    const nearLong = pool({ pda: "nearLong", strike: 57.95, endTs: NOW + W5 });
    expect(sandboxReusable([far, nearShort, nearLong], ask()).map((p) => p.pda)).toEqual(["nearLong", "nearShort", "far"]);
  });

  it("finds a pool the drifting demo line misses under the join rule (the SOL it saves)", () => {
    // The simulated 25x long's liquidation line follows the price. A pool opened at SOL 60.00 (strike
    // 58.20) no longer meets the join rule once SOL is at 59.72 (its strike is past the 1.5% gap from
    // the new liquidation line, 57.33), so the request would open a pool at 57.93. It is 0.47% away: reuse.
    const liqThen = liqPriceIsolated("long", 60, DEMO_PRESET.leverage);
    const first = chooseStrike({ symbol: "SOL", side: "long", liqPrice: liqThen, spot: 60, duration: "5m", demo: true, now: NOW, pools: [] });
    expect(first).toMatchObject({ kind: "bucket", strike: 58.2 });
    const opened = pool({ pda: "opened", strike: 58.2, endTs: NOW + W5 + 25 });
    const later = NOW + 60;
    const liqNow = liqPriceIsolated("long", 59.72, DEMO_PRESET.leverage);
    const second = chooseStrike({ symbol: "SOL", side: "long", liqPrice: liqNow, spot: 59.72, duration: "5m", demo: true, now: later, pools: [opened] });
    expect(second.kind).toBe("bucket");
    const strike = (second as { strike: number }).strike;
    expect(Math.abs(strike - 58.2) / strike).toBeLessThan(SANDBOX_REUSE_STRIKE_TOL);
    const reuse = sandboxReusable([opened], { symbol: "SOL", side: "long", duration: "5m", spot: 59.72, now: later, strike, liqPrice: liqNow });
    expect(reuse.map((p) => p.pda)).toEqual(["opened"]);
  });
});

describe("sandbox reuse: never a pool somebody else holds cover in", () => {
  afterEach(() => forgetSandboxSales());
  const ev = (wallet: string, kind: "buy" | "sell" | "lp-deposit", yes: number, market = "P1") => ({ market, wallet, kind, yes });

  it("nets each wallet's buys and sells on the pool", () => {
    const net = netYesByWallet([ev("A", "buy", 250), ev("A", "sell", 250), ev("B", "buy", 10), ev("B", "buy", 5, "P2"), ev("C", "lp-deposit", 0)], "P1");
    expect(net.get("A")).toBe(0);
    expect(net.get("B")).toBe(10);
    expect(net.has("C")).toBe(false);
  });

  it("a pool with an outside buyer's cover is taken; one bought and sold back, or only the keeper's, is not", () => {
    expect(sandboxPoolTaken([ev("A", "buy", 250)], "P1", KEEPER)).toBe(true);
    expect(sandboxPoolTaken([ev("A", "buy", 250.087212), ev("A", "sell", 250.087212)], "P1", KEEPER)).toBe(false);
    expect(sandboxPoolTaken([ev(KEEPER, "buy", 25)], "P1", KEEPER)).toBe(false);
    expect(sandboxPoolTaken([ev("A", "lp-deposit", 0)], "P1", KEEPER)).toBe(false);
    expect(sandboxPoolTaken([], "P1", KEEPER)).toBe(false);
  });

  it("a sale admitted on the pool takes it before the buy is indexed", () => {
    expect(sandboxPoolTaken([], "P1", KEEPER)).toBe(false);
    noteSandboxSale("P1");
    expect(sandboxPoolTaken([], "P1", KEEPER)).toBe(true);
    expect(sandboxPoolTaken([], "P2", KEEPER)).toBe(false);
  });
});
