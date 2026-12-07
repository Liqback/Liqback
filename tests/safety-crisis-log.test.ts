/**
 * FINAL_SWEEP J5 and B7 on /safety (src/lib/safety/crisis-log.ts): the crisis log and the line above a
 * ledger of pulled pools, in words, from the keeper's own records. A figure not on record says so.
 */
import { describe, expect, it } from "vitest";
import { buysWords, entryTrigger, latencyWords, pausedWords, poolsWords, pulledSummary, triggerWords, withdrawnWords } from "../src/lib/safety/crisis-log";
import type { CrisisLogEntry, CrisisLogPool } from "../src/lib/types";

/** 6:31:59 AM CST, Dec 6 2026. */
const T0631 = 1796560319;

const pool = (over: Partial<CrisisLogPool> = {}): CrisisLogPool => ({
  pda: `P${Math.random().toString(36).slice(2, 10)}`,
  name: "ABG:BTC:UP:9500000:24h:1",
  symbol: "BTC",
  demo: false,
  standing: true,
  reason: "crisis",
  state: "landed",
  requestedAt: T0631,
  landedAt: T0631 + 1,
  withdrawSig: "5".repeat(88),
  withdrawnUsdc: 2000,
  ...over,
});

const entry = (over: Partial<CrisisLogEntry> = {}): CrisisLogEntry => ({
  at: T0631,
  assets: [{ symbol: "BTC", triggers: [{ kind: "move", movePct: 5.42, windowMins: 60 }] }],
  pools: [pool(), pool(), pool({ landedAt: T0631 + 36 }), pool({ reason: "halt-zone", standing: false })],
  firstWithdrawSecs: 1,
  allWithdrawnSecs: 36,
  withdrawnUsdc: 8000,
  buysAfterPull: 0,
  endedAt: T0631 + 24 * 60,
  ongoing: false,
  ...over,
});

