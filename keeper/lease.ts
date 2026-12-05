/**
 * Single-writer lease for keeper ticks (REAL_MONEY_TEST_PLAN.md invariant I8, test U16).
 *
 * A JSON file next to the keeper's store (`<store>.lease`; on Fly that is the keeper's volume) holds the
 * holder's id, host and pid and an expiry. The holder refreshes it at the start of every tick and before
 * each resolution; a keeper that does not hold it does nothing on a tick. No service, no account: the
 * file system is the lock.
 *
 * What it protects: keeper processes that share the store's disk. On Fly that is a restarted keeper whose
 * old process is still alive, or a second `npm run keeper` on the same machine; locally, two keepers or a
 * keeper and the in-process fallback pointed at one store.
 *
 * What it does not: processes on different disks. Fly attaches a volume to one machine, so a second Fly
 * machine would have its own lease (fly.toml runs one; never scale it out). A Vercel deployment with the
 * keeper key and no worker URL would write /tmp; tickBlocker() refuses to tick inside Next whenever a
 * worker is configured and on every Vercel preview, and previews carry no keeper key. The smoke runs a
 * second keeper with the same key and its own temporary store, on purpose, so it holds its own lease.
 * Between such writers the resolver keeps outcomes consistent: a YES needs a price inside the window,
 * a NO needs complete candle coverage and an empty memo history, and the program refuses a second
 * resolution (see resolver.ts).
 *
 * Mutual exclusion is best effort at the edges: taking over an expired lease is a rename that only one
 * contender can win, but a holder whose tick outlives the TTL can overlap one tick with its successor.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keeperEnv } from "./env";

/** How long a lease lasts without a refresh. Ticks run every ~2 s and refresh it; a hung keeper loses it after this. */
export const LEASE_TTL_MS = 60_000;

export interface LeaseHolder {
  id: string;
  host: string;
  pid: number;
}

export interface LeaseRecord extends LeaseHolder {
  holder: string;
  acquiredMs: number;
  renewedMs: number;
  expiresMs: number;
}

export type LeaseState = { held: true; record: LeaseRecord } | { held: false; holder: string; expiresMs: number };

const g = globalThis as unknown as { __airbagLease?: { self: LeaseHolder; exitHook: boolean; standbyLogged: string | null } };
const rt = (g.__airbagLease ??= {
  self: {
    id: `${os.hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 10)}`,
    host: os.hostname(),
    pid: process.pid,
  },
  exitHook: false,
  standbyLogged: null,
});

/** This process as a lease holder. */
export const leaseSelf = (): LeaseHolder => rt.self;

export function leaseFile(): string {
  return `${path.resolve(keeperEnv().storePath)}.lease`;
}

