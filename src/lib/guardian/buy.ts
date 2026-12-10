"use client";

/**
 * F5 Guardian: one cover bought for one position, the same way the Activate button buys it
 * (src/lib/use-cover.ts): the pool comes from the keeper's /api/cover/market (which reads a live
 * position from Phoenix itself and applies every server-side rule), the quote is fresh from the pool
 * account, pull-halt's page checks run on it (a pool the keeper closed is not bought from; a pool
 * priced under the model floor does not sell), one swap is signed by the burner, and the receipt
 * records what landed. Kept apart from use-cover so Guardian stays self-contained; the steps and the
 * rules are the same (src/lib/engine/model-floor.ts).
 */
import { PublicKey, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PmAmmClient } from "@pm-amm/sdk";
import { GUARDIAN } from "@/config/guardian";
import { coverBase } from "@/lib/engine/cover-base";
import { errorText, fundsBlocker, neverSent, recoverLandedSwap } from "@/lib/engine/guards";
import { NO_NEW_POOL } from "@/lib/engine/keeper-status";
import { modelFloorRefusal, poolClosedText } from "@/lib/engine/model-floor";
import { landingNow, quoteCover } from "@/lib/engine/quote";
import { saleQuote } from "@/lib/engine/sale-quote";
import type { CoverMarketResponse, KeeperState, PerpPosition, PolicyReceipt, PriceTick, SignedQuoteResponse, Sym } from "@/lib/types";
import { friendlyError } from "@/lib/use-cover";
import { receiptSource } from "@/lib/venues/meta";
import { floorInputs, hlFeedBlocker, hlSaleHold, saleAuthority, saleVenue, type SampledVenue } from "@/lib/venues/hl-sale";

export interface BuyDeps {
  client: PmAmmClient;
  owner: PublicKey;
  connection: Connection;
  balanceUsd: number | null;
  maxPayoutUsdc: number;
  /** The keeper state (its σ_eff for the model floor) and the live prices, as Activate reads them. */
  keeper: Pick<KeeperState, "risk" | "hlRisk" | "jupRisk"> | null | undefined;
  prices: Partial<Record<Sym, PriceTick>>;
  /** Guardian's own caps, applied to the fresh premium before anything is signed (null: go ahead). */
  premiumCheck: (premiumUsd: number) => string | null;
}

export type BuyResult = { ok: true; receipt: PolicyReceipt; premiumUsd: number } | { ok: false; reason: string };

const postJson = async <T,>(url: string, body: unknown): Promise<T> => {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  return (await res.json()) as T;
};

