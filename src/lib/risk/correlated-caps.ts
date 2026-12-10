/**
 * LP lever 5 (src/config/lp-levers.ts CORRELATED_CAPS, off): correlated-touch caps. Pure.
 *
 * Covers on one asset and side, just under (or over) the price, are close to one bet: a crash touches all of
 * them in the same minutes, and so does a crash that takes SOL, BTC and ETH down together. Boost takes every loss
 * first (YIELD_SPEC §2), so the caps are a share of Boost:
 *
 *     cover outstanding on (asset, side) + the new cover  ≤  ASSET_SIDE_FRAC_OF_BOOST      × Boost
 *     cover outstanding on  side, every asset + the new   ≤  SIDE_ALL_ASSETS_FRAC_OF_BOOST × Boost
 *
 * "Cover outstanding" is the payout owed if touched, YES bought less YES sold back, over unresolved live pools
 * (src/lib/risk/pricing.ts `soldPayoutBySide`), so a crash that touches every pool on a side costs Boost at most
 * that share, before the premiums those pools took in. The seed caps (40% a side, 60% in all) still apply as well.
 */
import { LP_LEVERS } from "../../config/lp-levers";
import { SYMBOLS, type Side, type Sym } from "../types";

export type CorrelatedCapParams = { readonly [k in "ASSET_SIDE_FRAC_OF_BOOST" | "SIDE_ALL_ASSETS_FRAC_OF_BOOST"]: number };

export type Outstanding = Partial<Record<Sym, { long: number; short: number }>>;

export type CapCheck =
  | { ok: true }
  | { ok: false; which: "asset-side" | "side-all-assets"; limitUsdc: number; usedUsdc: number; roomUsdc: number };

const pos = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const cents = (x: number) => Math.floor(x * 100) / 100;

/** Does a new cover paying `payoutUsdc` on (symbol, side) fit both caps? Exact to the micro-mUSDC. */
export function correlatedCapCheck(
  a: { symbol: Sym; side: Side; payoutUsdc: number; outstanding: Outstanding; boostUsdc: number },
  p: CorrelatedCapParams = LP_LEVERS.CORRELATED_CAPS,
): CapCheck {
  const boost = pos(a.boostUsdc);
  const add = pos(a.payoutUsdc);
  const micro = (x: number) => Math.round(x * 1_000_000);
  const own = pos(a.outstanding[a.symbol]?.[a.side]);
  const assetLimit = boost * p.ASSET_SIDE_FRAC_OF_BOOST;
  if (micro(own + add) > micro(assetLimit)) {
    return { ok: false, which: "asset-side", limitUsdc: cents(assetLimit), usedUsdc: cents(own), roomUsdc: cents(Math.max(0, assetLimit - own)) };
  }
  let side = 0;
  for (const s of SYMBOLS) side += pos(a.outstanding[s]?.[a.side]);
  const sideLimit = boost * p.SIDE_ALL_ASSETS_FRAC_OF_BOOST;
  if (micro(side + add) > micro(sideLimit)) {
    return { ok: false, which: "side-all-assets", limitUsdc: cents(sideLimit), usedUsdc: cents(side), roomUsdc: cents(Math.max(0, sideLimit - side)) };
  }
  return { ok: true };
}

/** The sale refusal for a check that failed, or null. */
export function correlatedCapRefusal(c: CapCheck, symbol: Sym, side: Side, p: CorrelatedCapParams = LP_LEVERS.CORRELATED_CAPS): string | null {
  if (c.ok) return null;
  const which = side === "long" ? "long" : "short";
  const room = c.roomUsdc >= 1 ? ` About $${c.roomUsdc.toFixed(2)} of cover still fits: a smaller cover may go through.` : "";
  return c.which === "asset-side"
    ? `${symbol} ${which} cover is at its limit: what one move could pay out on it stays within ${Math.round(p.ASSET_SIDE_FRAC_OF_BOOST * 100)}% of the Boost tranche.${room} Try again when a pool settles.`
    : `${which[0].toUpperCase()}${which.slice(1)} cover across SOL, BTC and ETH is at its limit: what one market-wide move could pay out stays within ${Math.round(p.SIDE_ALL_ASSETS_FRAC_OF_BOOST * 100)}% of the Boost tranche.${room} Try again when a pool settles.`;
}
