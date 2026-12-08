import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asKeeperMarket, asKeeperState, asPoolLookup, faucetErrorCopy, feedBlocker, feedHealth, neverSent, PRICE_STALE_MS, recoverLandedSwap, transportErrorCopy } from "@/lib/engine/guards";
import traderFixture from "./fixtures/phoenix-trader-position.json";
import { inFlightCount, isInFlight, singleFlight, subscribeInFlight } from "@/lib/in-flight";
import { FALLBACK_LABEL } from "@/lib/funding";
import { getCoveredSteps } from "@/app/guide/guideContent";
import { guideNumbers } from "@/app/guide/guideNumbers";
import { readFileSync } from "node:fs";

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("singleFlight: one transaction per action", () => {
  it("a double-click joins the running request instead of sending twice", async () => {
    const d = deferred<string>();
    const send = vi.fn(() => d.promise);
    const a = singleFlight("tx:claim:p1", send);
    const b = singleFlight("tx:claim:p1", send); // second Claim button, same policy
    expect(send).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
    expect(isInFlight("tx:claim:p1")).toBe(true);
    d.resolve("sig");
    await expect(a).resolves.toBe("sig");
    await expect(b).resolves.toBe("sig");
    expect(isInFlight("tx:claim:p1")).toBe(false);
  });

  it("different policies do not block each other", async () => {
    const send = vi.fn(async (x: string) => x);
    const [a, b] = await Promise.all([singleFlight("tx:claim:a", () => send("a")), singleFlight("tx:claim:b", () => send("b"))]);
    expect([a, b]).toEqual(["a", "b"]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("a failure releases the lock so the next tap can retry", async () => {
    await expect(singleFlight("tx:activate", async () => Promise.reject(new Error("429")))).rejects.toThrow("429");
    expect(isInFlight("tx:activate")).toBe(false);
    await expect(singleFlight("tx:activate", async () => "ok")).resolves.toBe("ok");
  });

  it("a synchronous throw is a rejection, never a stuck lock", async () => {
    await expect(
      singleFlight("tx:exit:p", () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(inFlightCount("tx:")).toBe(0);
  });

  it("counts only wallet transactions under the tx: prefix and notifies listeners", async () => {
    const seen: number[] = [];
    const off = subscribeInFlight(() => seen.push(inFlightCount("tx:")));
    const d = deferred<void>();
    const sim = singleFlight("sim:market", () => d.promise);
    expect(inFlightCount("tx:")).toBe(0); // a demo wick is not a wallet transaction
    const tx = singleFlight("tx:activate", () => d.promise);
    expect(inFlightCount("tx:")).toBe(1);
    d.resolve();
    await Promise.all([sim, tx]);
    off();
    expect(seen[seen.length - 1]).toBe(0);
    expect(Math.max(...seen)).toBe(1);
  });
});

describe("feed health: nothing is priced against a stale price", () => {
  const now = 1_800_000_000_000;

  it("a fresh tick is live", () => {
    expect(feedHealth(now - 1500, now)).toEqual({ state: "live", ageSecs: 2 });
    expect(feedBlocker("SOL", feedHealth(now - 1500, now))).toBeNull();
  });

  it("a tick older than the limit is stale, with its age in the copy", () => {
    const h = feedHealth(now - PRICE_STALE_MS - 14_000, now);
    expect(h).toEqual({ state: "stale", ageSecs: 34 });
    expect(feedBlocker("BTC", h)).toContain("The BTC price is 34s old");
    expect(feedBlocker("BTC", h)).toContain("stale price");
  });

  it("exactly at the limit is still live; one millisecond later is not", () => {
    expect(feedHealth(now - PRICE_STALE_MS, now).state).toBe("live");
    expect(feedHealth(now - PRICE_STALE_MS - 1, now).state).toBe("stale");
  });

  it("no tick is `loading` before the first answer and `down` after it", () => {
    expect(feedHealth(undefined, now, false)).toEqual({ state: "loading", ageSecs: null });
    expect(feedBlocker("SOL", feedHealth(undefined, now, false))).toBeNull();
    expect(feedHealth(null, now, true)).toEqual({ state: "down", ageSecs: null });
    expect(feedBlocker("SOL", feedHealth(null, now, true))).toContain("Phoenix is not answering");
    expect(feedHealth(Number.NaN, now).state).toBe("down");
  });

  it("a browser clock that runs ahead cannot make a price look fresh or negative", () => {
    expect(feedHealth(now + 5000, now)).toEqual({ state: "live", ageSecs: 0 });
  });
});

describe("recoverLandedSwap: a lost confirmation never becomes a second payment", () => {
  const noSleep = async () => undefined;

  it("finds the fill when the swap landed but the send threw", async () => {
    const balances = [100, 100, 350];
    const r = await recoverLandedSwap({
      before: 100,
      readBalance: async () => balances.shift() ?? 350,
      latestSignature: async () => "5sig",
      sleep: noSleep,
    });
    expect(r).toEqual({ filled: 250, sig: "5sig" });
  });

  it("returns null when nothing landed, so the original error is shown", async () => {
    const read = vi.fn(async () => 100);
    const r = await recoverLandedSwap({ before: 100, readBalance: read, latestSignature: async () => "x", sleep: noSleep, tries: 3 });
    expect(r).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("keeps looking through RPC errors, and still recovers without a signature", async () => {
    let n = 0;
    const r = await recoverLandedSwap({
      before: 0,
      readBalance: async () => {
        if (n++ < 2) throw new Error("429 Too Many Requests");
        return 42;
      },
      latestSignature: async () => {
        throw new Error("429");
      },
      sleep: noSleep,
    });
    expect(r).toEqual({ filled: 42, sig: null });
  });

  it("does not look on-chain for errors that mean nothing was sent", () => {
    expect(neverSent("User rejected the request.")).toBe(true);
    expect(neverSent("Transaction simulation failed: custom program error: 0x1777")).toBe(true);
    expect(neverSent("429 Too Many Requests")).toBe(false);
    expect(neverSent("Transaction was not confirmed in 30.00 seconds")).toBe(false);
    expect(neverSent("block height exceeded")).toBe(false);
  });
});

describe("price adapter under Phoenix failures", () => {
  const realFetch = globalThis.fetch;
  const stats = (mark: number) =>
    new Response(JSON.stringify({ mark_price: mark, oracle_price: mark + 0.01 }), { status: 200, headers: { "content-type": "application/json" } });

  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as { __airbagFeed?: unknown }).__airbagFeed;
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  it("a 429 with Retry-After backs off: the last tick is served with its own (old) timestamp, and Phoenix is left alone", async () => {
    const calls: string[] = [];
    let mode: "ok" | "429" = "ok";
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return mode === "ok" ? stats(70) : new Response("slow down", { status: 429, headers: { "retry-after": "7" } });
    }) as typeof fetch;
    const { getTick } = await import("@/lib/adapters/price");

    const first = await getTick("SOL");
    expect(first?.mark).toBe(70);
    const firstTs = first!.ts;

    mode = "429";
    vi.setSystemTime(Date.now() + 3000);
    const second = await getTick("SOL");
    expect(second?.mark).toBe(70);
    expect(second?.ts).toBe(firstTs); // stale, and honestly so
    const afterLimit = calls.length;

    // Inside the 7 s Retry-After window nothing is sent to Phoenix.
    vi.setSystemTime(Date.now() + 5000);
    await getTick("SOL");
    await getTick("SOL");
    expect(calls.length).toBe(afterLimit);

    // After it, the feed asks again and recovers.
    mode = "ok";
    vi.setSystemTime(Date.now() + 3000);
    const back = await getTick("SOL");
    expect(calls.length).toBe(afterLimit + 1);
    expect(back!.ts).toBeGreaterThan(firstTs);

    // The client-side rule then reads the stale answer correctly.
    expect(feedHealth(second!.ts, firstTs + 30_000).state).toBe("stale");
  });

  it("a timeout or 5xx on a cold start yields no tick at all, never a made-up price", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as typeof fetch;
    const { getTick, getTicks } = await import("@/lib/adapters/price");
    expect(await getTick("SOL")).toBeNull();
    globalThis.fetch = vi.fn(async () => new Response("bad gateway", { status: 502 })) as typeof fetch;
    vi.setSystemTime(Date.now() + 2000);
    expect(await getTicks(["SOL", "BTC"])).toEqual({});
  });

  it("garbage numbers from Phoenix are refused", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ mark_price: "NaN", oracle_price: 0 }), { status: 200 })) as typeof fetch;
    const { getTick } = await import("@/lib/adapters/price");
    expect(await getTick("ETH")).toBeNull();
  });

  it("many simultaneous askers share one upstream request", async () => {
    let hits = 0;
    globalThis.fetch = vi.fn(async () => {
      hits++;
      await new Promise((r) => setTimeout(r, 5));
      return stats(71);
    }) as typeof fetch;
    const { getTick } = await import("@/lib/adapters/price");
    const ticks = await Promise.all(Array.from({ length: 12 }, () => getTick("SOL")));
    expect(hits).toBe(1);
    expect(new Set(ticks.map((t) => t?.mark))).toEqual(new Set([71]));
  });
});

