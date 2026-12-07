/**
 * P0-1: the keeper's spending endpoints are locked down. One test per limit and per validation
 * rule, a 100-call burst against the pool limits, and the HTTP edges (413, 400, Retry-After).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEMO_MAX_OPEN_POOLS,
  DEMO_POOL_LIMITS,
  demoOpenRefusal,
  firstBreach,
  forgetEvent,
  GLOBAL_SEED_CAP_FRAC,
  hashIp,
  HOUR,
  identifyCaller,
  isIpLiteral,
  isLoopback,
  KEEPER_MIN_SOL,
  MINUTE,
  netKeyOf,
  OPERATOR,
  POOL_LIMITS,
  poolLimits,
  pruneRateLog,
  recordEvent,
  secretMatches,
  seedCapAllows,
  SIM_PER_IP_PER_MINUTE,
  simLimits,
  TICK_COALESCE_SECS,
  TICK_PER_IP_PER_MINUTE,
  tickLimits,
  waitWords,
  type Caller,
  type RateLog,
} from "../keeper/limits";
import { redactError } from "../keeper/public";
import { coverMarketSchema, gasSchema, MAX_BODY_BYTES, simWickSchema } from "../src/lib/server/schemas";
import { callerFromRequest, clientIp, jsonAnswer, readJsonBody } from "../src/lib/server/request";
import { strikeInBand, STRIKE_BAND_MAX, STRIKE_BAND_MIN } from "../src/lib/engine/strikes";

const NOW = 1_796_320_000;
const ADDR = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const ip = (n: number): Caller => ({ ipKey: hashIp(`203.0.113.${n}`), operator: false });

/** Try to open one pool now for `caller`: true when the limits let it through (and count it). */
function tryPool(log: RateLog, caller: Caller, now: number): boolean {
  const limits = poolLimits(caller);
  if (firstBreach(log, limits, now)) return false;
  recordEvent(log, limits, now);
  return true;
}

