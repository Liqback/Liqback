/**
 * "Try a real trader", the fallback (src/lib/server/recent-traders.ts): among the most recent traders
 * on Phoenix, inside a fixed budget of requests and seconds, and never a failure of its own. The
 * happy path runs on the recorded fills page and the recorded Solana transaction; no live HTTP here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REAL_TRADERS } from "@/config/real-traders";
import { PhoenixHttpError } from "@/lib/adapters/phoenix";
import {
  findRecentTrader,
  MAINNET_RPC_URL,
  mainnetTxBody,
  RECENT_BUDGET_MS,
  RECENT_FALLBACK_ON,
  RECENT_FILL_REQUESTS,
  RECENT_FILLS_PER_MARKET,
  RECENT_MAX_ACCOUNTS,
  RECENT_MAX_LOOKUPS,
  type RecentDeps,
} from "@/lib/server/recent-traders";
import type { FillsPage } from "@/lib/tape/tape";
import type { PerpPosition, Sym } from "@/lib/types";

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8")) as T;
const FILLS = fixture<FillsPage>("phoenix-fills-recent.json");
const TX = fixture<{ result: unknown }>("solana-tx-phoenix-order.json");
const RECORDED_SIGNER = "BdHBxJjFrR8Ra6wQfp3P5VyinXm7u2EcJ1CRwtN38BBA";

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

/** SYNTHETIC: a signature-shaped string (base58, 88 long), one per index. */
const sig = (i: number) => "S".repeat(86) + "abcdefghijkmnopqrstuvwxyz"[i % 25] + "ABCDEFGH"[Math.floor(i / 25)];
/** SYNTHETIC: a fills page of `n` distinct transactions, in the recorded rows' shape. */
const fillsOf = (n: number, from = 0): FillsPage => ({
  hasMore: true,
  data: Array.from({ length: n }, (_, i) => ({ ...FILLS.data[0], transactionSignature: sig(from + i) })),
});
/** SYNTHETIC: a transaction signed by `signer`, in the recorded transaction's shape. */
const txOf = (signer: string) => ({ transaction: { message: { accountKeys: [signer, "11111111111111111111111111111111"], header: { numRequiredSignatures: 1 } } } });

/** Counts every call; the clock only moves when the code sleeps. */
function rig(over: Partial<RecentDeps> = {}) {
  let t = 0;
  const calls = { fills: [] as { asset: Sym; limit: number }[], tx: [] as string[], read: [] as string[] };
  const getFills = over.getFills ?? (async () => FILLS);
  const getTx = over.getTx ?? (async () => TX.result);
  const read = over.read ?? (async () => [] as PerpPosition[]);
  const deps: RecentDeps = {
    skip: over.skip,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    getFills: async (asset, limit, timeoutMs) => {
      calls.fills.push({ asset, limit });
      return getFills(asset, limit, timeoutMs);
    },
    getTx: async (signature, timeoutMs) => {
      calls.tx.push(signature);
      return getTx(signature, timeoutMs);
    },
    read: async (authority) => {
      calls.read.push(authority);
      return read(authority);
    },
  };
  return { deps, calls, elapsed: () => t };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the fallback's budget, as stated", () => {
  it("is 3 Phoenix fills requests, 8 mainnet RPC lookups, 6 position reads and 9 seconds", () => {
    expect(RECENT_FILL_REQUESTS).toBe(3);
    expect(RECENT_FILLS_PER_MARKET).toBe(40);
    expect(RECENT_MAX_LOOKUPS).toBe(8);
    expect(RECENT_MAX_ACCOUNTS).toBe(6);
    expect(RECENT_BUDGET_MS).toBe(9_000);
  });

  it("is on, by one named constant", () => {
    expect(RECENT_FALLBACK_ON).toBe(true);
    const route = readFileSync(path.join(__dirname, "..", "src", "app", "api", "phoenix", "real-trader", "route.ts"), "utf8");
    expect(route).toContain("fallbackOn: RECENT_FALLBACK_ON,");
  });

  it("asks the public Solana mainnet RPC, and sends it the signature and nothing else", () => {
    expect(MAINNET_RPC_URL).toBe("https://api.mainnet-beta.solana.com");
    const s = FILLS.data[0].transactionSignature;
    expect(JSON.parse(mainnetTxBody(s))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [s, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
    });
    const src = readFileSync(path.join(__dirname, "..", "src", "lib", "server", "recent-traders.ts"), "utf8");
    expect(src, "no key and nothing from the environment goes to the RPC").not.toMatch(/process\.env\.(?!NEXT_PUBLIC_PHOENIX_API_URL)/);
    expect(src).toMatch(/headers: \{ "content-type": "application\/json" \},\s+body: mainnetTxBody\(signature\),/);
  });
});