describe("several prices for one upstream request", () => {
  const realFetch = globalThis.fetch;
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const all = (marks: Record<string, unknown>) =>
    json({ markets: Object.entries(marks).map(([symbol, mark]) => ({ symbol, mark_price: mark, oracle_price: mark })) });
  const ALL = "/v1/markets/stats/latest";

  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as { __airbagFeed?: unknown }).__airbagFeed;
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  it("three symbols cost one request, and every asker at once shares it", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      await new Promise((r) => setTimeout(r, 5));
      return all({ SOL: 70, BTC: 60000, ETH: 1700, DOGE: 0.1 });
    }) as typeof fetch;
    const { getTicksTogether, getHistory } = await import("@/lib/adapters/price");
    const answers = await Promise.all(Array.from({ length: 8 }, () => getTicksTogether(["SOL", "BTC", "ETH"])));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(ALL);
    for (const a of answers) expect([a.SOL?.mark, a.BTC?.mark, a.ETH?.mark]).toEqual([70, 60000, 1700]);
    // Each symbol's chart history gets the tick once, however many asked.
    expect(getHistory("SOL")).toHaveLength(1);

    // Inside the one-second cache nothing more is sent; after it, one request again.
    await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1500);
    await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(calls).toHaveLength(2);
    expect(getHistory("SOL")).toHaveLength(2);
  });

  it("the keeper's one-symbol reads are answered from the same cache", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return all({ SOL: 70, BTC: 60000, ETH: 1700 });
    }) as typeof fetch;
    const { getTicksTogether, getTick } = await import("@/lib/adapters/price");
    await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect((await getTick("BTC"))?.mark).toBe(60000);
    expect(calls).toHaveLength(1);
  });

  it("a 429 is a wait, not a reason to ask three more times: last prices, old timestamps, silence until Retry-After has passed", async () => {
    const calls: string[] = [];
    let mode: "ok" | "429" = "ok";
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return mode === "ok" ? all({ SOL: 70, BTC: 60000, ETH: 1700 }) : new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
    }) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    const first = await getTicksTogether(["SOL", "BTC", "ETH"]);

    mode = "429";
    vi.setSystemTime(Date.now() + 1500);
    const second = await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(calls).toHaveLength(2);
    expect(second.SOL?.ts).toBe(first.SOL?.ts);
    vi.setSystemTime(Date.now() + 1000);
    await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(calls).toHaveLength(2);

    mode = "ok";
    vi.setSystemTime(Date.now() + 1500);
    const back = await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toContain(ALL);
    expect(back.SOL!.ts).toBeGreaterThan(first.SOL!.ts);
  });

  it("if the one-call read stops working, each symbol is asked for as before and the one call is left alone for a minute", async () => {
    const calls: string[] = [];
    let allWorks = false;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      calls.push(u);
      if (u.includes(ALL)) return allWorks ? all({ SOL: 72, BTC: 60000, ETH: 1700 }) : new Response("not found", { status: 404 });
      return json({ mark_price: 71, oracle_price: 71 });
    }) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    const count = (all: boolean) => calls.filter((u) => u.includes(ALL) === all).length;

    const first = await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect([first.SOL?.mark, first.BTC?.mark, first.ETH?.mark]).toEqual([71, 71, 71]);
    expect([count(true), count(false)]).toEqual([1, 3]);

    allWorks = true;
    vi.setSystemTime(Date.now() + 30_000);
    await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect([count(true), count(false)]).toEqual([1, 6]);

    vi.setSystemTime(Date.now() + 31_000);
    const back = await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect([count(true), count(false)]).toEqual([2, 6]);
    expect(back.SOL?.mark).toBe(72);
  });

  it("a symbol the one call leaves out, or prices as garbage, is asked for on its own; garbage is never a price", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      calls.push(u);
      if (u.includes(ALL)) return all({ SOL: 70, BTC: "NaN" });
      if (u.includes("/v1/market/ETH/")) return json({ mark_price: 1700, oracle_price: 1700 });
      return json({ mark_price: 0, oracle_price: -1 });
    }) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    const got = await getTicksTogether(["SOL", "BTC", "ETH"]);
    expect(got.SOL?.mark).toBe(70);
    expect(got.ETH?.mark).toBe(1700);
    expect(got.BTC).toBeUndefined();
    expect(calls.filter((u) => u.includes("/v1/market/SOL/"))).toHaveLength(0);
  });

  it("a cold start with Phoenix down yields no prices at all", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    expect(await getTicksTogether(["SOL", "BTC", "ETH"])).toEqual({});
  });

  it("one symbol alone is asked for alone: the small request, not the large one", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return json({ mark_price: 71, oracle_price: 71 });
    }) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    expect((await getTicksTogether(["SOL"])).SOL?.mark).toBe(71);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/v1/market/SOL/stats/latest");
  });

  // A Phoenix that takes the request and never answers (until the test lets it).
  const hang = () => {
    let release: (r: Response) => void = () => {};
    const answer = new Promise<Response>((resolve) => {
      release = resolve;
    });
    return { answer, release };
  };
  const SYMS = ["SOL", "BTC", "ETH"] as const;

  it("a hung Phoenix: the capped answer comes in time with the last prices held, and the read carries on and fills the cache", async () => {
    const calls: string[] = [];
    let gate: ReturnType<typeof hang> | null = null;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return gate ? gate.answer : all({ SOL: 70, BTC: 60000, ETH: 1700 });
    }) as typeof fetch;
    const { getTicksTogether, priceReadsInFlight } = await import("@/lib/adapters/price");
    const first = await getTicksTogether([...SYMS], { waitMs: 50 });
    expect(priceReadsInFlight()).toBeNull();

    gate = hang();
    vi.setSystemTime(Date.now() + 1500);
    const t0 = performance.now();
    const held = await getTicksTogether([...SYMS], { waitMs: 50 });
    const took = performance.now() - t0;
    expect(took).toBeGreaterThanOrEqual(40);
    expect(took).toBeLessThan(1000);
    // The last prices, each with the time it was read: the page sees how old they are.
    expect([held.SOL?.mark, held.BTC?.mark, held.ETH?.mark]).toEqual([70, 60000, 1700]);
    expect(held.SOL?.ts).toBe(first.SOL?.ts);
    // One read is hanging; no more were started beside it.
    expect(calls).toHaveLength(2);
    const pending = priceReadsInFlight();
    expect(pending).not.toBeNull();

    // A second ask while it hangs joins the same read.
    await getTicksTogether([...SYMS], { waitMs: 20 });
    expect(calls).toHaveLength(2);

    // Phoenix answers after all: the read finishes on its own and the next ask is served from it.
    gate.release(all({ SOL: 72, BTC: 61000, ETH: 1750 }));
    await pending;
    expect(priceReadsInFlight()).toBeNull();
    const after = await getTicksTogether([...SYMS], { waitMs: 50 });
    expect([after.SOL?.mark, after.BTC?.mark, after.ETH?.mark]).toEqual([72, 61000, 1750]);
    expect(after.SOL!.ts).toBeGreaterThan(first.SOL!.ts);
    expect(calls).toHaveLength(2);
  });

  it("a cold start with Phoenix hanging: an answer in time, with no prices in it", async () => {
    const gate = hang();
    globalThis.fetch = vi.fn(async () => gate.answer) as typeof fetch;
    const { getTicksTogether, priceReadsInFlight } = await import("@/lib/adapters/price");
    const t0 = performance.now();
    expect(await getTicksTogether([...SYMS], { waitMs: 50 })).toEqual({});
    expect(performance.now() - t0).toBeLessThan(1000);
    gate.release(all({ SOL: 70, BTC: 60000, ETH: 1700 }));
    await priceReadsInFlight();
  });

  it("the one-symbol fallback is held to the same deadline", async () => {
    const calls: string[] = [];
    const gate = hang();
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      calls.push(u);
      return u.includes(ALL) ? new Response("not found", { status: 404 }) : gate.answer;
    }) as typeof fetch;
    const { getTicksTogether, priceReadsInFlight } = await import("@/lib/adapters/price");
    const t0 = performance.now();
    expect(await getTicksTogether([...SYMS], { waitMs: 80 })).toEqual({});
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(calls.filter((u) => !u.includes(ALL))).toHaveLength(3);
    gate.release(json({ mark_price: 71, oracle_price: 71 }));
    await priceReadsInFlight();
    expect((await getTicksTogether(["SOL"], { waitMs: 50 })).SOL?.mark).toBe(71);
  });

  it("without a wait it waits for Phoenix, as before (the wallet lookup asks this way)", async () => {
    const gate = hang();
    globalThis.fetch = vi.fn(async () => gate.answer) as typeof fetch;
    const { getTicksTogether } = await import("@/lib/adapters/price");
    let done = false;
    const asked = getTicksTogether([...SYMS]).then((t) => {
      done = true;
      return t;
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(done).toBe(false);
    gate.release(all({ SOL: 70, BTC: 60000, ETH: 1700 }));
    expect((await asked).SOL?.mark).toBe(70);
  });

  it("the price route caps its wait and lets a running read finish; the wallet lookup is unchanged", async () => {
    const { PRICE_WAIT_MS } = await import("@/lib/adapters/price");
    // Well inside the 8-second timeout each Phoenix read has, and above a well Phoenix's 0.3 to 1.0 s.
    expect(PRICE_WAIT_MS).toBeGreaterThanOrEqual(2000);
    expect(PRICE_WAIT_MS).toBeLessThan(8000);
    const { readFileSync } = await import("node:fs");
    const route = readFileSync("src/app/api/price/route.ts", "utf8");
    expect(route).toContain("getTicksTogether(symbols, { waitMs: PRICE_WAIT_MS })");
    expect(route).toContain("const pending = priceReadsInFlight();");
    expect(route).toContain("if (pending) after(pending);");
    // The wallet lookup (shared by the route and the keeper) reads all three prices in one request.
    expect(readFileSync("src/lib/server/phoenix-positions.ts", "utf8")).toContain("getTicksTogether(SYMBOLS),");
  });
});