export async function guardianBuy(position: PerpPosition, d: BuyDeps): Promise<BuyResult> {
  if (position.liqPrice == null || !Number.isFinite(position.liqPrice)) return { ok: false, reason: "This position has no liquidation price." };
  // Cover is sold on Phoenix and simulated positions, and on Hyperliquid's with VENUES.HYPERLIQUID_ENABLED on
  // (src/lib/venues/hl-sale.ts): nothing is bought for any other venue.
  const venue = saleVenue(position);
  if (!venue) return { ok: false, reason: "Cover is not sold on this venue's positions yet." };
  const sampled: SampledVenue | null = venue === "hyperliquid" || venue === "jupiter" ? venue : null;
  // A Hyperliquid or Jupiter cover needs that venue's price fresh (the model floor applies none without it) and the keeper selling.
  const hlHeld = sampled ? (hlFeedBlocker(d.keeper, position.symbol, sampled) ?? hlSaleHold(d.keeper, position.symbol, GUARDIAN.DURATION, sampled)) : null;
  if (hlHeld) return { ok: false, reason: hlHeld };
  const demo = position.source === "simulated";
  const authority = demo ? null : saleAuthority(position);
  const lookup = {
    symbol: position.symbol,
    side: position.side,
    liqPrice: Number(position.liqPrice.toFixed(4)),
    duration: GUARDIAN.DURATION,
    demo,
    // A live position names its account on its venue: the keeper reads it from that venue itself.
    ...(authority ? { authority } : {}),
    // A Hyperliquid position is matched only to Hyperliquid pools, settled on Hyperliquid's mark.
    ...(sampled ? { venue: sampled } : {}),
  };
  try {
    const base = coverBase(position, null);
    const coverBaseUsdc = base.usd > 0 ? base.usd : position.collateralUsd;
    const target = Math.min((GUARDIAN.COVER_PCT / 100) * coverBaseUsdc, d.maxPayoutUsdc);
    if (!(target > 0)) return { ok: false, reason: "This position has no margin to cover." };

    // A signed quote first, as Activate asks for one (P0-3, R-API-3): find the pool or its strike,
    // then the server reads the position from Phoenix itself and signs the payout it allows.
    const found = await postJson<CoverMarketResponse>("/api/cover/market", { ...lookup, findOnly: true });
    const pool = found.ok ? found.market.pda : null;
    const strike = found.ok ? found.market.strike : found.strike;
    if (strike == null) return { ok: false, reason: found.ok ? "No strike for this position." : found.error };
    const signed = await postJson<SignedQuoteResponse>("/api/cover/quote", {
      buyer: d.owner.toBase58(),
      symbol: position.symbol,
      side: position.side,
      duration: GUARDIAN.DURATION,
      demo,
      ...(authority ? { authority } : {}),
      ...(sampled ? { venue: sampled } : {}),
      pool,
      strike,
      payoutUsdc: Number(target.toFixed(6)),
    });
    const sale = saleQuote(signed, demo);
    if (!sale.ok) return { ok: false, reason: sale.error };

    const res = await postJson<CoverMarketResponse>("/api/cover/market", {
      ...lookup,
      buyer: d.owner.toBase58(),
      ...(sale.quote != null ? { quote: sale.quote } : {}),
    });
    if (!res.ok) return { ok: false, reason: res.code === "underfunded" ? NO_NEW_POOL : res.error };
    const market = res.market;
    // Never a pool that settles on another venue's price than the position's own.
    if ((market.venue ?? "phoenix") !== venue) return { ok: false, reason: "The keeper named a pool on another venue's price. Nothing was bought." };
    // A pool the keeper has closed (touched, halt zone, crisis) is never bought from.
    const closed = poolClosedText(market);
    if (closed) return { ok: false, reason: closed };
    const pda = new PublicKey(market.pda);
    const fresh = await d.client.fetchMarket(pda);
    if (!fresh) return { ok: false, reason: "The cover pool is not visible on devnet yet." };
    const q = quoteCover({
      market: fresh,
      marginUsdc: position.collateralUsd,
      coverBaseUsdc,
      alpha: GUARDIAN.COVER_PCT / 100,
      notionalUsd: position.notionalUsd,
      // Never more than the signed quote allows (the verified margin).
      maxPayoutUsdc: Math.min(d.maxPayoutUsdc, signed?.ok ? signed.payoutUsdc : target),
      now: landingNow(),
      // At the cap, sized at the real time so the landed payout never goes over it.
      capAt: Math.floor(Date.now() / 1000),
    });
    if (!q) return { ok: false, reason: "The pool is too thin to fill this cover right now." };
    // Model floor (R-PRICE-1), as Activate applies it: never buy cover cheaper than the odds of a touch, on the venue
    // whose price settles the pool.
    const at = floorInputs(market, d.keeper, d.prices);
    const floor = modelFloorRefusal({
      poolPrice: q.poolPrice,
      spot: at.spot,
      strike: market.strike,
      sigma: at.sigma,
      secsLeft: market.endTs - landingNow(),
      mult: at.mult,
      lead: at.lead,
    });
    if (floor) return { ok: false, reason: floor };
    const capped = d.premiumCheck(q.premiumUsdc);
    if (capped) return { ok: false, reason: capped };
    const short = fundsBlocker(d.balanceUsd, q.premiumUsdc);
    if (short) return { ok: false, reason: short };

    const yesAta = getAssociatedTokenAddressSync(fresh.yesMint, d.owner);
    const readYes = () =>
      d.connection
        .getTokenAccountBalance(yesAta, "confirmed")
        .then((b) => Number(b.value.amount))
        .catch(() => 0);
    const yesBefore = await readYes();
    let sig: string | null;
    let recovered: number | null = null;
    try {
      sig = await d.client.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);
    } catch (e) {
      // A send can throw after the swap landed (lost confirmation): check the wallet before calling it failed.
      if (neverSent(errorText(e))) throw e;
      const landed = await recoverLandedSwap({
        before: yesBefore,
        readBalance: () => d.connection.getTokenAccountBalance(yesAta, "confirmed").then((b) => Number(b.value.amount)),
        latestSignature: () => d.connection.getSignaturesForAddress(yesAta, { limit: 1 }).then((r) => r[0]?.signature ?? null),
      });
      if (!landed) throw e;
      sig = landed.sig;
      recovered = landed.filled;
    }
    const filled = recovered ?? (await readYes()) - yesBefore;
    const receipt: PolicyReceipt = {
      id: sig ?? `recovered:${market.pda}:${Date.now()}`,
      market: market.pda,
      marketId: market.marketId,
      wallet: d.owner.toBase58(),
      symbol: position.symbol,
      side: position.side,
      strike: market.strike,
      endTs: market.endTs,
      demo: market.demo,
      positionSource: receiptSource(position.source),
      // A live position's account on its venue, id and size; a simulation's own id, so its cover never reads as another's.
      ...(authority
        ? { positionAuthority: authority, positionId: position.id, sizeBase: position.sizeBase }
        : { positionId: position.id }),
      ...(position.marginShared != null && position.marginShared > 1 ? { marginShared: position.marginShared } : {}),
      leverage: position.leverage,
      collateralUsd: position.collateralUsd,
      ...(position.entryPrice > 0 ? { entryPrice: position.entryPrice } : {}),
      liqPrice: position.liqPrice,
      coverPct: GUARDIAN.COVER_PCT,
      coverBaseUsd: base.usd > 0 ? base.usd : position.collateralUsd,
      yesRaw: filled > 0 ? filled : q.outRaw,
      premiumRaw: q.premiumRaw,
      buySig: sig ?? "",
      createdAt: Math.floor(Date.now() / 1000),
    };
    return { ok: true, receipt, premiumUsd: q.premiumUsdc };
  } catch (e) {
    return { ok: false, reason: friendlyError(e) };
  }
}
