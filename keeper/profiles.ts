/**
 * Opt-in wallet profiles: a display name and a colour a wallet chose by signing (src/lib/profile). Kept in the
 * keeper's store, the project's one persistent store (the Fly volume), so it costs nothing more to host.
 *
 *   POST /profile         { wallet, name, colour, issuedAt, signature }: only for a wallet with a trade the keeper
 *                         indexed; checked (src/lib/profile/verify.ts), then kept. Limits on the keeper's limiter
 *                         (./limits): per network (an IPv6 /64 counts as one caller) and for all callers together;
 *                         a save counts only once its signature checked out. A name is kept for one wallet
 *                         (`nameKey`: look-alikes folded together). At most PROFILE_CAP wallets are kept.
 *                         Removing a name keeps a tombstone (no name, no colour, its issuedAt), so an older
 *                         signed claim cannot bring it back.
 *   POST /admin/profile   { wallet, hidden }: the operator hides (or shows again) a wallet's name and colour.
 *                         The same gate as the kill switch (./kill): the admin limit, ADMIN_IP_ALLOWLIST, then
 *                         the admin secret (KEEPER_ADMIN_TOKEN). A hidden wallet's profile page and leaderboard row show the
 *                         shortened address only; a later signed claim cannot unhide it.
 *
 * The public pages read `publicProfiles()` through GET /activity (./core).
 */
import { nameKey } from "../src/lib/profile/name";
import { checkClaim } from "../src/lib/profile/verify";
import type { PublicProfile } from "../src/lib/stats/activity";
import { keeperEnv } from "./env";
import { ipAllowed } from "./kill";
import { adminLimits, firstBreach, HOUR, MINUTE, pruneRateLog, recordEvent, secretMatches, type Caller, type Limit, type RateLog } from "./limits";
import { loadStore, markDirty } from "./store";

export interface StoredProfile extends PublicProfile {
  /** Hidden by the operator. */
  hidden?: boolean;
}

/** Wallets with a profile kept, at most. */
export const PROFILE_CAP = 10_000;
export const PROFILE_PER_NET_PER_MINUTE = 5;
export const PROFILE_PER_NET_PER_HOUR = 30;
/** Every caller together: the store grows only this fast, however many addresses ask. */
export const PROFILE_ALL_PER_MINUTE = 30;
export const PROFILE_ALL_PER_HOUR = 300;

/**
 * Per network (`netKey`: an IPv4 address, or an IPv6 /64, which one connection can rotate through) 5 saves a
 * minute and 30 an hour, and 30 a minute and 300 an hour from everyone together. The operator's own server is not
 * held to them.
 */
export const profileLimits = (caller: Caller): Limit[] => {
  if (caller.operator) return [];
  const net = caller.netKey ?? caller.ipKey;
  return [
    { key: `profile:net:${net}`, max: PROFILE_PER_NET_PER_MINUTE, windowSecs: MINUTE },
    { key: `profile:net:h:${net}`, max: PROFILE_PER_NET_PER_HOUR, windowSecs: HOUR },
    { key: "profile:all", max: PROFILE_ALL_PER_MINUTE, windowSecs: MINUTE },
    { key: "profile:all:h", max: PROFILE_ALL_PER_HOUR, windowSecs: HOUR },
  ];
};

// Bumped on every change, so GET /activity (./core) is rebuilt at once rather than at its next 10 s.
let version = 0;
/** How many times the profiles have changed in this process. */
export const profilesVersion = (): number => version;

/** GET /activity per network: generous for the site (it caches 10 s per server), small for a scraper. */
export const ACTIVITY_PER_NET_PER_MINUTE = 60;
// Kept in memory, not in the store: a read must not make the store dirty.
let activityLog: RateLog = {};

/** GET /activity: null when the caller may read, else how long to wait. The operator is not limited. */
export function activityBreach(caller: Caller, now: number): { retryAfter: number } | null {
  if (caller.operator) return null;
  const limits: Limit[] = [{ key: `activity:net:${caller.netKey ?? caller.ipKey}`, max: ACTIVITY_PER_NET_PER_MINUTE, windowSecs: MINUTE }];
  activityLog = pruneRateLog(activityLog, now, MINUTE);
  const breach = firstBreach(activityLog, limits, now);
  if (breach) return { retryAfter: breach.retryAfter };
  recordEvent(activityLog, limits, now);
  return null;
}