describe("faucet refusals read like a person wrote them", () => {
  it("a 429 or a rate-limit answer names the faucet's shared daily cap and points to Liqback's own test funds, never a per-wallet hour", () => {
    for (const raw of ["faucet 429", "Rate limit exceeded", "Too many requests", "Wallet already claimed. Try again in 43 minutes.", "faucet hit its daily cap — try again in 3 h"]) {
      const copy = faucetErrorCopy(raw);
      expect(copy, raw).toBe(
        "Predict's test-money faucet is busy: it has a daily cap shared by every wallet and answers 429 once that is hit, so asking it again does not help. Use Get test funds from Liqback instead",
      );
      // The button it points to is the one on the page (src/lib/funding.ts, FundingNotice).
      expect(copy).toContain(FALLBACK_LABEL);
      expect(copy).not.toMatch(/per wallet|per hour|an hour|works again later/i);
    }
  });
  it("no site source says Predict's faucet gives one claim per wallet per hour (it has a global daily cap)", () => {
    const wrong = /(one|1)\s+claim\s+per\s+wallet\s+per\s+hour|rate-limiting\s+this\s+wallet|wait\s+an\s+hour/i;
    for (const file of ["src/lib/engine/guards.ts", "src/lib/pmamm-kit/burner.ts", "src/lib/funding.ts", "src/app/guide/guideContent.ts", "src/components/FundingNotice.tsx"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(wrong);
    }
    // The guide's "Test funds" step sends a visitor with no balance to the same button.
    const step = getCoveredSteps(guideNumbers()).find((s) => s.title === "Test funds.");
    expect(step?.body).toContain(FALLBACK_LABEL);
    expect(step?.body).toContain("daily cap shared by everyone");
  });
  it("network failures and 5xx are named for what they are", () => {
    expect(faucetErrorCopy("faucet unreachable (Failed to fetch)")).toBe("Predict's devnet faucet is unreachable right now");
    expect(faucetErrorCopy("faucet 503")).toBe("Predict's devnet faucet is having trouble right now");
  });
  it("anything else passes through without a dangling full stop, and never renders empty", () => {
    expect(faucetErrorCopy("Wallet is not eligible.")).toBe("Wallet is not eligible");
    expect(faucetErrorCopy(null)).toBe("the devnet faucet did not fund it");
  });
});

describe("GET /api/phoenix/position under Phoenix failures", () => {
  const realFetch = globalThis.fetch;
  const AUTH = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  let traderMode: "ok" | "429" | "429-short" | "timeout" | "404" = "ok";
  /** Answers given before `traderMode` applies, one per request. */
  let traderFirst: ("429-short" | "ok")[] = [];
  let metaMode: "ok" | "502" = "ok";
  let traderCalls = 0;
  let metaCalls = 0;
  let allStatsCalls = 0;
  let symbolStatsCalls = 0;

  const call = async (authority: string) => {
    const { GET } = await import("@/app/api/phoenix/position/route");
    const res = await GET(new Request(`http://localhost/api/phoenix/position?authority=${encodeURIComponent(authority)}`));
    return { status: res.status, retryAfter: res.headers.get("retry-after"), body: (await res.json()) as Record<string, unknown> };
  };

  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as { __airbagFeed?: unknown }).__airbagFeed;
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] });
    traderMode = "ok";
    traderFirst = [];
    metaMode = "ok";
    traderCalls = metaCalls = allStatsCalls = symbolStatsCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/trader/state/")) {
        traderCalls++;
        const now = traderFirst.shift() ?? traderMode;
        if (now === "429-short") return new Response("slow down", { status: 429, headers: { "retry-after": "1" } });
        if (now === "ok") return json(traderFixture);
        if (traderMode === "429") return new Response("slow down", { status: 429, headers: { "retry-after": "9" } });
        if (traderMode === "404") return new Response("not found", { status: 404 });
        if (traderMode === "timeout") throw new DOMException("The operation was aborted.", "AbortError");
        return json(traderFixture);
      }
      if (url.includes("/v1/view/exchange/markets")) {
        metaCalls++;
        if (metaMode === "502") return new Response("bad gateway", { status: 502 });
        return json([
          { symbol: "SOL", baseLotsDecimals: 2 },
          { symbol: "BTC", baseLotsDecimals: 4 },
          { symbol: "ETH", baseLotsDecimals: 3 },
        ]);
      }
      if (url.includes("/v1/markets/stats/latest")) {
        allStatsCalls++;
        return json({ markets: ["SOL", "BTC", "ETH", "DOGE"].map((symbol) => ({ symbol, mark_price: 71.1, oracle_price: 71.14 })) });
      }
      if (url.includes("/stats/latest")) {
        symbolStatsCalls++;
        return json({ mark_price: 71.1, oracle_price: 71.14 });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  it("a malformed address is a 400 and never reaches Phoenix", async () => {
    for (const bad of ["", "abc", "0x52908400098527886E0F7030069857D2E4169EE7", `${AUTH}zz`, "<script>"]) {
      const r = await call(bad);
      expect(r.status).toBe(400);
      expect(r.body.ok).toBe(false);
    }
    expect(traderCalls).toBe(0);
    // The first test here pays for importing the route fresh (vi.resetModules), which under a full parallel run can pass 5 s.
  }, 20_000);

  it("a good read spends three upstream requests: the trader, the lot sizes, and one for every price", async () => {
    const r = await call(AUTH);
    expect(r.body.ok).toBe(true);
    expect({ traderCalls, metaCalls, allStatsCalls, symbolStatsCalls }).toEqual({ traderCalls: 1, metaCalls: 1, allStatsCalls: 1, symbolStatsCalls: 0 });
  });

  it("429 with no earlier read and a long wait asked: a 429 that says the page is asking again, and when", async () => {
    traderMode = "429";
    const r = await call(AUTH);
    expect(r.status).toBe(429);
    expect(r.retryAfter).toBe("9");
    expect(r.body).toEqual({ ok: false, authority: AUTH, error: "Phoenix is busy. Reading again in a few seconds.", retrying: true, retryInSecs: 9 });
    expect(traderCalls).toBe(1); // nine seconds is the page's wait, not the server's
  });

  it("a first read Phoenix asks to wait one second for is waited for and answered, not refused", async () => {
    traderFirst = ["429-short"];
    const started = performance.now();
    const r = await call(AUTH);
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect((r.body.positions as unknown[]).length).toBeGreaterThan(0);
    expect(traderCalls).toBe(2);
    expect(performance.now() - started).toBeGreaterThanOrEqual(950);
  });

  it("turned away twice in a row, the server stops there: one retry, then the wait is the page's", async () => {
    traderMode = "429-short";
    const r = await call(AUTH);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ ok: false, retrying: true, retryInSecs: 1 });
    expect(traderCalls).toBe(2);
  });

  it("a timeout with no earlier read is a 502 that says the page is asking again, not a thrown render", async () => {
    traderMode = "timeout";
    const r = await call(AUTH);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ ok: false, authority: AUTH, error: "Could not read Phoenix right now. Trying again in a few seconds.", retrying: true });
  });

  it("lot sizes that cannot be refreshed are reused: a failed refresh does not fail the read", async () => {
    const first = await call(AUTH);
    expect(first.body.ok).toBe(true);
    // Eleven minutes on: the lot sizes are due a refresh, and the earlier read is too old to stand in.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    metaMode = "502";
    const r = await call(AUTH);
    expect(metaCalls).toBe(2);
    expect(r.status).toBe(200);
    expect(r.body.stale).toBeUndefined();
    expect(r.body.positions).toEqual(first.body.positions);
  });

  it("lot sizes that were never read cannot be guessed: a cold failure is a 502", async () => {
    metaMode = "502";
    const r = await call(AUTH);
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ ok: false, retrying: true });
  });

  it("429 or timeout after a good read keeps the rows on screen, marked stale", async () => {
    const good = await call(AUTH);
    expect(good.body.ok).toBe(true);
    const rows = good.body.positions as unknown[];
    expect(rows.length).toBeGreaterThan(0);

    for (const mode of ["429", "timeout"] as const) {
      traderMode = mode;
      vi.setSystemTime(Date.now() + 20_000);
      const r = await call(AUTH);
      expect(r.status).toBe(200);
      expect(r.body.stale).toBe(true);
      expect(r.body.positions).toEqual(rows);
    }

    // Past two minutes the old read is no longer offered as current.
    traderMode = "429";
    vi.setSystemTime(Date.now() + 121_000);
    const late = await call(AUTH);
    expect(late.status).toBe(429);
  });

  it("an account that no longer exists clears the rows instead of serving the old ones", async () => {
    await call(AUTH);
    traderMode = "404";
    vi.setSystemTime(Date.now() + 20_000);
    const r = await call(AUTH);
    expect(r.body).toMatchObject({ ok: true, positions: [] });
    expect(r.body.stale).toBeUndefined();
  });
});