describe("pool-creation limits (persistent, per IP and global)", () => {
  it("the numbers are the round's: 5/min and 6/hr per IP, 12/hr globally, and no more than 5 in any minute", () => {
    expect(POOL_LIMITS).toEqual({ perIpPerMinute: 5, perIpPerHour: 6, globalPerMinute: 5, globalPerHour: 12 });
    expect(KEEPER_MIN_SOL).toBe(1);
  });

  it("burst: 100 calls from one IP inside a minute open at most 5 pools", () => {
    const log: RateLog = {};
    let opened = 0;
    for (let i = 0; i < 100; i++) if (tryPool(log, ip(1), NOW + Math.floor(i / 2))) opened++;
    expect(opened).toBe(5);
  });

  it("per IP per hour: a sixth pool an hour is allowed, a seventh is not, and the wait is exact", () => {
    const log: RateLog = {};
    let opened = 0;
    // One attempt every 2 minutes for an hour: the per-minute cap never bites.
    for (let t = 0; t < HOUR; t += 120) if (tryPool(log, ip(2), NOW + t)) opened++;
    expect(opened).toBe(6);
    const breach = firstBreach(log, poolLimits(ip(2)), NOW + 3000);
    expect(breach?.limit.key).toMatch(/^pool:ip:.*:h$/);
    // The first pool went in at NOW; it leaves the hour at NOW + 3600.
    expect(breach?.retryAfter).toBe(600);
  });

  it("globally: 100 different IPs over an hour open at most 12 pools, at most 5 in any minute", () => {
    const log: RateLog = {};
    const times: number[] = [];
    for (let i = 0; i < 100; i++) {
      const t = NOW + i * 36;
      if (tryPool(log, ip(100 + i), t)) times.push(t);
    }
    expect(times.length).toBe(12);
    // A burst from many IPs at once is held to the global per-minute cap.
    const burst: RateLog = {};
    let inMinute = 0;
    for (let i = 0; i < 100; i++) if (tryPool(burst, ip(300 + i), NOW + (i % 60))) inMinute++;
    expect(inMinute).toBe(5);
  });

  it("the operator's own test server is held to the global per-minute cap only, and does not use up visitors' hour", () => {
    expect(poolLimits(OPERATOR).map((l) => l.key)).toEqual(["pool:all:m"]);
    const log: RateLog = {};
    let opened = 0;
    let visitors = 0;
    // One hour, one timeline: a browser test run opens a pool every 70 s, and a new visitor asks every 150 s.
    for (let t = 0; t < HOUR; t += 10) {
      if (t % 70 === 0 && tryPool(log, OPERATOR, NOW + t)) opened++;
      if (t % 150 === 0 && tryPool(log, ip(500 + t), NOW + t)) visitors++;
    }
    expect(opened).toBe(52);
    // Visitors still get their full 12 that hour.
    expect(visitors).toBe(12);
    // And a burst from the operator is still 5 a minute.
    const burst: RateLog = {};
    let inMinute = 0;
    for (let i = 0; i < 20; i++) if (tryPool(burst, OPERATOR, NOW + i)) inMinute++;
    expect(inMinute).toBe(5);
  });

  it("a pool that failed to open hands its slot back", () => {
    const log: RateLog = {};
    const limits = poolLimits(ip(3));
    for (let i = 0; i < 5; i++) recordEvent(log, limits, NOW);
    expect(firstBreach(log, limits, NOW)).not.toBeNull();
    forgetEvent(log, limits, NOW);
    expect(firstBreach(log, limits, NOW)).toBeNull();
  });

  it("the stored log keeps a day, and drops garbage and timestamps from the future", () => {
    const log = pruneRateLog({ a: [NOW - 10, NOW - 90_000, Number.NaN, NOW + 3600], b: "x" as unknown as number[] }, NOW);
    expect(log).toEqual({ a: [NOW - 10] });
  });

  it("refusal waits read as words", () => {
    expect(waitWords(1)).toBe("about 1 second");
    expect(waitWords(40)).toBe("about 40 seconds");
    expect(waitWords(600)).toBe("about 10 minutes");
    expect(waitWords(20_000)).toBe("about 6 hours");
  });
});