describe("findRecentTrader on the recorded responses", () => {
  it("recent fills → their transactions' signer → that account's position: a pick", async () => {
    const r = rig({ read: async (a) => (a === RECORDED_SIGNER ? [pos("p1", 57.97, 2.5)] : []) });
    const out = await findRecentTrader(r.deps);
    expect(out.pick).toEqual({ authority: RECORDED_SIGNER, positionId: "p1", tier: 1 });
    expect(r.calls.fills).toEqual([
      { asset: "SOL", limit: 40 },
      { asset: "BTC", limit: 40 },
      { asset: "ETH", limit: 40 },
    ]);
    // The recorded page holds four transactions; the same page for each market is still four lookups.
    expect(r.calls.tx).toEqual([...new Set(FILLS.data.map((f) => f.transactionSignature))]);
    expect(r.calls.read).toEqual([RECORDED_SIGNER]);
    expect(out).toMatchObject({ phoenixFillRequests: 3, rpcRequests: 4, accountsAsked: 1 });
  });

  it("a far liquidation price is a pick too: the first batch with one ends it", async () => {
    const r = rig({ read: async () => [pos("far", 44.19, 21.8)] });
    expect((await findRecentTrader(r.deps)).pick).toEqual({ authority: RECORDED_SIGNER, positionId: "far", tier: 2 });
  });

  it("the signer holds nothing with a liquidation price: no pick, and no one is made up", async () => {
    const r = rig({ read: async () => [pos("none", null, null)] });
    const out = await findRecentTrader(r.deps);
    expect(out.pick).toBeNull();
    expect(out.accountsAsked).toBe(1);
  });

  it("an account the list walk just read is not read again", async () => {
    const r = rig({ skip: new Set([RECORDED_SIGNER]) });
    const out = await findRecentTrader(r.deps);
    expect(r.calls.read).toEqual([]);
    expect(out).toMatchObject({ pick: null, accountsAsked: 0 });
  });
});

describe("findRecentTrader: the caps hold however much there is to look at", () => {
  const signers = REAL_TRADERS.slice(0, 8);

  it("never more than 8 lookups and 6 position reads", async () => {
    let n = 0;
    const r = rig({
      getFills: async (asset) => fillsOf(40, { SOL: 0, BTC: 40, ETH: 80 }[asset]),
      getTx: async () => txOf(signers[n++ % signers.length]),
    });
    const out = await findRecentTrader(r.deps);
    expect(r.calls.fills).toHaveLength(3);
    expect(r.calls.tx).toHaveLength(RECENT_MAX_LOOKUPS);
    expect(new Set(r.calls.tx).size, "each transaction is looked up once").toBe(RECENT_MAX_LOOKUPS);
    expect(r.calls.read).toHaveLength(RECENT_MAX_ACCOUNTS);
    expect(r.calls.read).toEqual(signers.slice(0, RECENT_MAX_ACCOUNTS));
    expect(out).toEqual({ pick: null, phoenixFillRequests: 3, rpcRequests: 8, accountsAsked: 6 });
  });

  it("takes the lookups from every market in turn", async () => {
    const r = rig({ getFills: async (asset) => fillsOf(40, { SOL: 0, BTC: 40, ETH: 80 }[asset]) });
    await findRecentTrader(r.deps);
    expect(r.calls.tx).toEqual([sig(0), sig(40), sig(80), sig(1), sig(41), sig(81), sig(2), sig(42)]);
  });

  it("one signer behind many fills is one read", async () => {
    const r = rig({ getFills: async (asset) => fillsOf(40, { SOL: 0, BTC: 40, ETH: 80 }[asset]) });
    await findRecentTrader(r.deps);
    expect(r.calls.tx).toHaveLength(8);
    expect(r.calls.read).toEqual([RECORDED_SIGNER]);
  });

  it("stops reading at the first batch that holds a pick", async () => {
    let n = 0;
    const r = rig({
      getFills: async (asset) => fillsOf(40, { SOL: 0, BTC: 40, ETH: 80 }[asset]),
      getTx: async () => txOf(signers[n++ % signers.length]),
      read: async (a) => (a === signers[1] ? [pos("hit", 57.97, 2.5)] : []),
    });
    const out = await findRecentTrader(r.deps);
    expect(out.pick).toEqual({ authority: signers[1], positionId: "hit", tier: 1 });
    expect(r.calls.read).toEqual(signers.slice(0, 2));
  });
});