describe("wallet, RPC and network failures read as sentences", () => {
  const cases: [string, RegExp][] = [
    ["User rejected the request.", /^Signature cancelled in the wallet\. Nothing was sent\.$/],
    ["failed to send transaction: Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.", /out of devnet SOL for fees/],
    ["Transaction simulation failed: Error processing Instruction 2: insufficient lamports 2039280, need 5000000", /out of devnet SOL for fees/],
    ["Transaction simulation failed: Error processing Instruction 1: custom program error: 0x1", /^Not enough mUSDC in the wallet for this\.$/],
    ['429 Too Many Requests: {"jsonrpc":"2.0","error":{"code": 429}}', /rate-limiting/],
    ["503 Service Unavailable", /having trouble/],
    ["TypeError: Failed to fetch", /^Could not reach devnet\. Check the connection and tap again\.$/],
    ["TypeError: fetch failed", /Could not reach devnet/],
    ["TransactionExpiredBlockheightExceededError: Signature 5x has expired: block height exceeded.", /slow to confirm/],
  ];
  for (const [raw, want] of cases) {
    it(raw.slice(0, 60), () => expect(transportErrorCopy(raw)).toMatch(want));
  }

  it("an unrelated program error is not mistaken for the token program's 0x1", () => {
    expect(transportErrorCopy("custom program error: 0x1774")).toBeNull();
    expect(transportErrorCopy("custom program error: 0x10")).toBeNull();
  });

  it("an out-of-fees failure that also mentions a rate limit is reported as out of fees", () => {
    expect(transportErrorCopy("429 retry; insufficient funds for fee")).toMatch(/out of devnet SOL/);
  });

  it("anything unrecognised is left for the caller to show as it is", () => {
    expect(transportErrorCopy("Something new happened")).toBeNull();
    expect(transportErrorCopy("")).toBeNull();
  });
});