describe("sandbox pools have their own caps (BUILD_REVIEW 02671a5 §3.1 item 7)", () => {
  /** Try to open one pool now: true when the limits for that kind let it through (and count it). */
  const tryKind = (log: RateLog, caller: Caller, now: number, demo: boolean): boolean => {
    const limits = poolLimits(caller, demo);
    if (firstBreach(log, limits, now)) return false;
    recordEvent(log, limits, now);
    return true;
  };

  it("the numbers: 3/min and 6/hr per IP, 3/min and 10/hr globally, 6 open at once; the live numbers are unchanged", () => {
    expect(DEMO_POOL_LIMITS).toEqual({ perIpPerMinute: 3, perIpPerHour: 6, globalPerMinute: 3, globalPerHour: 10 });
    expect(DEMO_MAX_OPEN_POOLS).toBe(6);
    expect(POOL_LIMITS).toEqual({ perIpPerMinute: 5, perIpPerHour: 6, globalPerMinute: 5, globalPerHour: 12 });
    // A live pool's buckets are exactly what they were; a sandbox pool's share none of them.
    expect(poolLimits(ip(1), false)).toEqual(poolLimits(ip(1)));
    const live = new Set(poolLimits(ip(1)).map((l) => l.key));
    expect(poolLimits(ip(1), true).every((l) => !live.has(l.key))).toBe(true);
  });

  it("a griefer on rotating IPs uses up the sandbox hour and nothing of the live one", () => {
    const log: RateLog = {};
    let sandbox = 0;
    for (let i = 0; i < 100; i++) if (tryKind(log, ip(600 + i), NOW + i * 36, true)) sandbox++;
    expect(sandbox).toBe(DEMO_POOL_LIMITS.globalPerHour);
    // In that same hour, visitors still open their full 12 live pools.
    let live = 0;
    for (let i = 0; i < 100; i++) if (tryKind(log, ip(800 + i), NOW + i * 36, false)) live++;
    expect(live).toBe(POOL_LIMITS.globalPerHour);
  });

  it("and the other way round: a full live hour leaves the sandbox hour untouched", () => {
    const log: RateLog = {};
    for (let i = 0; i < 100; i++) tryKind(log, ip(900 + i), NOW + i * 36, false);
    let sandbox = 0;
    for (let i = 0; i < 100; i++) if (tryKind(log, ip(1100 + i), NOW + i * 36, true)) sandbox++;
    expect(sandbox).toBe(DEMO_POOL_LIMITS.globalPerHour);
  });

  it("per IP: a burst opens 3 in a minute, and 6 in an hour", () => {
    const burst: RateLog = {};
    let inMinute = 0;
    for (let i = 0; i < 100; i++) if (tryKind(burst, ip(7), NOW + Math.floor(i / 2), true)) inMinute++;
    expect(inMinute).toBe(3);
    const hour: RateLog = {};
    let opened = 0;
    for (let t = 0; t < HOUR; t += 120) if (tryKind(hour, ip(8), NOW + t, true)) opened++;
    expect(opened).toBe(6);
    expect(firstBreach(hour, poolLimits(ip(8), true), NOW + 3000)?.limit.key).toMatch(/^pool:demo:ip:.*:h$/);
    // Many IPs at once are held to the sandbox's global per-minute cap.
    const many: RateLog = {};
    let all = 0;
    for (let i = 0; i < 50; i++) if (tryKind(many, ip(1300 + i), NOW + (i % 60), true)) all++;
    expect(all).toBe(3);
  });

  it("the operator's test server keeps its one rule, sandbox or live: the global per-minute cap", () => {
    expect(poolLimits(OPERATOR, true)).toEqual(poolLimits(OPERATOR));
    expect(poolLimits(OPERATOR, true).map((l) => l.key)).toEqual(["pool:all:m"]);
  });

  it("a visitor finds no new sandbox pool past 6 open; the operator's server is exempt", () => {
    expect(demoOpenRefusal(ip(9), DEMO_MAX_OPEN_POOLS - 1)).toBeNull();
    expect(demoOpenRefusal(ip(9), DEMO_MAX_OPEN_POOLS)).toMatch(/^Too many sandbox pools are open right now\. Try again in a minute\.$/);
    expect(demoOpenRefusal(ip(9), 40)).not.toBeNull();
    expect(demoOpenRefusal(OPERATOR, 40)).toBeNull();
  });

  it("a sandbox pool that failed to open hands its slot back", () => {
    const log: RateLog = {};
    const limits = poolLimits(ip(10), true);
    for (let i = 0; i < 3; i++) recordEvent(log, limits, NOW);
    expect(firstBreach(log, limits, NOW)).not.toBeNull();
    forgetEvent(log, limits, NOW);
    expect(firstBreach(log, limits, NOW)).toBeNull();
  });
});

describe("other endpoint limits", () => {
  it("/sim/wick: 10 a minute per IP", () => {
    expect(SIM_PER_IP_PER_MINUTE).toBe(10);
    const log: RateLog = {};
    let ok = 0;
    for (let i = 0; i < 30; i++) {
      const l = simLimits(ip(4));
      if (!firstBreach(log, l, NOW)) {
        recordEvent(log, l, NOW);
        ok++;
      }
    }
    expect(ok).toBe(10);
    expect(firstBreach(log, simLimits(ip(4)), NOW + MINUTE)).toBeNull();
  });

  it("/tick: passes coalesce to 2 s, and 30 a minute per IP", () => {
    expect(TICK_COALESCE_SECS).toBe(2);
    expect(TICK_PER_IP_PER_MINUTE).toBe(30);
    const log: RateLog = {};
    let ok = 0;
    for (let i = 0; i < 50; i++) {
      const l = tickLimits(ip(5));
      if (!firstBreach(log, l, NOW)) {
        recordEvent(log, l, NOW);
        ok++;
      }
    }
    expect(ok).toBe(30);
    expect(tickLimits(OPERATOR)).toEqual([]);
  });

  it("the global seed cap: open seed plus a new seed stays within 80% of the keeper's mUSDC", () => {
    expect(GLOBAL_SEED_CAP_FRAC).toBe(0.8);
    expect(seedCapAllows({ freeUsdc: 46_000, seededOpenUsdc: 10_000, newSeedUsdc: 5000 })).toBe(true);
    // 40k seeded, 10k free: 45k would be 90% of 50k.
    expect(seedCapAllows({ freeUsdc: 10_000, seededOpenUsdc: 40_000, newSeedUsdc: 5000 })).toBe(false);
    expect(seedCapAllows({ freeUsdc: 10_000, seededOpenUsdc: 0, newSeedUsdc: 0 })).toBe(false);
  });
});