/** A wallet the keeper has seen trade in Liqback's pools (its event window, keeper/store.ts). */
export const hasIndexedTrade = (wallet: string): boolean => loadStore().events.some((e) => e.wallet === wallet);

const profiles = (): Record<string, StoredProfile> => {
  const d = loadStore();
  d.profiles ??= {};
  return d.profiles;
};

export type ProfileResult = { ok: true; profile: PublicProfile | null } | { ok: false; status: number; error: string; retryAfter?: number };

export function saveProfile(
  input: { wallet: string; name?: string | null; colour?: string | null; issuedAt: number; signature: string },
  caller: Caller,
  now: number,
): ProfileResult {
  const d = loadStore();
  d.rate = pruneRateLog(d.rate, now);
  const limits = profileLimits(caller);
  const breach = firstBreach(d.rate, limits, now);
  if (breach) return { ok: false, status: 429, error: "Too many profile changes right now. Try again shortly.", retryAfter: breach.retryAfter };
  // Cheapest first: a wallet that never traded here gets no entry in the store.
  if (!hasIndexedTrade(input.wallet)) return { ok: false, status: 403, error: "A profile name is for wallets that have bought or sold cover here." };
  const all = profiles();
  const kept = all[input.wallet] ?? null;
  const check = checkClaim(input, now, kept?.issuedAt ?? null);
  if (!check.ok) return check;
  const { name, colour, issuedAt } = check.claim;
  if (name != null) {
    const key = nameKey(name);
    const taken = Object.entries(all).some(([w, p]) => w !== input.wallet && p.name != null && nameKey(p.name) === key);
    if (taken) return { ok: false, status: 409, error: "That name is taken. Pick another name." };
  }
  if (!kept && Object.keys(all).length >= PROFILE_CAP) return { ok: false, status: 503, error: "Profiles are full for now." };
  // Counted only now: an unsigned or forged request never spends anyone's allowance.
  recordEvent(d.rate, limits, now);
  // Cleared: a tombstone with its issuedAt, so an older signed claim is still refused as a replay.
  all[input.wallet] = { name, colour, issuedAt, ...(kept?.hidden ? { hidden: true } : {}) };
  version += 1;
  markDirty();
  const saved = all[input.wallet];
  return { ok: true, profile: !saved.hidden && (saved.name || saved.colour) ? { name: saved.name, colour: saved.colour, issuedAt: saved.issuedAt } : null };
}

/** The profiles the public may see, for these wallets only (hidden ones and tombstones left out). */
export function publicProfiles(wallets: Iterable<string>): Record<string, PublicProfile> {
  const all = loadStore().profiles ?? {};
  const out: Record<string, PublicProfile> = {};
  for (const w of wallets) {
    const p = all[w];
    if (p && !p.hidden && (p.name || p.colour)) out[w] = { name: p.name, colour: p.colour, issuedAt: p.issuedAt };
  }
  return out;
}

export type AdminProfileResult = { ok: true; wallet: string; hidden: boolean } | { ok: false; status: number; error: string; retryAfter?: number };

/** POST /admin/profile: the kill switch's gate (./kill `adminKill`), in the same order. */
export function adminHideProfile(a: { caller: Caller; token: string | null | undefined; wallet: string; hidden: boolean; now: number }): AdminProfileResult {
  const env = keeperEnv();
  const d = loadStore();
  d.rate = pruneRateLog(d.rate, a.now);
  const limits = adminLimits(a.caller);
  const breach = firstBreach(d.rate, limits, a.now);
  if (breach) return { ok: false, status: 429, error: "Too many admin requests.", retryAfter: breach.retryAfter };
  recordEvent(d.rate, limits, a.now);
  markDirty();
  if (env.adminIps.length === 0 || !env.adminToken) return { ok: false, status: 403, error: "The admin endpoint is not configured on this keeper." };
  if (!ipAllowed(a.caller, env.adminIps)) return { ok: false, status: 403, error: "Not allowed from this address." };
  if (!secretMatches(a.token, env.adminToken)) return { ok: false, status: 401, error: "Admin secret required." };
  const all = profiles();
  const kept = all[a.wallet];
  if (a.hidden) all[a.wallet] = { name: kept?.name ?? null, colour: kept?.colour ?? null, issuedAt: kept?.issuedAt ?? a.now, hidden: true };
  else if (kept) delete kept.hidden;
  version += 1;
  markDirty();
  return { ok: true, wallet: a.wallet, hidden: a.hidden };
}
