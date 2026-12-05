/**
 * U16 / I8: one keeper ticks at a time. The lease is a file next to the keeper's store (on Fly, the volume),
 * holder id plus expiry, refreshed every tick. A keeper without it does nothing on a tick. The Next.js
 * in-process fallback never ticks when a worker is configured, nor on a Vercel preview.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@keeper/env", async () => {
  const fsm = await import("node:fs");
  const osm = await import("node:os");
  const path = await import("node:path");
  const { Keypair } = await import("@solana/web3.js");
  const dir = fsm.mkdtempSync(path.join(osm.tmpdir(), "airbag-lease-"));
  const env = {
    phoenixUrl: "https://phoenix.test",
    programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
    storePath: path.join(dir, "keeper-store.json"),
    pollMs: 2000,
    // A fixed throwaway key: every chain call below is refused, nothing is signed or sent.
    keypair: Keypair.fromSeed(new Uint8Array(32).fill(5)),
    demoSimEnabled: true,
    autoFaucet: false,
    seedUsdc: 5000,
    maxOpenMarkets: 16,
    tractionExclude: [],
  };
  return { keeperEnv: () => env };
});

// The SDK's CommonJS entry does not load under vitest; nothing here reaches a transaction anyway.
vi.mock("@pm-amm/sdk", () => ({ mapAnchorError: () => null }));

vi.mock("@keeper/chain", () => {
  // Async like the real reads: a refusal is a rejected promise, which the keeper catches as a failed read.
  const refuse = (name: string) => async () => {
    net.calls.push(name);
    throw new Error(`network refused in this test (${name})`);
  };
  return {
    chain: () => {
      net.calls.push("chain");
      throw new Error("network refused in this test (chain)");
    },
    withRpc: refuse("withRpc"),
    fetchKeeperMarkets: vi.fn(async () => {
      net.calls.push("fetchKeeperMarkets");
      return [];
    }),
    fetchMarketsBatch: refuse("fetchMarketsBatch"),
    keeperBalances: refuse("keeperBalances"),
    keeperPubkey: () => null,
    rotateRpc: () => undefined,
    cuIx: () => ({}),
    memoIx: () => ({}),
    referenceIx: () => ({}),
    sleep: async () => undefined,
    MEMO_PROGRAM_ID: null,
    MARKET_ACCOUNT_SIZE: 443,
  };
});

import { keeperEnv } from "@keeper/env";
import { holdLease, leaseFile, LEASE_TTL_MS, readLease, releaseLease, tickBlocker, type LeaseHolder } from "@keeper/lease";
import { tick } from "@keeper/core";
import { loadStore } from "@keeper/store";

const host = os.hostname();
const A: LeaseHolder = { id: "keeper-a:100:aaaa", host: "keeper-a", pid: 100 };
const B: LeaseHolder = { id: "keeper-b:200:bbbb", host: "keeper-b", pid: 200 };
const T = 1_800_000_000_000;

const clear = () => fs.rmSync(leaseFile(), { force: true });
beforeEach(clear);
afterEach(clear);
afterAll(() => fs.rmSync(path.dirname(keeperEnv().storePath), { recursive: true, force: true }));
vi.spyOn(console, "log").mockImplementation(() => undefined);

describe("U16: a single-writer lease next to the store", () => {
  it("lives next to the store, so on Fly it is on the keeper's volume", () => {
    expect(leaseFile()).toBe(`${path.resolve(keeperEnv().storePath)}.lease`);
  });

  it("one holder at a time: the first keeper holds it, the second stands by, the holder refreshes", () => {
    expect(holdLease(T, A)).toMatchObject({ held: true });
    const second = holdLease(T + 1000, B);
    expect(second).toEqual({ held: false, holder: A.id, expiresMs: T + LEASE_TTL_MS });
    expect(holdLease(T + 2000, A)).toMatchObject({ held: true });
    expect(readLease()?.expiresMs).toBe(T + 2000 + LEASE_TTL_MS);
    expect(holdLease(T + 3000, B).held).toBe(false);
  });

  it("a lease that is not refreshed expires, and the other keeper takes over", () => {
    holdLease(T, A);
    expect(holdLease(T + LEASE_TTL_MS - 1, B).held).toBe(false);
    expect(holdLease(T + LEASE_TTL_MS + 1, B)).toMatchObject({ held: true });
    expect(holdLease(T + LEASE_TTL_MS + 2, A)).toMatchObject({ held: false, holder: B.id });
  });

  it("release hands over at once; a keeper cannot release a lease it does not hold", () => {
    holdLease(T, A);
    releaseLease(B);
    expect(readLease()?.holder).toBe(A.id);
    releaseLease(A);
    expect(readLease()).toBeNull();
    expect(holdLease(T + 1, B)).toMatchObject({ held: true });
  });

  it("a holder on this host whose process has exited is taken over without waiting for expiry", () => {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    holdLease(T, { id: `${host}:${gone}:dead`, host, pid: gone });
    expect(holdLease(T + 1000, { id: `${host}:${process.pid}:live`, host, pid: process.pid })).toMatchObject({ held: true });
  });

  it("a holder on this host whose process is alive keeps the lease", () => {
    holdLease(T, { id: `${host}:${process.ppid}:parent`, host, pid: process.ppid });
    expect(holdLease(T + 1000, { id: `${host}:${process.pid}:me`, host, pid: process.pid }).held).toBe(false);
  });

  it("this host and this pid under another id is an earlier run of this process (a container restart)", () => {
    holdLease(T, { id: `${host}:${process.pid}:before-restart`, host, pid: process.pid });
    expect(holdLease(T + 1000, { id: `${host}:${process.pid}:after-restart`, host, pid: process.pid })).toMatchObject({ held: true });
  });

  it("an unreadable lease file is treated as no lease", () => {
    fs.mkdirSync(path.dirname(leaseFile()), { recursive: true });
    fs.writeFileSync(leaseFile(), "{not json");
    expect(holdLease(T, A)).toMatchObject({ held: true });
  });
});

describe("U16 across real processes (two keepers on one disk)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-lease-procs-"));
  const kids: ChildProcess[] = [];
  afterAll(() => {
    for (const k of kids) k.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Start a contender and resolve with its process and a way to wait for its next matching line. */
  function contender() {
    const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
    const child = spawn(process.execPath, [tsx, "tests/support/lease-contender.ts"], {
      env: { ...process.env, KEEPER_STORE_PATH: path.join(dir, "keeper-store.json"), KEEPER_SECRET_KEY: "", NEXT_PUBLIC_SOLANA_CLUSTER: "devnet", NEXT_RUNTIME: "" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    kids.push(child);
    let out = "";
    child.stdout!.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr!.on("data", (d: Buffer) => (out += d.toString()));
    const next = (re: RegExp, ms = 90_000) =>
      new Promise<RegExpExecArray>((resolve, reject) => {
        const started = Date.now();
        const poll = setInterval(() => {
          const lines = out.split(/\r?\n/);
          for (const l of lines) {
            const m = re.exec(l);
            if (m) {
              clearInterval(poll);
              return resolve(m);
            }
          }
          if (Date.now() - started > ms) {
            clearInterval(poll);
            reject(new Error(`no ${re} within ${ms} ms: ${out}`));
          }
        }, 50);
      });
    const reset = () => (out = "");
    return { child, next, reset };
  }

  it("the second process stands by; when the first is killed (no clean exit) the second takes over at once", async () => {
    const one = contender();
    const [, oneId] = await one.next(/^HELD (\S+)$/);
    const two = contender();
    const [, holder] = await two.next(/^STANDBY (\S+) \S+$/);
    expect(holder).toBe(oneId);
    two.reset();
    const exited = new Promise((r) => one.child.on("exit", r));
    one.child.kill("SIGKILL");
    await exited;
    const t0 = Date.now();
    await two.next(/^HELD \S+$/);
    expect(Date.now() - t0).toBeLessThan(LEASE_TTL_MS / 2); // dead holder detected, not waited out
  }, 240_000);

  it("a keeper that exits cleanly releases the lease for the next one", async () => {
    const three = contender();
    const [, holder, threeId] = await three.next(/^STANDBY (\S+) (\S+)$/);
    expect(readLeaseAt(dir)?.holder).toBe(holder);
    three.reset();
    const two = kids[1];
    const exited = new Promise((r) => two.on("exit", r));
    two.stdin!.write("bye\n");
    await exited;
    await three.next(/^HELD \S+$/);
    expect(readLeaseAt(dir)?.holder).toBe(threeId);
  }, 240_000);
});

function readLeaseAt(dir: string): { holder: string } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "keeper-store.json.lease"), "utf8")) as { holder: string };
  } catch {
    return null;
  }
}