describe("findRecentTrader fails soft: every failure is 'no pick', never an error", () => {
  const none = { pick: null };

  it("Phoenix refuses the fills (429): no lookups, no reads", async () => {
    const r = rig({
      getFills: async () => {
        throw new PhoenixHttpError(429, 2);
      },
    });
    const out = await findRecentTrader(r.deps);
    expect(out).toEqual({ pick: null, phoenixFillRequests: 3, rpcRequests: 0, accountsAsked: 0 });
    expect(r.calls.tx).toEqual([]);
    expect(r.calls.read).toEqual([]);
  });

  it("one market's fills fail: the others still serve", async () => {
    const r = rig({
      getFills: async (asset) => {
        if (asset === "SOL") throw new Error("network");
        return FILLS;
      },
      read: async () => [pos("p", 57.97, 2.5)],
    });
    expect((await findRecentTrader(r.deps)).pick?.authority).toBe(RECORDED_SIGNER);
  });

  it("a fills answer that is not a fills page: nothing to look up", async () => {
    const r = rig({ getFills: async () => ({ error: "nope" }) as unknown as FillsPage });
    expect(await findRecentTrader(r.deps)).toMatchObject({ ...none, rpcRequests: 0 });
  });

  it("the mainnet RPC refuses, errors or answers nonsense: no one to read", async () => {
    for (const getTx of [
      async () => {
        throw new Error("mainnet RPC 429");
      },
      async () => null,
      async () => ({ nothing: "here" }),
      async () => ({ transaction: { message: { accountKeys: ["not-an-address"], header: { numRequiredSignatures: 1 } } } }),
    ]) {
      const r = rig({ getTx });
      const out = await findRecentTrader(r.deps);
      expect(out).toMatchObject({ ...none, rpcRequests: 4, accountsAsked: 0 });
      expect(r.calls.read).toEqual([]);
    }
  });

  it("Phoenix cannot read the account, or the read throws: no pick", async () => {
    expect(await findRecentTrader(rig({ read: async () => null }).deps)).toMatchObject({ ...none, accountsAsked: 1 });
    const thrower = rig({
      read: async () => {
        throw new Error("boom");
      },
    });
    expect(await findRecentTrader(thrower.deps)).toMatchObject({ ...none, accountsAsked: 1 });
  });

  it("a dependency that throws before it returns a promise is still no pick", async () => {
    const out = await findRecentTrader({
      read: async () => [],
      getFills: (() => {
        throw new Error("sync");
      }) as unknown as RecentDeps["getFills"],
    });
    expect(out.pick).toBeNull();
  });
});

describe("findRecentTrader answers inside its 9 seconds, whatever hangs", () => {
  const hang = <T,>() => new Promise<T>(() => {});
  const run = async (over: Partial<RecentDeps>) => {
    vi.useFakeTimers();
    const t0 = Date.now();
    let done: { at: number; pick: unknown } | null = null;
    void findRecentTrader({ read: async () => [], getFills: async () => FILLS, getTx: async () => TX.result, now: () => Date.now(), ...over }).then((r) => {
      done = { at: Date.now() - t0, pick: r.pick };
    });
    await vi.advanceTimersByTimeAsync(RECENT_BUDGET_MS);
    return done as { at: number; pick: unknown } | null;
  };

  it("Phoenix's fills hang", async () => {
    const done = await run({ getFills: () => hang() });
    expect(done).not.toBeNull();
    expect(done!.pick).toBeNull();
    expect(done!.at).toBeLessThanOrEqual(RECENT_BUDGET_MS);
  });

  it("the mainnet RPC hangs", async () => {
    const done = await run({ getTx: () => hang() });
    expect(done).not.toBeNull();
    expect(done!.pick).toBeNull();
    expect(done!.at).toBeLessThanOrEqual(RECENT_BUDGET_MS);
  });

  it("the position reads hang", async () => {
    const done = await run({ read: () => hang() });
    expect(done).not.toBeNull();
    expect(done!.pick).toBeNull();
    expect(done!.at).toBeLessThanOrEqual(RECENT_BUDGET_MS);
  });
});
