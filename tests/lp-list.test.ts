import { describe, expect, it } from "vitest";
import { CLAIMED_SHOWN, MAX_CARDS, MAX_MINE, listSettled, poolsToRead, returnedUsd, settledPools, unlistedPools, withUnlisted } from "@/lib/engine/lp-list";

const NOW = 1_796_400_000;
const open = (pda: string, inSecs: number) => ({ pda, endTs: NOW + inSecs });
const settled = (pda: string, agoSecs: number) => ({ pda, endTs: NOW - agoSecs, resolved: { side: "yes" } });
const pdas = (list: { pda: string }[]) => list.map((m) => m.pda);

describe("poolsToRead: which pools the Underwrite screen reads", () => {
  it("open pools first, soonest to close first, then the newest settled ones, eight in all", () => {
    const all = [settled("s2", 600), open("o2", 200), settled("s1", 60), open("o1", 30)];
    expect(pdas(poolsToRead(all, NOW, new Set()))).toEqual(["o1", "o2", "s1", "s2"]);
    const many = Array.from({ length: 20 }, (_, i) => settled(`s${i}`, 60 * (i + 1)));
    expect(poolsToRead(many, NOW, new Set())).toHaveLength(MAX_CARDS);
  });

  it("a pool past its end is settled even before the keeper has resolved it", () => {
    const all = [{ pda: "late", endTs: NOW - 5 }, open("o1", 30)];
    expect(pdas(poolsToRead(all, NOW, new Set()))).toEqual(["o1", "late"]);
  });

  it("the wallet's own settled pool is still read once eight newer pools exist", () => {
    // The case that lost money from view: a deposit left in a pool, then a busy hour.
    const newer = Array.from({ length: 12 }, (_, i) => settled(`n${i}`, 60 * (i + 1)));
    const all = [...newer, settled("mine", 3600)];
    // The old rule, the eight newest and nothing else, does not include it.
    expect(pdas(poolsToRead(all, NOW, new Set()))).not.toContain("mine");
    const read = pdas(poolsToRead(all, NOW, new Set(["mine"])));
    expect(read).toContain("mine");
    expect(read).toHaveLength(MAX_CARDS + 1);
  });

  it("a pool is never read twice, and open pools are not pushed out by the wallet's old ones", () => {
    const all = [open("o1", 30), settled("mine-new", 60), ...Array.from({ length: 10 }, (_, i) => settled(`n${i}`, 120 * (i + 1))), settled("mine-old", 9000)];
    const read = pdas(poolsToRead(all, NOW, new Set(["mine-new", "mine-old", "o1"])));
    expect(new Set(read).size).toBe(read.length);
    expect(read[0]).toBe("o1");
    expect(read.slice(-1)).toEqual(["mine-old"]);
  });

  it("the wallet's own pools are capped, newest kept", () => {
    const own = Array.from({ length: 40 }, (_, i) => settled(`m${i}`, 600 * (i + 1)));
    const read = pdas(poolsToRead(own, NOW, new Set(pdas(own))));
    expect(read).toHaveLength(MAX_CARDS + MAX_MINE);
    expect(read).toContain("m0");
    expect(read).not.toContain("m39");
  });
});

describe("settledPools: where the one-time scan looks", () => {
  it("settled only, newest first, up to the limit", () => {
    const all = [settled("b", 300), open("o", 60), settled("a", 100), settled("c", 900)];
    expect(pdas(settledPools(all, NOW))).toEqual(["a", "b", "c"]);
    expect(pdas(settledPools(all, NOW, 2))).toEqual(["a", "b"]);
  });
});

describe("unlistedPools / withUnlisted: the wallet's pools the keeper's list no longer carries", () => {
  it("only pools missing from the list are asked for, each once, in a stable order, capped", () => {
    const listed = new Set(["a", "b"]);
    expect(unlistedPools(["z", "a", "m", "z"], listed)).toEqual(["m", "z"]);
    expect(unlistedPools(["a", "b"], listed)).toEqual([]);
    expect(unlistedPools(new Set(["m", "z"]), listed)).toEqual(unlistedPools(new Set(["z", "m"]), listed));
    const many = Array.from({ length: 60 }, (_, i) => `p${String(i).padStart(2, "0")}`);
    expect(unlistedPools(many, listed)).toHaveLength(MAX_MINE);
  });

  it("found pools join the list, none twice; unknown ones (not an Airbag pool) are dropped", () => {
    const listed = [settled("a", 60), open("o", 30)];
    const merged = withUnlisted(listed, [settled("old", 90_000), null, undefined, settled("a", 60), settled("old", 90_000)]);
    expect(pdas(merged)).toEqual(["a", "o", "old"]);
    // Nothing found: the same list, so nothing downstream is recomputed.
    expect(withUnlisted(listed, [null])).toBe(listed);
  });

  it("a pool eighty-odd pools back is read once its details have been found", () => {
    // The keeper lists its newest 80. The first fix looked for the wallet's pools in that list only.
    const listed = Array.from({ length: 80 }, (_, i) => settled(`n${i}`, 60 * (i + 1)));
    const mine = new Set(["deep"]);
    expect(pdas(poolsToRead(listed, NOW, mine))).not.toContain("deep");
    const ask = unlistedPools(mine, new Set(pdas(listed)));
    expect(ask).toEqual(["deep"]);
    const known = withUnlisted(listed, [settled("deep", 200_000)]);
    expect(pdas(poolsToRead(known, NOW, mine)).slice(-1)).toEqual(["deep"]);
  });
});

describe("listSettled: the wallet's settled pools as listed", () => {
  const rows = [
    { id: "c1", claimed: true },
    { id: "todo1", claimed: false },
    { id: "c2", claimed: true },
    { id: "c3", claimed: true },
    { id: "c4", claimed: true },
    { id: "todo2", claimed: false },
    { id: "c5", claimed: true },
  ];

  it("everything still to collect comes first and is never hidden", () => {
    const { shown, hidden } = listSettled(rows, false);
    expect(shown.slice(0, 2).map((r) => r.id)).toEqual(["todo1", "todo2"]);
    expect(shown.filter((r) => r.claimed)).toHaveLength(CLAIMED_SHOWN);
    expect(shown.map((r) => r.id)).toEqual(["todo1", "todo2", "c1", "c2", "c3"]);
    expect(hidden).toBe(2);
  });

  it("asked for all, all are shown", () => {
    const { shown, hidden } = listSettled(rows, true);
    expect(shown).toHaveLength(rows.length);
    expect(hidden).toBe(0);
  });

  it("three claimed pools or fewer: nothing to expand", () => {
    expect(listSettled(rows.slice(0, 4), false).hidden).toBe(0);
    expect(listSettled([], false)).toEqual({ shown: [], hidden: 0 });
  });
});

describe("returnedUsd: what the receipt says came back", () => {
  it("the wallet's gain, to the cent", () => {
    expect(returnedUsd(1431.39, 1481.39)).toBe(50);
    expect(returnedUsd(930.970001, 980.969999)).toBe(50);
    expect(returnedUsd(10, 10.37)).toBe(0.37);
  });

  it("says nothing when nothing came back, the wallet went down, or a balance was not read", () => {
    expect(returnedUsd(100, 100)).toBeNull();
    expect(returnedUsd(100, 100.004)).toBeNull();
    expect(returnedUsd(100, 99)).toBeNull();
    expect(returnedUsd(null, 150)).toBeNull();
    expect(returnedUsd(100, null)).toBeNull();
  });
});
