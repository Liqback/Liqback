/**
 * Opt-in wallet profiles: a display name and a colour a wallet chose by signing (src/lib/profile). Kept in the
 * keeper's store, the project's one persistent store (the Fly volume), so it costs nothing more to host.
 *
 *   POST /profile         { wallet, name, colour, issuedAt, signature }: checked (src/lib/profile/verify.ts),
 *                         then kept. Per-caller limits on the keeper's limiter (./limits); at most PROFILE_CAP
 *                         wallets are kept.
 *   POST /admin/profile   { wallet, hidden }: the operator hides (or shows again) a wallet's name and colour.
 *                         The same gate as the kill switch (./kill): the admin limit, ADMIN_IP_ALLOWLIST, then
 *                         the admin secret (KEEPER_ADMIN_TOKEN). A hidden wallet's profile page and leaderboard row show the
 *                         shortened address only; a later signed claim cannot unhide it.
 *
 * The public pages read `publicProfiles()` through GET /activity (./core).
 */
import { checkClaim } from "../src/lib/profile/verify";
import type { PublicProfile } from "../src/lib/stats/activity";
import { keeperEnv } from "./env";
import { ipAllowed } from "./kill";
import { adminLimits, firstBreach, HOUR, MINUTE, pruneRateLog, recordEvent, secretMatches, type Caller, type Limit } from "./limits";
import { flushStore, loadStore, markDirty } from "./store";

export interface StoredProfile extends PublicProfile {
  /** Hidden by the operator. */
  hidden?: boolean;
}

/** Wallets with a profile kept, at most. */
export const PROFILE_CAP = 10_000;
export const PROFILE_PER_IP_PER_MINUTE = 5;
export const PROFILE_PER_IP_PER_HOUR = 30;

/** Per caller: 5 saves a minute, 30 an hour. The operator's own server is not held to them. */
export const profileLimits = (caller: Caller): Limit[] =>
  caller.operator
    ? []
    : [
        { key: `profile:ip:${caller.ipKey}`, max: PROFILE_PER_IP_PER_MINUTE, windowSecs: MINUTE },
        { key: `profile:ip:h:${caller.ipKey}`, max: PROFILE_PER_IP_PER_HOUR, windowSecs: HOUR },
      ];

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
  if (breach) return { ok: false, status: 429, error: "Too many profile changes from here. Try again shortly.", retryAfter: breach.retryAfter };
  recordEvent(d.rate, limits, now);
  markDirty();
  const all = profiles();
  const kept = all[input.wallet] ?? null;
  const check = checkClaim(input, now, kept?.issuedAt ?? null);
  if (!check.ok) return check;
  const { name, colour, issuedAt } = check.claim;
  if (!kept && Object.keys(all).length >= PROFILE_CAP) return { ok: false, status: 503, error: "Profiles are full for now." };
  if (name == null && colour == null && !kept?.hidden) delete all[input.wallet];
  else all[input.wallet] = { name, colour, issuedAt, ...(kept?.hidden ? { hidden: true } : {}) };
  markDirty();
  flushStore(true);
  const saved = all[input.wallet];
  return { ok: true, profile: saved && !saved.hidden ? { name: saved.name, colour: saved.colour, issuedAt: saved.issuedAt } : null };
}

/** Every profile the public may see (hidden ones left out). */
export function publicProfiles(): Record<string, PublicProfile> {
  const out: Record<string, PublicProfile> = {};
  for (const [w, p] of Object.entries(loadStore().profiles ?? {})) {
    if (!p.hidden && (p.name || p.colour)) out[w] = { name: p.name, colour: p.colour, issuedAt: p.issuedAt };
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
  else if (kept) {
    delete kept.hidden;
    if (!kept.name && !kept.colour) delete all[a.wallet];
  }
  markDirty();
  flushStore(true);
  return { ok: true, wallet: a.wallet, hidden: a.hidden };
}
