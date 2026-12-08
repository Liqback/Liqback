/**
 * "Try a real trader": the walk down the list. Which accounts one press reads, in what order, when
 * it stops, and how long it can take at worst. No Phoenix here: the reads and the clock are handed in.
 */
import { describe, expect, it } from "vitest";
import { REAL_TRADERS } from "@/config/real-traders";
import { noPickReason } from "@/lib/engine/real-trader";
import {
  WALK_BATCH,
  WALK_BATCH_EVERY_MS,
  WALK_BUDGET_MS,
  WALK_MAX_ACCOUNTS,
  WALK_READ_CAP_MS,
  WALK_SETTLE_MS,
  walkList,
} from "@/lib/server/real-trader-walk";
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

const FLAT: PerpPosition[] = [];
const NEAR = (id: string) => [pos(id, 57.97, 2.5)];
const FAR = (id: string) => [pos(id, 44.19, 21.8)];

/** A clock that only moves when the walk sleeps or a read takes time. */
function rig(book: Record<string, PerpPosition[] | null>, readMs = 0) {
  let t = 0;
  const asked: { authority: string; at: number }[] = [];
  return {
    asked,
    elapsed: () => t,
    deps: {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
      read: async (authority: string) => {
        asked.push({ authority, at: t });
        t += readMs;
        return authority in book ? book[authority] : FLAT;
      },
    },
  };
}

const names = (n: number) => Array.from({ length: n }, (_, i) => `acct${String(i).padStart(2, "0")}`);

describe("walkList: the order and the pace", () => {
  it("reads the list in order, two at a time, a batch every 700 ms", async () => {
    const list = names(6);
    const r = rig({});
    const out = await walkList(list, r.deps);
    expect(r.asked.map((a) => a.authority)).toEqual(list);
    expect(r.asked.map((a) => a.at)).toEqual([0, 0, 700, 700, 1400, 1400]);
    expect(out.asked).toBe(6);
    expect(out.pick).toBeNull();
    expect(noPickReason(out.reads)).toBe("none-open");
  });

  it("stays under three Phoenix reads a second", () => {
    expect((WALK_BATCH * 1000) / WALK_BATCH_EVERY_MS).toBeLessThan(3);
  });

  it("stops at the first batch holding a position insurable at its liquidation line", async () => {
    const list = names(10);
    const r = rig({ acct03: NEAR("n3"), acct07: NEAR("n7") });
    const out = await walkList(list, r.deps);
    expect(out.pick).toEqual({ authority: "acct03", positionId: "n3", tier: 1 });
    expect(r.asked.map((a) => a.authority)).toEqual(["acct00", "acct01", "acct02", "acct03"]);
  });

  it("inside one batch the list's order still decides", async () => {
    const r = rig({ acct00: NEAR("first"), acct01: NEAR("second") });
    expect((await walkList(names(2), r.deps)).pick?.positionId).toBe("first");
  });

  it("a far liquidation price does not end the walk early: a nearer one further down wins", async () => {
    const list = names(8);
    const r = rig({ acct00: FAR("far"), acct05: NEAR("near") });
    const out = await walkList(list, r.deps);
    expect(out.pick).toEqual({ authority: "acct05", positionId: "near", tier: 1 });
  });

  it("with only a far one in hand, it answers once five seconds have passed", async () => {
    const list = names(40);
    const r = rig({ acct00: FAR("far") });
    const out = await walkList(list, r.deps);
    expect(out.pick).toEqual({ authority: "acct00", positionId: "far", tier: 2 });
    // Batches start at 0, 700, ... ms: the first one at or past 5,000 ms is the eighth after the first (5,600).
    const lastStart = Math.ceil(WALK_SETTLE_MS / WALK_BATCH_EVERY_MS) * WALK_BATCH_EVERY_MS;
    expect(r.asked.at(-1)!.at).toBe(lastStart);
    expect(out.asked).toBe((lastStart / WALK_BATCH_EVERY_MS + 1) * WALK_BATCH);
    expect(out.asked).toBeLessThan(list.length);
  });

  it("flat accounts at the top do not hide a held one in the backstop: 24 flat, then it is read at 8.4 s", async () => {
    const list = names(45);
    const r = rig({ acct24: FAR("held"), acct30: FAR("also-held") });
    const out = await walkList(list, r.deps);
    expect(out.pick).toEqual({ authority: "acct24", positionId: "held", tier: 2 });
    expect(r.asked.at(-1)!.at).toBe(8_400);
    expect(out.asked).toBe(26);
  });

  it("a far one found late ends the walk in that batch", async () => {
    const list = names(30);
    const r = rig({ acct21: FAR("late") });
    const out = await walkList(list, r.deps);
    expect(out.pick?.positionId).toBe("late");
    expect(r.asked.at(-1)!.authority).toBe("acct21");
  });
});

describe("walkList: the bound", () => {
  it("a full list is read in full inside the budget: the last batch starts at 15.4 s", async () => {
    const list = names(WALK_MAX_ACCOUNTS);
    const r = rig({});
    const out = await walkList(list, r.deps);
    expect(out.asked).toBe(WALK_MAX_ACCOUNTS);
    expect(r.asked.at(-1)!.at).toBe(15_400);
    expect(r.asked.at(-1)!.at).toBeLessThanOrEqual(WALK_BUDGET_MS);
    expect(noPickReason(out.reads)).toBe("none-open");
  });

  it("the worst case is the budget plus one read's cap: 20 seconds", () => {
    expect(WALK_BUDGET_MS + WALK_READ_CAP_MS).toBe(20_000);
  });

  it("no batch starts after the budget, and an account left unread is not called empty", async () => {
    const list = names(20);
    // Phoenix slow: every read takes 3 s, so a batch of two moves this clock 6 s.
    const r = rig({}, 3_000);
    const out = await walkList(list, r.deps);
    expect(r.asked.every((a) => a.at <= WALK_BUDGET_MS)).toBe(true);
    expect(out.asked).toBeLessThan(list.length);
    expect(out.reads).toHaveLength(list.length);
    expect(out.reads.slice(out.asked).every((x) => x.positions === null)).toBe(true);
    expect(out.pick).toBeNull();
    expect(noPickReason(out.reads), "unread accounts may hold a position").toBe("phoenix-down");
  });

  it("a read that hangs is given up on at its cap and counts as unread", async () => {
    const started = performance.now();
    const out = await walkList(["hangs", "answers"], {
      read: (a) => (a === "hangs" ? new Promise<PerpPosition[] | null>(() => {}) : Promise.resolve(FLAT)),
      readCapMs: 40,
    });
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(out.reads).toEqual([
      { authority: "hangs", positions: null },
      { authority: "answers", positions: [] },
    ]);
    expect(noPickReason(out.reads)).toBe("phoenix-down");
  });

  it("a read that throws counts as unread, and the walk goes on", async () => {
    const out = await walkList(["throws", "x", "near"], {
      read: async (a) => {
        if (a === "throws") throw new Error("boom");
        return a === "near" ? NEAR("n") : FLAT;
      },
      batchEveryMs: 0,
    });
    expect(out.reads[0].positions).toBeNull();
    expect(out.pick?.authority).toBe("near");
  });

  it("the list on file fits: one press can read every account on it", () => {
    expect(REAL_TRADERS.length).toBeLessThanOrEqual(WALK_MAX_ACCOUNTS);
    const lastBatchStart = (Math.ceil(REAL_TRADERS.length / WALK_BATCH) - 1) * WALK_BATCH_EVERY_MS;
    expect(lastBatchStart).toBeLessThanOrEqual(WALK_BUDGET_MS);
  });
});
