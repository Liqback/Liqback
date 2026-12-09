/**
 * Block E: the kill switch (keeper/kill.ts) and the simulated-wick holder guard (keeper/wick-guard.ts).
 * U14: kill switch on ⇒ create and sell refused; resolve, claim and pull keep running (I14).
 *      (The tick itself, with the switch on, is exercised against a simulated chain in p6-replay.test.ts.)
 * The admin endpoint: token + IP allow-list + rate limit, on the real keeper HTTP server.
 * The daily loss stop: "book down X% in 24 h", at its boundary.
 * A3 (§1.4): the simulated wick refuses a pool where anyone but the requesting burner (and the keeper)
 * holds YES. The chain read itself (one call, one slot) is in wick-guard.test.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { DAY, hashIp, netKeyOf, toMicro, type Caller } from "../keeper/limits";
import { addBookSample, BOOK_SAMPLE_SECS, bookMicro, ipAllowed, KILL_MESSAGE, killAllows, lossStopTripped, type BookSample } from "../keeper/kill";
import { allowedOwners, WICK_SHARED_POOL, yesHeldByOthers } from "../keeper/wick-guard";

const NOW = 1_796_320_000;
const TOKEN = "t".repeat(40);

describe("U14: what the switch stops and what it never stops", () => {
  it("on: no create, no sale, no simulated wick", () => {
    for (const a of ["create", "sell", "sim-wick"] as const) {
      expect(killAllows(a, true), a).toBe(false);
      expect(killAllows(a, false), a).toBe(true);
    }
  });
  it("on: resolves, claims, recycling, pulls and fee grants keep running", () => {
    for (const a of ["resolve", "claim", "recycle", "pull", "gas"] as const) expect(killAllows(a, true), a).toBe(true);
  });
});

describe("the daily loss stop: book down X% in 24 h", () => {
  const s = (ago: number, usdc: number): BookSample => ({ ts: NOW - ago, micro: toMicro(usdc) });

  it("trips at exactly X% below the 24 h peak, not one micro-unit before", () => {
    expect(lossStopTripped([s(3600, 1000), s(0, 900)], NOW, 0.1)).toEqual({ peak: toMicro(1000), current: toMicro(900) });
    expect(lossStopTripped([s(3600, 1000), s(0, 900.000001)], NOW, 0.1)).toBeNull();
  });

  it("measures from the peak of the last 24 h (a slow bleed after a high counts), and forgets older samples", () => {
    expect(lossStopTripped([s(20 * 3600, 800), s(10 * 3600, 1000), s(5 * 3600, 950), s(0, 899)], NOW, 0.1)).not.toBeNull();
    expect(lossStopTripped([s(DAY + 60, 2000), s(3600, 1000), s(0, 950)], NOW, 0.1)).toBeNull();
  });

  it("is off without a percentage or a second sample", () => {
    expect(lossStopTripped([s(3600, 1000), s(0, 1)], NOW, null)).toBeNull();
    expect(lossStopTripped([s(0, 1)], NOW, 0.1)).toBeNull();
  });

  it("the book is free mUSDC plus the seed of every pool not recycled yet", () => {
    const markets = [{ seedUsdc: 100, residualsClaimed: false }, { seedUsdc: 50, residualsClaimed: true }, { residualsClaimed: undefined }];
    expect(bookMicro(250, markets, 5000)).toBe(toMicro(250 + 100 + 5000));
  });

  it("an adopted pool counts the seed its LP position records, an unread one the fallback, and one the keeper holds no shares in nothing", () => {
    // keeper/adopt.ts: held → seedUsdc from the position; read empty → none of the keeper's seed is in it.
    const held = { seedUsdc: 1000, keeperLp: { held: true, readAt: NOW } };
    const unread = {};
    const empty = { keeperLp: { held: false, readAt: NOW } };
    expect(bookMicro(250, [held, unread, empty], 5000)).toBe(toMicro(250 + 1000 + 5000));
    // Counted at the fallback, the empty pool would drop the book by a whole seed at its recycle: a false loss.
    expect(bookMicro(250, [empty], 5000)).toBe(toMicro(250));
  });

  it("a liquidity pull moves the book by nothing, and its result lands at the recycle", () => {
    const pull = (state: "pending" | "landed" | "none", redeemedUsdc: number | null) => ({
      state,
      reason: "touch" as const,
      requestedAt: NOW,
      landedAt: state === "pending" ? null : NOW,
      withdrawSig: null,
      redeemSig: null,
      redeemedUsdc,
      attempts: 1,
    });
    // Before: 1000 free, 400 seeded. The pull redeems 380 back into the free balance.
    const before = bookMicro(1000, [{ seedUsdc: 400 }], 5000);
    expect(bookMicro(1000, [{ seedUsdc: 400, pull: pull("pending", null) }], 5000)).toBe(before);
    expect(bookMicro(1000, [{ seedUsdc: 400, pull: pull("landed", null) }], 5000)).toBe(before); // pairs not redeemed yet
    expect(bookMicro(1380, [{ seedUsdc: 400, pull: pull("landed", 380) }], 5000)).toBe(before);
    expect(bookMicro(1000, [{ seedUsdc: 400, pull: pull("none", 0) }], 5000)).toBe(before);
    // The recycle claims 15 of winnings: the pool's result, 380 + 15 - 400 = -5, is what the book shows.
    expect(bookMicro(1395, [{ seedUsdc: 400, residualsClaimed: true, pull: pull("landed", 380) }], 5000)).toBe(before - toMicro(5));
  });

  it("keeps one sample per five minutes and none older than 24 h", () => {
    let book: BookSample[] = [];
    book = addBookSample(book, { ts: NOW, micro: 1 });
    book = addBookSample(book, { ts: NOW + BOOK_SAMPLE_SECS - 1, micro: 2 });
    expect(book).toHaveLength(1);
    book = addBookSample(book, { ts: NOW + BOOK_SAMPLE_SECS, micro: 3 });
    expect(book.map((b) => b.micro)).toEqual([1, 3]);
    book = addBookSample(book, { ts: NOW + DAY + 1, micro: 4 });
    expect(book.map((b) => b.micro)).toEqual([3, 4]);
  });
});

describe("the admin endpoint, in-process", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-kill-"));
  const allowed: Caller = { ipKey: hashIp("203.0.113.7"), operator: false };
  const stranger: Caller = { ipKey: hashIp("198.51.100.9"), operator: false };
  const saved = { ...process.env };

  const fresh = async (env: Record<string, string | undefined>) => {
    vi.resetModules();
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    Object.assign(process.env, { KEEPER_STORE_PATH: path.join(dir, `store-${Math.random()}.json`), KEEPER_SECRET_KEY: "", PROFILE: "" }, env);
    return import("../keeper/kill");
  };
  beforeEach(() => {
    for (const k of ["KEEPER_ADMIN_TOKEN", "ADMIN_IP_ALLOWLIST", "ADMIN_KILL"]) delete process.env[k];
  });
  afterAll(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses everything when no allow-list or no token is configured", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: TOKEN });
    expect(k.adminKill({ caller: allowed, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: false, status: 403 });
    delete process.env.KEEPER_ADMIN_TOKEN;
    const k2 = await fresh({ ADMIN_IP_ALLOWLIST: "203.0.113.7" });
    expect(k2.adminKill({ caller: allowed, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: false, status: 403 });
    expect(k2.killState().on).toBe(false);
  });

  it("needs an allow-listed address and the token; then on, then off (re-armed)", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "203.0.113.7,2001:db8::1" });
    expect(k.adminKill({ caller: stranger, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: false, status: 403 });
    expect(k.adminKill({ caller: allowed, token: "wrong", on: true, now: NOW })).toMatchObject({ ok: false, status: 401 });
    expect(k.killState().on).toBe(false);

    const on = k.adminKill({ caller: allowed, token: TOKEN, on: true, reason: "drill", now: NOW });
    expect(on).toMatchObject({ ok: true, kill: { on: true, source: "admin", reason: "drill", sinceTs: NOW, pullWired: k.PULL_WIRED } });
    expect(k.killActive()).toBe(true);

    // It is kept in the store: a restart (store re-read from disk) still has it on.
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    expect(k.killActive()).toBe(true);

    const off = k.adminKill({ caller: allowed, token: TOKEN, on: false, now: NOW + 5 });
    expect(off).toMatchObject({ ok: true, kill: { on: false, source: null } });
  });

  it("counts an allow-listed caller's attempts before the token is checked: the eleventh in a minute waits", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "203.0.113.7,2001:db8::1" });
    for (let i = 0; i < 10; i++) expect(k.adminKill({ caller: allowed, token: "guess", on: true, now: NOW })).toMatchObject({ status: 401 });
    expect(k.adminKill({ caller: allowed, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: false, status: 429 });
    // Another allow-listed caller is not held up by the first.
    const other: Caller = { ipKey: hashIp("2001:db8::1"), operator: false, netKey: netKeyOf("2001:db8::1") };
    expect(k.adminKill({ caller: other, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: true });
  });

  it("refuses a stranger before the limit, and records nothing for it (SECURITY_REVIEW M4)", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "203.0.113.7" });
    for (let i = 0; i < 50; i++) {
      const s: Caller = { ipKey: hashIp(`198.51.100.${i}`), operator: false, netKey: netKeyOf(`198.51.100.${i}`) };
      expect(k.adminKill({ caller: s, token: "guess", on: true, now: NOW })).toMatchObject({ ok: false, status: 403 });
    }
    // Fifty strangers in a minute: never a 429, and the stored rate log holds none of them.
    expect(k.adminKill({ caller: stranger, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: false, status: 403 });
    const rate = (globalThis as { __airbagStore?: { data: { rate?: Record<string, number[]> } } }).__airbagStore?.data.rate ?? {};
    expect(Object.keys(rate).filter((key) => key.startsWith("admin:"))).toEqual([]);
    // The allow-listed caller still gets in.
    expect(k.adminKill({ caller: allowed, token: TOKEN, on: true, now: NOW })).toMatchObject({ ok: true });
  });

  it("refuses everything, and records nothing, when the endpoint is not configured", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: "", ADMIN_IP_ALLOWLIST: "" });
    for (let i = 0; i < 20; i++) expect(k.adminKill({ caller: allowed, token: TOKEN, on: true, now: NOW })).toMatchObject({ status: 403 });
    const rate = (globalThis as { __airbagStore?: { data: { rate?: Record<string, number[]> } } }).__airbagStore?.data.rate ?? {};
    expect(Object.keys(rate).filter((key) => key.startsWith("admin:"))).toEqual([]);
  });

  it("ADMIN_KILL holds the switch on: the endpoint cannot turn it off", async () => {
    const k = await fresh({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "203.0.113.7", ADMIN_KILL: "1" });
    expect(k.killState()).toMatchObject({ on: true, source: "env" });
    expect(k.adminKill({ caller: allowed, token: TOKEN, on: false, now: NOW })).toMatchObject({ ok: false, status: 409 });
    expect(k.killActive()).toBe(true);
  });

  it("matches the allow-list by hashed address only", () => {
    expect(ipAllowed(allowed, ["203.0.113.7"])).toBe(true);
    expect(ipAllowed(allowed, ["203.0.113.70", "not-an-ip"])).toBe(false);
  });
});

describe("the admin endpoint and the switch, on the real keeper HTTP server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-kill-http-"));
  const children: ChildProcess[] = [];

  async function startKeeper(env: Record<string, string>): Promise<string> {
    const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
    const child = spawn(process.execPath, [tsx, "tests/support/keeper-http.ts"], {
      env: {
        ...process.env,
        KEEPER_STORE_PATH: path.join(dir, `store-${children.length}.json`),
        KEEPER_SECRET_KEY: "",
        KEEPER_PROXY_SECRET: "",
        KEEPER_TICK_SECRET: "",
        NEXT_PUBLIC_SOLANA_CLUSTER: "devnet",
        PROFILE: "",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    return new Promise<string>((resolve, reject) => {
      let out = "";
      const timer = setTimeout(() => reject(new Error(`keeper did not start: ${out}`)), 90_000);
      child.stdout!.on("data", (d: Buffer) => {
        out += d.toString();
        const m = /PORT (\d+)/.exec(out);
        if (m) {
          clearTimeout(timer);
          resolve(`http://127.0.0.1:${m[1]}`);
        }
      });
      child.stderr!.on("data", (d: Buffer) => (out += d.toString()));
      child.on("exit", (code) => reject(new Error(`keeper exited ${code}: ${out}`)));
    });
  }
  const post = async (base: string, p: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const MARKET = { symbol: "SOL", side: "long", liqPrice: 150, duration: "5m", demo: true };
  const POOL = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";

  let base = "";
  beforeAll(async () => {
    // Loopback reaches the keeper as one of these, depending on the platform.
    base = await startKeeper({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "127.0.0.1,::1,::ffff:127.0.0.1" });
  }, 120_000);
  afterAll(() => {
    for (const c of children) c.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("POST /admin/kill: 400 for a malformed body, 401 without the token", async () => {
    expect((await post(base, "/admin/kill", { on: "yes" }, { "x-admin-token": TOKEN })).status).toBe(400);
    expect((await post(base, "/admin/kill", { on: true })).status).toBe(401);
    expect((await post(base, "/admin/kill", { on: true }, { "x-admin-token": "nope" })).status).toBe(401);
  });

  it("U14 over HTTP: on ⇒ the cover lookup and the sale are paused (before any network call), the wick is refused, /state says so", async () => {
    const on = await post(base, "/admin/kill", { on: true, reason: "weekly drill" }, { "x-admin-token": TOKEN });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ ok: true, kill: { on: true, source: "admin", reason: "weekly drill" } });

    for (const body of [MARKET, { ...MARKET, findOnly: true }]) {
      const r = await post(base, "/market", body);
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: false, code: "paused", error: KILL_MESSAGE });
    }
    const wick = await post(base, "/sim/wick", { market: POOL });
    expect(wick.status).toBe(503);
    expect(wick.json.error).toBe(KILL_MESSAGE);

    const state = (await (await fetch(`${base}/state`)).json()) as { killSwitch?: { on: boolean; source: string }; profile?: string };
    expect(state.killSwitch).toMatchObject({ on: true, source: "admin" });
    expect(state.profile).toBe("devnet");

    // The keeper's own pass still runs (it has no key here, so it reports that rather than resolving).
    const tick = await post(base, "/tick", {});
    expect(tick.json).toMatchObject({ ok: false, error: "KEEPER_SECRET_KEY is not configured" });

    const off = await post(base, "/admin/kill", { on: false }, { "x-admin-token": TOKEN });
    expect(off.json).toMatchObject({ ok: true, kill: { on: false } });
    const after = (await (await fetch(`${base}/state`)).json()) as { killSwitch?: { on: boolean } };
    expect(after.killSwitch?.on).toBe(false);
  });

  it("from an address that is not allow-listed: 403 even with the token", async () => {
    const other = await startKeeper({ KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "203.0.113.7" });
    const r = await post(other, "/admin/kill", { on: true }, { "x-admin-token": TOKEN });
    expect(r.status).toBe(403);
  }, 120_000);

  it("ADMIN_KILL=1: paused from the first request, and the endpoint cannot turn it off", async () => {
    const held = await startKeeper({ ADMIN_KILL: "1", KEEPER_ADMIN_TOKEN: TOKEN, ADMIN_IP_ALLOWLIST: "127.0.0.1,::1,::ffff:127.0.0.1" });
    expect((await post(held, "/market", MARKET)).json).toMatchObject({ code: "paused" });
    const off = await post(held, "/admin/kill", { on: false }, { "x-admin-token": TOKEN });
    expect(off.status).toBe(409);
  }, 120_000);
});

describe("A3: the simulated wick fires only for a pool nobody else holds YES in", () => {
  const burner = Keypair.generate().publicKey.toBase58();
  const keeper = Keypair.generate().publicKey.toBase58();
  // A program-owned account (the pool's own): an off-curve address.
  const vaultOwner = PublicKey.findProgramAddressSync([Buffer.from("vault")], new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"))[0].toBase58();
  // What the chain shows of a pool's YES: the mint's supply, and the requester's and the keeper's balances.
  const others = (supply: bigint, held: { requester: string | null; burner?: bigint; keeper?: bigint }) => {
    const allowed = allowedOwners({ requester: held.requester, keeper }).map((k) => k.toBase58());
    return yesHeldByOthers(
      supply,
      allowed.map((o) => (o === burner ? (held.burner ?? 0n) : o === keeper ? (held.keeper ?? 0n) : 0n)),
    );
  };

  it("the requesting burner alone (with the keeper) may wick", () => {
    expect(others(5_000_001n, { requester: burner, burner: 5_000_000n, keeper: 1n })).toBe(0n);
    expect(others(5_000_000n, { requester: burner, burner: 5_000_000n })).toBe(0n);
    expect(others(0n, { requester: burner })).toBe(0n);
  });

  it("YES anywhere else refuses it, however small: another wallet, a program account, a second account of the burner's", () => {
    // The supply is everything held: 1 µ outside the burner's and the keeper's accounts, wherever it is.
    expect(others(5_000_002n, { requester: burner, burner: 5_000_000n, keeper: 1n })).toBe(1n);
  });

  it("a request that names no wallet, or names something that is not a wallet, counts only the keeper's", () => {
    expect(others(1n, { requester: null, burner: 1n })).toBe(1n);
    expect(others(1n, { requester: "not a key", burner: 1n })).toBe(1n);
    expect(allowedOwners({ requester: vaultOwner, keeper }).map((k) => k.toBase58())).toEqual([keeper]);
  });

  it("the keeper asking for itself is counted once, never twice", () => {
    expect(allowedOwners({ requester: keeper, keeper })).toHaveLength(1);
    expect(yesHeldByOthers(10n, [4n])).toBe(6n);
  });

  it("the refusal is plain and says what to do", () => {
    expect(WICK_SHARED_POOL).toMatch(/^Someone else also holds cover in this demo pool/);
    expect(WICK_SHARED_POOL).toMatch(/Open a fresh demo position/);
  });
});
