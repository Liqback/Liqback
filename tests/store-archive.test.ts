/**
 * Fix-list item 6 (BUILD_REVIEW_02671a5): the store's cap on pools (keeper/store.ts MAX_MARKETS).
 *
 * Before 6 Dec 2026 the store deleted its oldest resolved pools past the cap, and discover() adopted
 * them again from chain a minute later, with no touch on record and no recycle book. Now settled pools
 * (resolved, with the keeper's seed recycled out) move whole to an archive file next to the store; a
 * pool not settled yet stays in the store, past the cap if need be. discover() skipping an archived
 * pool, and a policy page reading one, are in adopt-lp.test.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TouchProof } from "../src/lib/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-archive-"));
const storePath = path.join(dir, "keeper-store.json");
process.env.KEEPER_STORE_PATH = storePath;
const g = globalThis as { __airbagStore?: unknown; __airbagArchive?: unknown };
delete g.__airbagStore;
delete g.__airbagArchive;

const { archiveFile, flushStore, isArchived, loadArchive, loadStore, markDirty, MAX_MARKETS } = await import("../keeper/store");
type Stored = import("../keeper/store").StoredMarket;

afterAll(() => {
  delete g.__airbagStore;
  delete g.__airbagArchive;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A process restart: both files read again from disk. */
function restart(): void {
  delete g.__airbagStore;
  delete g.__airbagArchive;
}

beforeEach(() => {
  restart();
  fs.rmSync(storePath, { force: true });
  fs.rmSync(archiveFile(), { recursive: true, force: true });
});

const T0 = 1_800_000_000;
const pda = (i: number) => `pool-${String(i).padStart(4, "0")}`;

/** Pool i ends at T0 + i minutes; settled unless told otherwise. */
const market = (i: number, over: Partial<Stored> = {}): Stored => ({
  pda: pda(i),
  marketId: i,
  name: `ABG:SOL:UP:${100 + i}`,
  symbol: "SOL",
  dir: "UP",
  strike: 100 + i,
  endTs: T0 + i * 60,
  demo: false,
  createdAt: T0 + i * 60 - 300,
  minPx: 99,
  maxPx: 100 + i,
  samples: 10,
  touch: null,
  resolved: { side: "no", sig: `resolve-${i}`, ts: T0 + i * 60 },
  residualsClaimed: true,
  seedUsdc: 1_000,
  ...over,
});

const proof: TouchProof = { price: 100.4, source: "phoenix-mark", ts: T0 - 100, mark: 100.4, oracle: 100.3, min: 99, max: 100.4, simulated: false, memoSig: "memo-sig-0" };

function seed(markets: Stored[]): void {
  const d = loadStore();
  d.markets = Object.fromEntries(markets.map((m) => [m.pda, m]));
  markDirty();
  flushStore();
}

const onDisk = (f: string) => JSON.parse(fs.readFileSync(f, "utf8")) as { markets: Record<string, Stored> };
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k);

describe("the store's cap: settled pools move to the archive, whole", () => {
  it("at the cap nothing moves, and no archive file is written", () => {
    seed(range(0, MAX_MARKETS).map((i) => market(i)));
    expect(Object.keys(onDisk(storePath).markets)).toHaveLength(MAX_MARKETS);
    expect(fs.existsSync(archiveFile())).toBe(false);
    expect(isArchived(pda(0))).toBe(false);
  });

  it("past it, the oldest settled pools move, with their touch receipt, and stay moved across a restart", () => {
    seed(range(0, MAX_MARKETS + 5).map((i) => market(i, i === 0 ? { touch: proof, resolved: { side: "yes", sig: "resolve-0", ts: T0 } } : {})));
    expect(Object.keys(loadStore().markets)).toHaveLength(MAX_MARKETS);
    expect(Object.keys(loadArchive().markets).sort()).toEqual(range(0, 5).map(pda));

    restart();
    expect(Object.keys(loadStore().markets)).toHaveLength(MAX_MARKETS);
    expect(loadStore().markets[pda(5)]).toBeDefined();
    for (const i of range(0, 5)) {
      expect(isArchived(pda(i))).toBe(true);
      expect(loadStore().markets[pda(i)]).toBeUndefined();
    }
    expect(isArchived(pda(5))).toBe(false);
    // The policy page's record: the receipt with its memo, the resolution, the seed, all of it.
    expect(loadArchive().markets[pda(0)]).toEqual(market(0, { touch: proof, resolved: { side: "yes", sig: "resolve-0", ts: T0 } }));
  });

  it("a pool not settled yet stays in the store past the cap: the recycler and the sweeper still need it", () => {
    // The five oldest are resolved with seed still in them, the next five open; the rest settled.
    const pools = range(0, MAX_MARKETS + 5).map((i) => (i < 5 ? market(i, { residualsClaimed: false }) : i < 10 ? market(i, { resolved: null, residualsClaimed: undefined }) : market(i)));
    seed(pools);
    const kept = loadStore().markets;
    expect(Object.keys(kept)).toHaveLength(MAX_MARKETS);
    for (const i of range(0, 10)) expect(kept[pda(i)], pda(i)).toBeDefined();
    expect(Object.keys(loadArchive().markets).sort()).toEqual(range(10, 15).map(pda));
  });

  it("with nothing settled, the store goes past the cap and nothing is archived", () => {
    seed(range(0, MAX_MARKETS + 3).map((i) => market(i, { resolved: null, residualsClaimed: undefined })));
    expect(Object.keys(onDisk(storePath).markets)).toHaveLength(MAX_MARKETS + 3);
    expect(fs.existsSync(archiveFile())).toBe(false);
  });

  it("a later overflow adds to the archive and keeps what it held", () => {
    seed(range(0, MAX_MARKETS + 5).map((i) => market(i)));
    const d = loadStore();
    for (const i of range(MAX_MARKETS + 5, MAX_MARKETS + 8)) d.markets[pda(i)] = market(i);
    markDirty();
    flushStore();
    restart();
    expect(Object.keys(loadStore().markets)).toHaveLength(MAX_MARKETS);
    expect(Object.keys(onDisk(archiveFile()).markets).sort()).toEqual(range(0, 8).map(pda));
  });

  it("an archive that cannot be written moves nothing: no pool is ever in neither file", () => {
    // A directory where the archive file should be: the rename onto it fails.
    fs.mkdirSync(archiveFile(), { recursive: true });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      seed(range(0, MAX_MARKETS + 2).map((i) => market(i)));
      expect(err.mock.calls.some((c) => String(c[0]).includes("archive write failed"))).toBe(true);
    } finally {
      err.mockRestore();
    }
    // The store itself was still written, every pool in it.
    expect(Object.keys(onDisk(storePath).markets)).toHaveLength(MAX_MARKETS + 2);
    expect(isArchived(pda(0))).toBe(false);
    // Once the archive can be written, the next flush moves them.
    fs.rmSync(archiveFile(), { recursive: true, force: true });
    markDirty();
    flushStore();
    expect(Object.keys(onDisk(storePath).markets)).toHaveLength(MAX_MARKETS);
    expect(Object.keys(onDisk(archiveFile()).markets).sort()).toEqual([pda(0), pda(1)]);
  });
});
