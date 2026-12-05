/**
 * Per-wallet sale caps (MAX_OPEN_PAYOUT_PER_WALLET, MAX_PAYOUT_PER_WALLET_24H) at the one boundary the
 * keeper controls: POST /market for a sale, which the app calls right before every buy, naming the
 * buying wallet. The cap math is in ./limits; this file reads and keeps the store side.
 *
 * The keeper never reads a size from the client (a quote field there is forged until proven otherwise):
 * each sale reserves MAX_PAYOUT_PER_POLICY, the most one policy bought through the app can pay, because
 * the quote clamps every payout to it (src/lib/engine/quote.ts, fed by the keeper's maxPayoutUsdc). So a
 * wallet is refused once its exposure plus one more full policy would pass a cap: fail-closed, and
 * nothing to lie about. Once its buys are indexed from chain, the larger of the two counts per pool.
 *
 * Under mainnet-beta a sale must name its buyer. On devnet the per-wallet caps are off unless set.
 *
 * The program itself cannot refuse a swap, so a wallet that skips the app and swaps with the SDK is
 * not stopped here; its buys are indexed from chain and count against its next sale through the app.
 * The on-chain bound for such a wallet is the pool's depth, i.e. SEED_PER_POOL_USDC.
 */
import { keeperEnv } from "./env";
import { DAY, saleRefusal, walletExposure, type SaleRecord } from "./limits";
import { loadStore, markDirty } from "./store";

export interface SaleAsk {
  buyer?: string;
}

/** What one sale reserves against its wallet's caps: the per-policy cap (see the top of this file). */
export const saleReserveUsdc = (): number => keeperEnv().caps.maxPayoutPerPolicyUsdc;

/** Why this sale may not go ahead, or null. */
export function saleGate(ask: SaleAsk, now: number): string | null {
  const env = keeperEnv();
  if (ask.buyer == null) {
    return env.profile === "mainnet-beta" ? "This deployment checks its caps on every sale: the app must name the buying wallet." : null;
  }
  const d = loadStore();
  const exposure = walletExposure({ wallet: ask.buyer, now, markets: d.markets, events: d.events, sales: d.sales ?? [] });
  return saleRefusal({ payoutUsdc: saleReserveUsdc(), exposure, caps: env.caps });
}

/** Sales that can still pay out: the pool is open, unknown, or resolved YES in the last 24 h. */
export function liveSales(sales: readonly SaleRecord[], markets: Record<string, { resolved: { side: "yes" | "no"; ts: number } | null } | undefined>, now: number): SaleRecord[] {
  return sales.filter((s) => {
    const m = markets[s.pda];
    if (!m) return now - s.ts < 2 * DAY;
    const r = m.resolved;
    return !r || (r.side === "yes" && now - r.ts < DAY);
  });
}

/** Count a sale the gate let through. Kept only while a per-wallet cap is on. */
export function recordSale(ask: SaleAsk, pda: string, now: number): void {
  const env = keeperEnv();
  if (ask.buyer == null) return;
  if (!Number.isFinite(env.caps.maxOpenPayoutPerWalletUsdc) && !Number.isFinite(env.caps.maxPayoutPerWallet24hUsdc)) return;
  const d = loadStore();
  d.sales = [...liveSales(d.sales ?? [], d.markets, now), { wallet: ask.buyer, pda, payoutUsdc: saleReserveUsdc(), ts: now }];
  markDirty();
}