describe("who is calling", () => {
  const SECRET = "s3cret-proxy-value-0123456789abcdef";

  it("the forwarded IP is believed only with the proxy secret", () => {
    const viaSite = identifyCaller({ proxySecret: SECRET, presentedSecret: SECRET, forwardedIp: "198.51.100.7", directIp: "34.1.2.3" });
    expect(viaSite).toEqual({ ipKey: hashIp("198.51.100.7"), operator: false, netKey: netKeyOf("198.51.100.7") });
    const forged = identifyCaller({ proxySecret: SECRET, presentedSecret: "wrong", forwardedIp: "198.51.100.7", directIp: "34.1.2.3" });
    expect(forged.ipKey).toBe(hashIp("34.1.2.3"));
    // No secret configured: nothing forwarded is believed.
    const unset = identifyCaller({ proxySecret: "", presentedSecret: "", forwardedIp: "198.51.100.7", directIp: "34.1.2.3" });
    expect(unset.ipKey).toBe(hashIp("34.1.2.3"));
  });

  it("only a secret-bearing loopback caller is the operator; a direct loopback or a junk header is not", () => {
    expect(identifyCaller({ proxySecret: SECRET, presentedSecret: SECRET, forwardedIp: "::1", directIp: "1.1.1.1" }).operator).toBe(true);
    expect(identifyCaller({ proxySecret: SECRET, presentedSecret: SECRET, forwardedIp: "127.0.0.1", directIp: "1.1.1.1" }).operator).toBe(true);
    expect(identifyCaller({ proxySecret: SECRET, presentedSecret: null, forwardedIp: "127.0.0.1", directIp: "127.0.0.1" }).operator).toBe(false);
    const junk = identifyCaller({ proxySecret: SECRET, presentedSecret: SECRET, forwardedIp: "<script>", directIp: "1.1.1.1" });
    expect(junk).toEqual({ ipKey: hashIp("1.1.1.1"), operator: false, netKey: netKeyOf("1.1.1.1") });
  });

  it("IPs are stored only as hashes", () => {
    expect(hashIp("198.51.100.7")).toMatch(/^[0-9a-f]{20}$/);
    expect(hashIp("198.51.100.7")).not.toContain("198");
    expect(isIpLiteral("2001:db8::1")).toBe(true);
    expect(isIpLiteral("localhost")).toBe(false);
    expect(isLoopback("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopback("10.0.0.1")).toBe(false);
  });

  it("secrets compare in constant time and never match when none is configured", () => {
    expect(secretMatches("abc", "abc")).toBe(true);
    expect(secretMatches("abd", "abc")).toBe(false);
    expect(secretMatches("abcd", "abc")).toBe(false);
    expect(secretMatches("", "")).toBe(false);
    expect(secretMatches(undefined, "abc")).toBe(false);
  });

  it("the site reads the visitor IP from the platform headers; a bare local request is loopback", () => {
    const viaVercel = new Request("http://x/api", { headers: { "x-real-ip": "198.51.100.9", "x-forwarded-for": "198.51.100.9, 10.0.0.1" } });
    expect(clientIp(viaVercel)).toBe("198.51.100.9");
    expect(clientIp(new Request("http://x/api", { headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" } }))).toBe("203.0.113.5");
    const local = new Request("http://x/api");
    expect(clientIp(local)).toBe("127.0.0.1");
    expect(callerFromRequest(local).operator).toBe(true);
    expect(callerFromRequest(viaVercel).operator).toBe(false);
  });
});

describe("request validation", () => {
  const base = { symbol: "SOL", side: "long", liqPrice: 50, duration: "5m" };

  it("rejects NaN, zero and negative liquidation prices", () => {
    for (const liqPrice of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(coverMarketSchema.safeParse({ ...base, liqPrice }).success, String(liqPrice)).toBe(false);
    }
    expect(coverMarketSchema.safeParse(base).success).toBe(true);
  });

  it("rejects an unknown symbol, side or duration", () => {
    expect(coverMarketSchema.safeParse({ ...base, symbol: "DOGE" }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...base, side: "up" }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...base, duration: "2m" }).success).toBe(false);
  });

  it("a price-move trigger must be one of the offered 1, 2, 3, 5, 8%", () => {
    for (const movePct of [1, 2, 3, 5, 8]) expect(coverMarketSchema.safeParse({ ...base, liqPrice: null, movePct }).success).toBe(true);
    for (const movePct of [0, 0.25, 4, 20, -3]) expect(coverMarketSchema.safeParse({ ...base, liqPrice: null, movePct }).success, String(movePct)).toBe(false);
    expect(coverMarketSchema.safeParse({ ...base, liqPrice: null }).success).toBe(false);
  });

  it("forged strike, collateral and quote fields are dropped, never read", () => {
    const r = coverMarketSchema.safeParse({ ...base, strike: 1, collateral: 1e9, collateralUsd: 1e9, premiumUsdc: 0.01, payoutUsdc: 1e6 });
    expect(r.success).toBe(true);
    expect(Object.keys(r.data!).sort()).toEqual(["demo", "duration", "liqPrice", "side", "symbol"]);
  });

  it("addresses must be base58: the Phoenix authority, the wick's pool and the gas wallet", () => {
    expect(coverMarketSchema.safeParse({ ...base, authority: ADDR }).success).toBe(true);
    expect(coverMarketSchema.safeParse({ ...base, authority: "0OIl".repeat(10) }).success).toBe(false);
    expect(simWickSchema.safeParse({ market: ADDR }).success).toBe(true);
    expect(simWickSchema.safeParse({ market: "x".repeat(40) + "!" }).success).toBe(false);
    expect(gasSchema.safeParse({ wallet: ADDR }).success).toBe(true);
    expect(gasSchema.safeParse({ wallet: "../../etc/passwd/aaaaaaaaaaaaaaaaaaaaaaaa" }).success).toBe(false);
  });

  it("a new pool's strike must be on the grid, on the paying side and inside the band", () => {
    expect(STRIKE_BAND_MIN).toBe(0.002);
    expect(STRIKE_BAND_MAX).toBeCloseTo(0.155, 6);
    expect(strikeInBand("SOL", "long", 100, 97)).toBe(true);
    expect(strikeInBand("SOL", "long", 100, 103)).toBe(false); // wrong side for a long
    expect(strikeInBand("SOL", "short", 100, 103)).toBe(true);
    expect(strikeInBand("SOL", "long", 100, 99.95)).toBe(false); // 0.05%: too close
    expect(strikeInBand("SOL", "long", 100, 80)).toBe(false); // 20%: too far
    expect(strikeInBand("SOL", "long", 100, 97.005)).toBe(false); // off the 0.01 grid
    expect(strikeInBand("BTC", "long", 40_000, 39_000)).toBe(true);
    expect(strikeInBand("BTC", "long", 40_000, 39_000.5)).toBe(false);
  });

  it("bodies over 4 KB are refused with 413 before they are parsed", async () => {
    expect(MAX_BODY_BYTES).toBe(4096);
    const big = JSON.stringify({ ...base, pad: "x".repeat(5000) });
    const r = await readJsonBody(new Request("http://x/api", { method: "POST", body: big }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.res.status).toBe(413);
    const fine = await readJsonBody(new Request("http://x/api", { method: "POST", body: JSON.stringify(base) }));
    expect(fine).toEqual({ ok: true, json: base });
    const junk = await readJsonBody(new Request("http://x/api", { method: "POST", body: "{not json" }));
    expect(junk).toEqual({ ok: true, json: null });
  });

  it("a refusal that says how long to wait also sends Retry-After", () => {
    const res = jsonAnswer({ ok: false, code: "busy", error: "x", retryAfter: 41.2 }, 429);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(jsonAnswer({ ok: true }, 200).headers.get("retry-after")).toBeNull();
  });

  it("error text sent to a browser never carries a URL or a key", () => {
    const msg = redactError("request to https://devnet.example-rpc.com/?api-key=abc123 failed, api_key=zzz token: t0k");
    expect(msg).not.toMatch(/https?:|abc123|zzz|t0k/);
    expect(msg).toContain("[url]");
  });
});

describe("keeper HTTP edges (the real server, under tsx as in production)", () => {
  let base = "";
  let child: ChildProcess | null = null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-limits-"));

  beforeAll(async () => {
    const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
    child = spawn(process.execPath, [tsx, "tests/support/keeper-http.ts"], {
      env: {
        ...process.env,
        KEEPER_STORE_PATH: path.join(dir, "store.json"),
        KEEPER_SECRET_KEY: "",
        KEEPER_PROXY_SECRET: "",
        KEEPER_TICK_SECRET: "",
        NEXT_PUBLIC_SOLANA_CLUSTER: "devnet",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    base = await new Promise<string>((resolve, reject) => {
      let out = "";
      const timer = setTimeout(() => reject(new Error(`keeper did not start: ${out}`)), 90_000);
      child!.stdout!.on("data", (d: Buffer) => {
        out += d.toString();
        const m = /PORT (\d+)/.exec(out);
        if (m) {
          clearTimeout(timer);
          resolve(`http://127.0.0.1:${m[1]}`);
        }
      });
      child!.stderr!.on("data", (d: Buffer) => (out += d.toString()));
      child!.on("exit", (code) => reject(new Error(`keeper exited ${code}: ${out}`)));
    });
  }, 120_000);
  afterAll(() => {
    child?.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("413 for a body over 4 KB on every POST that reads one", async () => {
    for (const p of ["/market", "/gas", "/sim/wick"]) {
      const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pad: "x".repeat(5000) }) });
      expect(r.status, p).toBe(413);
      expect(await r.json()).toEqual({ ok: false, error: "Request body too large." });
    }
  });

  it("400 for a forged or malformed body, with no detail echoed back", async () => {
    const bad = [
      ["/market", { symbol: "SOL", side: "long", liqPrice: -5, duration: "5m" }],
      ["/market", { symbol: "SOL", side: "long", movePct: 4, duration: "5m" }],
      ["/gas", { wallet: "not-a-wallet" }],
      ["/sim/wick", { market: "nope" }],
    ] as const;
    for (const [p, body] of bad) {
      const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(r.status, p).toBe(400);
      const json = (await r.json()) as { error: string };
      expect(json.error).toBe("Invalid request.");
    }
  });

  it("POST /tick shares a pass that just ended instead of starting another", async () => {
    const first = (await (await fetch(`${base}/tick`, { method: "POST" })).json()) as { coalesced?: boolean };
    expect(first.coalesced).toBeUndefined();
    const again = (await (await fetch(`${base}/tick`, { method: "POST" })).json()) as { coalesced?: boolean };
    expect(again.coalesced).toBe(true);
  });

  it("GET /live is liveness only: the tick age, never the alerts, and 503 exactly when not ok", async () => {
    const r = await fetch(`${base}/live`);
    const body = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["lastTickAgeSecs", "ok"]);
    expect(typeof body.ok).toBe("boolean");
    expect(r.status).toBe(body.ok ? 200 : 503);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});