describe("U16: a keeper without the lease does nothing on a tick", () => {
  it("the second keeper's tick is a no-op: no chain or Phoenix call, nothing written", async () => {
    holdLease(Date.now(), { id: `${host}:${process.ppid}:first-keeper`, host, pid: process.ppid });
    net.calls.length = 0;
    const r = await tick();
    expect(r.ok).toBe(true);
    expect(r.standby?.holder).toBe(`${host}:${process.ppid}:first-keeper`);
    expect(r.resolved).toEqual([]);
    expect(net.calls).toEqual([]);
    expect(loadStore().lastTickTs).toBeNull();
    expect(fs.existsSync(keeperEnv().storePath)).toBe(false);
  });

  it("once the first keeper lets go, the second one ticks", async () => {
    releaseLease({ id: `${host}:${process.ppid}:first-keeper`, host, pid: process.ppid });
    net.calls.length = 0;
    const r = await tick();
    expect(r.standby).toBeUndefined();
    expect(net.calls).toContain("fetchKeeperMarkets");
    expect(loadStore().lastTickTs).toBe(r.now);
  });
});

describe("the Next.js in-process fallback never ticks beside a worker or on a preview", () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ["NEXT_RUNTIME", "NEXT_PUBLIC_KEEPER_URL", "VERCEL_ENV"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("refuses inside Next when NEXT_PUBLIC_KEEPER_URL is set, and on any Vercel preview", () => {
    expect(tickBlocker({ NEXT_RUNTIME: "nodejs", NEXT_PUBLIC_KEEPER_URL: "https://airbag-keeper.fly.dev" })).toMatch(/worker/i);
    expect(tickBlocker({ NEXT_RUNTIME: "nodejs", VERCEL_ENV: "preview" })).toMatch(/preview/i);
  });

  it("allows the keeper worker and the smoke (outside Next), and the local fallback with no worker configured", () => {
    expect(tickBlocker({ NEXT_PUBLIC_KEEPER_URL: "https://airbag-keeper.fly.dev" })).toBeNull();
    expect(tickBlocker({ NEXT_RUNTIME: "nodejs" })).toBeNull();
    expect(tickBlocker({ NEXT_RUNTIME: "nodejs", NEXT_PUBLIC_KEEPER_URL: "" })).toBeNull();
  });

  it("tick() inside Next with a worker configured does no work and says why", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.NEXT_PUBLIC_KEEPER_URL = "https://airbag-keeper.fly.dev";
    net.calls.length = 0;
    const r = await tick();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/worker/i);
    expect(net.calls).toEqual([]);
    expect(readLease()).toBeNull();
  });
});