export function readLease(): LeaseRecord | null {
  try {
    const r = JSON.parse(fs.readFileSync(leaseFile(), "utf8")) as Partial<LeaseRecord>;
    if (typeof r.holder !== "string" || typeof r.expiresMs !== "number") return null;
    return r as LeaseRecord;
  } catch {
    return null;
  }
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Expired, or held by a process on this host that is gone (or by an earlier run of this very pid). */
function stale(r: LeaseRecord, now: number, me: LeaseHolder): boolean {
  if (r.expiresMs <= now) return true;
  if (r.host === me.host && typeof r.pid === "number") {
    if (r.pid === me.pid) return r.holder !== me.id;
    if (!pidAlive(r.pid)) return true;
  }
  return false;
}

/** A file-name suffix no other writer will pick. */
const unique = (me: LeaseHolder) => `${me.pid}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

/** Create the lease only if there is none: hard-link a complete temp file into place (fails if it exists). */
function createExclusive(file: string, rec: LeaseRecord, me: LeaseHolder): boolean {
  const tmp = `${file}.${unique(me)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec));
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Replace our own lease atomically (temp file + rename). */
function rewrite(file: string, rec: LeaseRecord, me: LeaseHolder): void {
  const tmp = `${file}.${unique(me)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec));
  fs.renameSync(tmp, file);
}

const same = (a: LeaseRecord, b: LeaseRecord) => a.holder === b.holder && a.renewedMs === b.renewedMs && a.expiresMs === b.expiresMs;

/**
 * Take or refresh the lease. Returns who holds it when it is not us. Never throws: a lease that cannot
 * be read or written is not held (the tick then does nothing, which is the safe side).
 */
export function holdLease(now: number = Date.now(), me: LeaseHolder = rt.self): LeaseState {
  const file = leaseFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const cur = readLease();
    const fresh = (acquiredMs: number): LeaseRecord => ({ ...me, holder: me.id, acquiredMs, renewedMs: now, expiresMs: now + LEASE_TTL_MS });

    if (cur && cur.holder === me.id && cur.expiresMs > now) {
      const rec = fresh(cur.acquiredMs);
      rewrite(file, rec, me);
      return won(rec, me);
    }
    if (cur && !stale(cur, now, me)) return lost(cur);

    if (cur || fs.existsSync(file)) {
      // Stale or unreadable: move it aside. Only one contender's rename can succeed on this file.
      const aside = `${file}.${unique(me)}.stale`;
      try {
        fs.renameSync(file, aside);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (fs.existsSync(aside)) {
        const moved = (() => {
          try {
            return JSON.parse(fs.readFileSync(aside, "utf8")) as LeaseRecord;
          } catch {
            return null;
          }
        })();
        if (moved && !stale(moved, now, me) && (!cur || !same(moved, cur))) {
          // Someone refreshed or took it between our read and our rename: put theirs back.
          try {
            fs.linkSync(aside, file);
          } catch {
            // a third keeper got there first; its lease stands
          }
          fs.rmSync(aside, { force: true });
          return lost(readLease() ?? moved);
        }
        fs.rmSync(aside, { force: true });
      }
    }
    const rec = fresh(now);
    if (createExclusive(file, rec, me)) return won(rec, me);
    const other = readLease();
    return other ? lost(other) : { held: false, holder: "unknown", expiresMs: now };
  } catch (e) {
    console.error(`[keeper] lease ${file}: ${(e as Error).message}`);
    return { held: false, holder: "unreadable", expiresMs: now };
  }
}

function won(rec: LeaseRecord, me: LeaseHolder): LeaseState {
  if (me.id === rt.self.id) {
    if (rt.standbyLogged !== "") console.log(`[keeper] lease held (${path.basename(leaseFile())}, ${LEASE_TTL_MS / 1000}s TTL)`);
    rt.standbyLogged = "";
    if (!rt.exitHook) {
      rt.exitHook = true;
      process.on("exit", () => releaseLease(rt.self));
    }
  }
  return { held: true, record: rec };
}

function lost(cur: LeaseRecord): LeaseState {
  if (rt.standbyLogged !== cur.holder) {
    rt.standbyLogged = cur.holder;
    console.log(`[keeper] standby: the tick lease is held by ${cur.holder} until ${new Date(cur.expiresMs).toISOString()}`);
  }
  return { held: false, holder: cur.holder, expiresMs: cur.expiresMs };
}

/** Give the lease up (shutdown). Only the holder's own lease is removed. */
export function releaseLease(me: LeaseHolder = rt.self): void {
  try {
    const cur = readLease();
    if (cur?.holder === me.id) fs.rmSync(leaseFile(), { force: true });
  } catch {
    // nothing to release
  }
}

/**
 * Why this process must not tick at all, or null. The Next.js in-process fallback (src/app/api/keeper/*)
 * stands down whenever a keeper worker is configured, and on every Vercel preview.
 */
export function tickBlocker(env: Record<string, string | undefined> = process.env): string | null {
  if (!env.NEXT_RUNTIME) return null;
  if ((env.NEXT_PUBLIC_KEEPER_URL ?? "").trim()) return "a keeper worker is configured (NEXT_PUBLIC_KEEPER_URL); the in-process keeper does not tick";
  if (env.VERCEL_ENV === "preview") return "Vercel preview deployments never run the keeper";
  return null;
}
