/**
 * "Try a real trader": the route's answer (src/lib/server/real-trader-answer.ts). The list first; the
 * most recent traders only when the whole list answered and held nothing; the answer says which; and
 * how long an answer is kept. No Phoenix here.
 */
import { describe, expect, it } from "vitest";
import { ANSWER_CACHE_MS, cachedAnswer, findRealTrader, type FindDeps, type RealTraderAnswer } from "@/lib/server/real-trader-answer";
import type { RealTraderPick } from "@/lib/engine/real-trader";
import type { PerpPosition } from "@/lib/types";

const pos = (id: string, liqPrice: number | null, distanceToLiqPct: number | null): PerpPosition => ({
  id,
  source: "phoenix-live",
  authority: "a",
  symbol: "SOL",
  side: "short",
  sizeBase: 1,
  notionalUsd: 56,
  entryPrice: 56,
  markPrice: 56,
  oraclePrice: 56,
  leverage: 10,
  collateralUsd: 5.6,
  liqPrice,
  distanceToLiqPct,
  unrealizedPnlUsd: 0,
});

const RECENT: RealTraderPick = { authority: "recent-trader", positionId: "r1", tier: 1 };

function rig(book: Record<string, PerpPosition[] | null>, over: Partial<FindDeps> = {}) {
  const recentCalls: ReadonlySet<string>[] = [];
  const deps: FindDeps = {
    list: ["l0", "l1", "l2", "l3"],
    read: async (a) => (a in book ? book[a] : []),
    fallbackOn: true,
    recent: async (skip) => {
      recentCalls.push(skip);
      return RECENT;
    },
    // No waiting between batches in these tests.
    walk: { sleep: async () => {}, now: () => 0 },
    ...over,
  };
  return { deps, recentCalls };
}

describe("findRealTrader: the list first", () => {
  it("an account on the list holds a position: it is the answer, marked as from the list, and no one else is asked", async () => {
    const r = rig({ l2: [pos("p", 57.97, 2.5)] });
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: "l2", positionId: "p", tier: 1, source: "list" });
    expect(r.recentCalls).toHaveLength(0);
  });

  it("a far liquidation price on the list still beats looking elsewhere", async () => {
    const r = rig({ l3: [pos("far", 44.19, 21.8)] });
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: "l3", positionId: "far", tier: 2, source: "list" });
    expect(r.recentCalls).toHaveLength(0);
  });
});

describe("findRealTrader: the fallback", () => {
  it("every listed account answered and none holds a position: the most recent traders are asked, and the answer says so", async () => {
    const r = rig({ l1: [pos("none", null, null)] });
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: "recent-trader", positionId: "r1", tier: 1, source: "recent" });
    expect(r.recentCalls).toHaveLength(1);
    expect([...r.recentCalls[0]].sort(), "the list is handed over so it is not read twice").toEqual(["l0", "l1", "l2", "l3"]);
  });

  it("the fallback finds no one: 'none open', as before", async () => {
    const r = rig({}, { recent: async () => null });
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: null, reason: "none-open" });
  });

  it("the fallback fails outright: still 'none open', never an error", async () => {
    const r = rig(
      {},
      {
        recent: async () => {
          throw new Error("mainnet RPC down");
        },
      },
    );
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: null, reason: "none-open" });
  });

  it("a listed account could not be read: Phoenix is the reason, and Phoenix is not asked for more", async () => {
    const r = rig({ l1: null });
    expect(await findRealTrader(r.deps)).toEqual({ ok: false, reason: "phoenix-down", error: "Phoenix is not answering right now." });
    expect(r.recentCalls).toHaveLength(0);
  });

  it("switched off: the list alone answers, and the fallback is never called", async () => {
    const r = rig({}, { fallbackOn: false });
    expect(await findRealTrader(r.deps)).toEqual({ ok: true, authority: null, reason: "none-open" });
    expect(r.recentCalls).toHaveLength(0);
    const withPick = rig({ l0: [pos("p", 57.97, 2.5)] }, { fallbackOn: false });
    expect(await findRealTrader(withPick.deps)).toMatchObject({ authority: "l0", source: "list" });
  });
});

describe("cachedAnswer", () => {
  const PICK: RealTraderAnswer = { ok: true, authority: "l0", positionId: "p", tier: 1, source: "list" };
  const NONE: RealTraderAnswer = { ok: true, authority: null, reason: "none-open" };
  const DOWN: RealTraderAnswer = { ok: false, reason: "phoenix-down", error: "Phoenix is not answering right now." };

  function clocked(answers: RealTraderAnswer[]) {
    let t = 1_000_000;
    let finds = 0;
    const get = cachedAnswer(
      async () => {
        finds += 1;
        return answers[Math.min(finds, answers.length) - 1];
      },
      { now: () => t },
    );
    return { get, finds: () => finds, tick: (ms: number) => (t += ms) };
  }

  it("keeps a pick for 30 seconds", async () => {
    expect(ANSWER_CACHE_MS).toBe(30_000);
    const c = clocked([PICK, NONE]);
    expect(await c.get()).toEqual(PICK);
    c.tick(29_999);
    expect(await c.get()).toEqual(PICK);
    expect(c.finds()).toBe(1);
    c.tick(1);
    expect(await c.get()).toEqual(NONE);
    expect(c.finds()).toBe(2);
  });

  it("keeps 'none open' too: a press repeated at once does not walk the list again", async () => {
    const c = clocked([NONE, PICK]);
    expect(await c.get()).toEqual(NONE);
    c.tick(5_000);
    expect(await c.get()).toEqual(NONE);
    c.tick(5_000);
    expect(await c.get()).toEqual(NONE);
    expect(c.finds()).toBe(1);
    c.tick(20_000);
    expect(await c.get()).toEqual(PICK);
  });

  it("does not keep 'Phoenix is not answering': the next press asks again", async () => {
    const c = clocked([DOWN, PICK]);
    expect(await c.get()).toEqual(DOWN);
    expect(await c.get()).toEqual(PICK);
    expect(c.finds()).toBe(2);
  });

  it("presses that arrive during one walk share it", async () => {
    let finds = 0;
    let release: (a: RealTraderAnswer) => void = () => {};
    const get = cachedAnswer(() => {
      finds += 1;
      return new Promise<RealTraderAnswer>((r) => {
        release = r;
      });
    });
    const both = Promise.all([get(), get(), get()]);
    release(PICK);
    expect(await both).toEqual([PICK, PICK, PICK]);
    expect(finds).toBe(1);
  });
});