describe("a crisis-log entry in words", () => {
  it("Dec 6, 6:31 AM CST: the trigger, the pools, the latency, the seed, the pause and the buys", () => {
    const e = entry();
    expect(entryTrigger(e)).toBe("BTC moved 5.4% in 60 min");
    expect(poolsWords(e)).toBe("4 pools (3 by the crisis rule, 1 at its halt zone)");
    expect(latencyWords(e)).toBe("first withdraw 1 s after detection, all 4 in 36 s");
    expect(withdrawnWords(e)).toBe("$8,000.00 mUSDC");
    expect(pausedWords(e, T0631 + 3600)).toBe("paused 24 min, resumed 6:55 AM CST");
    expect(buysWords(e.buysAfterPull)).toBe("0 buys on live pools after their pull");
  });

  it("several triggers, and one from before the keeper kept a crisis record", () => {
    expect(
      entryTrigger({
        assets: [
          { symbol: "BTC", triggers: [{ kind: "move", movePct: 5.4, windowMins: 60 }] },
          { symbol: "ETH", triggers: [{ kind: "volatility", sigmaRatio: 2.06 }, { kind: "stale-feed", feedAgeSecs: 44.6 }] },
        ],
      }),
    ).toBe("BTC moved 5.4% in 60 min · ETH volatility 2.1× normal · ETH price stale 45 s");
    expect(entryTrigger({ assets: [{ symbol: "SOL", triggers: [] }] })).toBe("SOL: trigger not on record (the keeper kept no crisis record before Dec 6)");
    expect(triggerWords("SOL", { kind: "volatility", sigmaRatio: null })).toBe("SOL volatility over 2× normal");
  });

  it("crisis pulls only, one pool, nothing landed, amounts partly known, an ongoing pause", () => {
    expect(poolsWords(entry({ pools: [pool(), pool()] }))).toBe("2 pools");
    expect(poolsWords(entry({ pools: [pool()] }))).toBe("1 pool");
    expect(poolsWords(entry({ pools: [pool({ reason: "halt-zone" }), pool({ reason: "halt-zone" })] }))).toBe("2 pools (2 at their halt zone)");
    expect(latencyWords(entry({ firstWithdrawSecs: null, allWithdrawnSecs: null }))).toBe("no withdraw has landed yet");
    expect(latencyWords(entry({ pools: [pool(), pool({ landedAt: null, state: "pending" })], allWithdrawnSecs: 1 }))).toBe("first withdraw 1 s after detection");
    expect(latencyWords(entry({ pools: [pool(), pool({ landedAt: T0631 + 9 }), pool({ landedAt: null, state: "pending" })], allWithdrawnSecs: 9 }))).toBe(
      "first withdraw 1 s after detection, 2 of 3 in 9 s",
    );
    expect(withdrawnWords(entry({ withdrawnUsdc: null }))).toBe("not recorded yet");
    expect(withdrawnWords(entry({ pools: [pool(), pool({ withdrawnUsdc: null })], withdrawnUsdc: 2000 }))).toBe("$2,000.00 mUSDC (1 of 2 pools recorded)");
    expect(pausedWords(entry({ ongoing: true, endedAt: null }), T0631 + 600)).toBe("still paused (10 min so far)");
    expect(pausedWords(entry({ ongoing: false, endedAt: null }), T0631 + 600)).toBe("end not on record");
    expect(buysWords(1)).toBe("1 buy on live pools after their pull");
  });

  it("an event that pulled no pool (Dec 6, 4:42 PM CST, BTC): nothing was waited for, and zero reads as zero", () => {
    // As the keeper records it: no pools, so no latency and no amount on file.
    const e = entry({ pools: [], firstWithdrawSecs: null, allWithdrawnSecs: null, withdrawnUsdc: null, endedAt: T0631 + 3600 });
    expect(poolsWords(e)).toBe("0 pools");
    expect(latencyWords(e)).toBe("none: no pool was pulled");
    expect(withdrawnWords(e)).toBe("$0.00 mUSDC (no pool was pulled)");
    expect(pausedWords(e, T0631 + 7200)).toBe("paused 60 min, resumed 7:31 AM CST");
    // A pool pulled but not yet withdrawn still says so.
    expect(latencyWords(entry({ pools: [pool({ landedAt: null, state: "pending" })], firstWithdrawSecs: null, allWithdrawnSecs: null }))).toBe("no withdraw has landed yet");
    expect(withdrawnWords(entry({ pools: [pool({ withdrawnUsdc: null })], withdrawnUsdc: null }))).toBe("not recorded yet");
  });
});

describe("B7: the line above a ledger of pulled pools", () => {
  const p = (over: object = {}) => ({ pulled: true, owedUsd: 0, pullReason: "crisis" as const, pulledAt: T0631, ...over });

  it("every open pool pulled and nothing owed: why each was pulled, and the latest pull", () => {
    const pools = [...Array.from({ length: 8 }, () => p()), p({ pullReason: "halt-zone", pulledAt: T0631 + 33 }), p({ pullReason: "halt-zone" }), p({ pullReason: "halt-zone" }), p({ pullReason: "touch" })];
    expect(pulledSummary(pools)).toBe(
      "All 12 open pools are paused: the keeper withdrew its liquidity from each (8 by the crisis rule, 3 at the halt zone, 1 on a touch), the latest at 6:32 AM CST. No cover is outstanding, so $0 owed is correct.",
    );
  });

  it("one pool, and pull records the keeper did not report", () => {
    expect(pulledSummary([p()])).toBe("The one open pool is paused: the keeper withdrew its liquidity (1 by the crisis rule), the latest at 6:31 AM CST. No cover is outstanding, so $0 owed is correct.");
    expect(pulledSummary([p({ pullReason: null, pulledAt: null }), p({ pullReason: undefined, pulledAt: undefined })])).toBe(
      "All 2 open pools are paused: the keeper withdrew its liquidity from each. No cover is outstanding, so $0 owed is correct.",
    );
  });

  it("no line while a pool holds liquidity, something is owed, a figure is unknown, or nothing is open", () => {
    expect(pulledSummary([p(), p({ pulled: false })])).toBeNull();
    expect(pulledSummary([p(), p({ owedUsd: 12.5 })])).toBeNull();
    expect(pulledSummary([p(), p({ owedUsd: null })])).toBeNull();
    expect(pulledSummary([])).toBeNull();
  });
});
