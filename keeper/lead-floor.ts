/**
 * LP lever 1 (src/config/lp-levers.ts LEAD_FLOOR, off), the keeper's half: the buy page refuses a live pool priced
 * under the lead floor (src/lib/risk/lead-floor.ts), but a buyer who trades the pool on-chain never sees the page.
 * So, at most once per CHECK_SECS, the keeper reads its open live Phoenix pools' prices (one getMultipleAccounts
 * per 100 pools) and pulls its liquidity from any priced under that floor, as it does at the halt zone. While the
 * lever is off nothing is read and nothing is pulled.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { LP_LEVERS } from "../src/config/lp-levers";
import { spotTowardStrike, MODEL_FLOOR_TOLERANCE } from "../src/lib/engine/model-floor";
import { marketState } from "../src/lib/pmamm-kit/pm-amm-helpers";
import { leadFloor } from "../src/lib/risk/lead-floor";
import type { Dir, Sym } from "../src/lib/types";

/** What the floor pull reads of a pool. */
export interface FloorPool {
  pda: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  endTs: number;
}

/** Per asset, what the floor is taken at: Phoenix's tick, σ_eff, and each side's floor multiplier and surcharge. */
export interface FloorInputs {
  tick: { mark: number; oracle: number } | null;
  sigma: number;
  mult: (dir: Dir) => number;
  surcharge: (dir: Dir) => number;
}

export interface FloorBreach {
  pda: string;
  price: number;
  floor: number;
}

/** Is a pool at `price` under the lead floor at these inputs (by more than the model floor's tolerance)? */
export function underLeadFloor(price: number, p: FloorPool, at: FloorInputs, nowSecs: number): { under: boolean; floor: number } | null {
  const spot = spotTowardStrike(p.dir, at.tick);
  const secsLeft = p.endTs - nowSecs;
  if (spot == null || !(secsLeft > 0) || !Number.isFinite(price)) return null;
  const floor = leadFloor({ spot, strike: p.strike, sigma: at.sigma, secsLeft, mult: at.mult(p.dir), surcharge: at.surcharge(p.dir) });
  return { under: price < floor - MODEL_FLOOR_TOLERANCE, floor };
}

let lastCheckMs = 0;
export const resetLeadFloorClock = (): void => {
  lastCheckMs = 0;
};

/**
 * The pools to pull, read at most once per CHECK_SECS. `read` is ./chain `fetchMarketsBatch`; a failed read pulls
 * nothing this time. Always empty while the lever is off.
 */
export async function leadFloorBreaches(
  pools: readonly FloorPool[],
  inputs: (s: Sym) => FloorInputs,
  read: (pdas: string[]) => Promise<(MarketAccount | null)[]>,
  nowMs: number = Date.now(),
): Promise<FloorBreach[]> {
  if (!LP_LEVERS.LEAD_FLOOR.ENABLED || pools.length === 0) return [];
  if (nowMs - lastCheckMs < LP_LEVERS.LEAD_FLOOR.CHECK_SECS * 1000) return [];
  lastCheckMs = nowMs;
  let accounts: (MarketAccount | null)[];
  try {
    accounts = await read(pools.map((p) => p.pda));
  } catch {
    return [];
  }
  const now = Math.floor(nowMs / 1000);
  const out: FloorBreach[] = [];
  pools.forEach((p, i) => {
    const acc = accounts[i];
    if (!acc) return;
    const st = marketState(acc, now);
    if (st.resolved || st.expired) return;
    const r = underLeadFloor(st.price, p, inputs(p.symbol), now);
    if (r?.under) out.push({ pda: p.pda, price: st.price, floor: r.floor });
  });
  return out;
}