describe("only a real keeper state is accepted as state", () => {
  const good = {
    ok: true,
    configured: true,
    keeper: "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn",
    now: 1_796_324_000,
    lastTickTs: 1_796_323_998,
    markets: [],
    events: [],
    traction: { wallets: 0, policies: 0, coverUsd: 0, volumeUsd: 0, pools: 0 },
    maxPayoutUsdc: 500,
  };

  it("a normal state passes through untouched", () => {
    expect(asKeeperState(good)).toBe(good);
  });

  it("the 502 body of an unreachable keeper is not state (regression: it crashed the page)", () => {
    expect(asKeeperState({ ok: false, error: "keeper worker unreachable (fetch failed)" })).toBeNull();
    expect(asKeeperState({ ok: false, error: "keeper worker 503" })).toBeNull();
  });

  it("nothing else slips through either", () => {
    for (const body of [null, undefined, "", "Bad Gateway", 502, [], {}, { ...good, markets: undefined }, { ...good, events: "x" }, { ...good, traction: null }, { ...good, now: "soon" }]) {
      expect(asKeeperState(body)).toBeNull();
    }
  });
});

describe("a one-pool lookup answer (pools too old for the live list)", () => {
  const pool = {
    pda: "FDjQLVfY8Arm789q7qV4reYzNR6JjWjdJeUDMq2V8mfS",
    marketId: 177497264885085,
    name: "ABG:SOL:DN:69.1700:1796269983:D",
    symbol: "SOL",
    dir: "DN",
    strike: 69.17,
    endTs: 1_796_269_983,
    demo: true,
    createdAt: 1_796_269_658,
    minPx: null,
    maxPx: null,
    samples: 0,
    touch: null,
    resolved: { side: "yes", sig: "5wK4PqC2EnpK8nSK9rSUpsGQAynWkNFRHWJZn77LxbEKKMeXEHHJsw9oAZGy6dnBzTYfkvUvmXUPfLPhHVf4iZYq", ts: 1_796_269_987 },
  };

  it("a known pool comes through as it is, with the payout cap", () => {
    const reply = asPoolLookup({ ok: true, market: pool, now: 1_796_340_000, maxPayoutUsdc: 500 });
    expect(reply?.market).toBe(pool);
    expect(reply?.maxPayoutUsdc).toBe(500);
  });

  it("'the keeper does not know this pool' is an answer, not a failure", () => {
    expect(asPoolLookup({ ok: true, market: null })).toEqual({ market: null, maxPayoutUsdc: null });
  });

  it("an error body is not an answer: the page must not read it as 'unknown pool'", () => {
    for (const body of [
      { ok: false, error: "keeper worker unreachable (fetch failed)" },
      { ok: false, error: "Unknown pool." },
      { ok: false, error: "not found" },
      { ok: true },
      null,
      "Bad Gateway",
      [],
    ]) {
      expect(asPoolLookup(body)).toBeNull();
    }
  });

  it("a malformed pool is refused rather than rendered", () => {
    for (const broken of [
      { ...pool, pda: 42 },
      { ...pool, pda: "short" },
      { ...pool, strike: "69.17" },
      { ...pool, endTs: null },
      { ...pool, dir: "SIDEWAYS" },
      { ...pool, touch: "yes" },
      { ...pool, resolved: true },
      { ...pool, resolved: { side: "maybe", sig: null, ts: 1 } },
      { ...pool, touch: undefined },
    ]) {
      expect(asKeeperMarket(broken)).toBeNull();
      expect(asPoolLookup({ ok: true, market: broken })).toBeNull();
    }
    expect(asKeeperMarket(pool)).toBe(pool);
    expect(asKeeperMarket({ ...pool, resolved: null })).not.toBeNull();
  });
});

