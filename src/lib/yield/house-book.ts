/**
 * Reading the devnet house book (GET /api/yield/state, YIELD_SPEC §4.2 "Live house book") for the Earn
 * panel. A failed read, or an answer that is not the `YieldState` contract, is "unavailable": the panel
 * never draws a zero or a stand-in figure for a book it could not read.
 */
import type { YieldEpochRecord, YieldState, YieldTrancheState } from "./state-types";

export const YIELD_STATE_PATH = "/api/yield/state";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function tranche(v: unknown): YieldTrancheState | null {
  if (!isObj(v)) return null;
  const { nav, principal, shares, sharePrice } = v;
  if (!fin(nav) || !fin(principal) || !fin(shares) || !fin(sharePrice)) return null;
  return { nav, principal, shares, sharePrice };
}

function epoch(v: unknown): YieldEpochRecord | null {
  if (!isObj(v)) return null;
  const { closeTs, pools, inc, owe, coupon, boostNet, rent, reserveIn, hash, memoSig } = v;
  if (![closeTs, pools, inc, owe, coupon, boostNet, rent, reserveIn].every(fin)) return null;
  if (typeof hash !== "string" || !(memoSig === null || typeof memoSig === "string")) return null;
  return {
    closeTs: closeTs as number,
    pools: pools as number,
    inc: inc as number,
    owe: owe as number,
    coupon: coupon as number,
    boostNet: boostNet as number,
    rent: rent as number,
    reserveIn: reserveIn as number,
    hash,
    memoSig: (memoSig as string | null) || null,
  };
}

/** The endpoint's answer, checked field by field; null when any field the panel shows is missing or not a number. */
export function parseYieldState(raw: unknown): YieldState | null {
  if (!isObj(raw) || raw.mode !== "house-book") return null;
  const safe = tranche(raw.safe);
  const boost = tranche(raw.boost);
  const cap = raw.capacity;
  const params = raw.params;
  if (!safe || !boost || !isObj(cap) || !isObj(params) || !Array.isArray(raw.epochs)) return null;
  const { asOf, reserve, safeDebt, nextCloseTs, safeDepositsOpen } = raw;
  if (![asOf, reserve, safeDebt, nextCloseTs].every(fin) || typeof safeDepositsOpen !== "boolean") return null;
  const { capacityUsdc, deployedUsdc, usedFrac } = cap;
  if (![capacityUsdc, deployedUsdc, usedFrac].every(fin)) return null;
  // Which deployed figure it is. An older keeper does not say: its figure is the at-cost one.
  const basis = cap.basis === "open-seed" ? "open-seed" : "at-cost";
  const { kappa, boostFloor, boostTarget, lpFeeShare, rentPayer } = params;
  if (![kappa, boostFloor, boostTarget, lpFeeShare].every(fin) || (rentPayer !== "project" && rentPayer !== "lp")) return null;
  const epochs: YieldEpochRecord[] = [];
  for (const e of raw.epochs) {
    const rec = epoch(e);
    if (!rec) return null;
    epochs.push(rec);
  }
  return {
    mode: "house-book",
    asOf: asOf as number,
    safe,
    boost,
    reserve: reserve as number,
    safeDebt: safeDebt as number,
    capacity: { capacityUsdc: capacityUsdc as number, deployedUsdc: deployedUsdc as number, usedFrac: usedFrac as number, basis },
    safeDepositsOpen,
    params: {
      kappa: kappa as number,
      boostFloor: boostFloor as number,
      boostTarget: boostTarget as number,
      lpFeeShare: lpFeeShare as number,
      rentPayer,
    },
    // Newest first, at most 7 (the contract's promise, enforced here so a longer list cannot stretch the panel).
    epochs: [...epochs].sort((a, b) => b.closeTs - a.closeTs).slice(0, 7),
    nextCloseTs: nextCloseTs as number,
  };
}

/** GET the house book; throws on any failure, so the caller shows "unavailable". */
export async function fetchYieldState(url: string = YIELD_STATE_PATH): Promise<YieldState> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`house book read failed (${res.status})`);
  const state = parseYieldState(await res.json());
  if (!state) throw new Error("house book read failed (unexpected answer)");
  return state;
}

/** An epoch close in Chicago time: "Dec 4, 6 PM CST". Epochs close at 00:00 UTC. */
export function fmtEpochClose(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    timeZoneName: "short",
  });
}
