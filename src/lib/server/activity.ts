/**
 * The keeper's activity for /profile/[wallet] and /leaderboard (src/lib/stats/activity.ts), read the way
 * /api/stats reads its numbers: from the keeper worker when one is deployed (GET /activity; a keeper from
 * before that route answers 404, and its /state window is used instead, marked "recent"), else from the
 * in-process keeper.
 *
 * Kept in this server's memory for 10 seconds, the same window /api/stats is cached for at the CDN, so the
 * pages ask the keeper at most once per 10 seconds per server however busy they are. Requests that arrive
 * while a read is in flight share it. A failed read is not kept.
 */
import { asKeeperState } from "../engine/guards";
import { activityFromState, isActivity, type Activity } from "../stats/activity";
import type { KeeperState } from "../types";
import { forward, hasWorker } from "./keeper-proxy";

export const ACTIVITY_CACHE_SECS = 10;

export type ActivityRead = { ok: true; activity: Activity } | { ok: false; error: string };

const UNAVAILABLE: ActivityRead = { ok: false, error: "The keeper's records are unavailable right now." };

async function readActivity(): Promise<ActivityRead> {
  if (hasWorker()) {
    const r = await forward("/activity");
    if (r.status === 200 && isActivity(r.json)) return { ok: true, activity: r.json };
    if (r.status === 404) {
      const s = await forward("/state");
      const state = s.status === 200 ? asKeeperState<KeeperState>(s.json) : null;
      if (state) return { ok: true, activity: activityFromState(state) };
    }
    return UNAVAILABLE;
  }
  try {
    const { getActivity } = await import("@keeper/core");
    return { ok: true, activity: getActivity() };
  } catch {
    return UNAVAILABLE;
  }
}

// On globalThis, not in this module: each route is bundled on its own, and POST /api/profile must clear the
// copy the pages read (as the keeper keeps its store, keeper/store.ts).
const g = globalThis as unknown as { __liqbackActivity?: { kept: { at: number; read: ActivityRead } | null; inFlight: Promise<ActivityRead> | null } };
const slot = () => (g.__liqbackActivity ??= { kept: null, inFlight: null });

/** The activity, at most 10 seconds old. */
export async function loadActivity(nowMs = Date.now()): Promise<ActivityRead> {
  const s = slot();
  if (s.kept && nowMs - s.kept.at < ACTIVITY_CACHE_SECS * 1000) return s.kept.read;
  s.inFlight ??= readActivity()
    .then((read) => {
      if (read.ok) s.kept = { at: Date.now(), read };
      return read;
    })
    .finally(() => {
      s.inFlight = null;
    });
  return s.inFlight;
}

/** After a profile is saved: the next read asks the keeper again. */
export function forgetActivity(): void {
  slot().kept = null;
}
