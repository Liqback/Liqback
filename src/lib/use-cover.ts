"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { mapAnchorError, type MarketAccount } from "@pm-amm/sdk";
import { ANY_POSITION } from "@/config/any-position";
import { useApp } from "./app-context";
import { coverBase, type CoverBaseKind } from "./engine/cover-base";
import { errorText, feedBlocker, fundsBlocker, neverSent, recoverLandedSwap, transportErrorCopy } from "./engine/guards";
import { singleFlight } from "./in-flight";
import { indicativeSeed, landingNow, quoteCover, syntheticMarket, type CoverQuote, type PoolSeed } from "./engine/quote";
import { busyMultFrom, modelFloorRefusal, poolClosedText, sigmaEffFrom } from "./engine/model-floor";
import { DURATION_SECS, type Trigger } from "./engine/strikes";
import { NO_NEW_POOL, newPoolBlocker } from "./engine/keeper-status";
import { indicativeWhilePaused } from "./engine/indicative";
import { tooSmallCardText, verifyMargin } from "./risk/margin";
import { dayCoverBlocker, lastMinuteBlocker, regimeRefusal, saleFeedBlocker, unmeasuredLiveRefusal } from "./risk/regime";
import { modePayoutCap, openAssetsLine, surgeWindowBlocker } from "./risk/modes";
import { saleQuote } from "./engine/sale-quote";
import { isAssetCapRefusal, nextPoolCloses, poolFullText } from "./engine/pool-full";
import type {
  CoverMarketResponse,
  CoverPct,
  DurationPreset,
  KeeperMarket,
  PerpPosition,
  PolicyReceipt,
  SignedQuoteResponse,
} from "./types";
import { receiptSource } from "@/lib/venues/meta";
import { floorInputs, hlFeedBlocker, hlSaleHold, saleAuthority, saleVenue, saleVenueName, type SampledVenue } from "@/lib/venues/hl-sale";

export type ActivateStage = "idle" | "opening" | "quoting" | "signing" | "confirming";

export interface CoverState {
  /** The shared pool this position maps onto, if one is open. */
  pool: KeeperMarket | null;
  strike: number | null;
  quote: CoverQuote | null;
  /** True when no pool exists yet and the quote is modelled from the seed. */
  indicative: boolean;
  /** REGIME_BACKTEST §5 item 5: the busy-side multiplier on this cover's side (1 = no surcharge; demo always 1). */
  busyMult: number;
  /** Unix seconds when the live pool's reserves were last read from chain (null for an indicative quote). */
  poolReadAt: number | null;
  insurable: boolean;
  /** Why cover cannot be quoted (no liq price, price through the buffer, …). */
  blocker: string | null;
  /** While a live position's asset is paused: the assets that still sell cover, in words (spec §4.5 item 4). */
  openAssets: string | null;
  /** Dollars that cover % applies to: the margin, the loss at the price-move trigger, or (cross margin) this position's loss at liquidation. */
  coverBaseUsd: number | null;
  /** Which of those it is: the card words itself by it. */
  coverBaseKind: CoverBaseKind;
  loading: boolean;
  stage: ActivateStage;
  error: string | null;
  /** Set when the live quote moved past tolerance: tap again to accept. */
  requote: CoverQuote | null;
  /** The simulated preset: no Phoenix margin check applies (badged on the card). */
  marginExempt: boolean;
  /** A live position under the margin cover needs is on the card, and that is what stops Activate. */
  tooSmall: boolean;
  /** Finding 9: the asset is at its per-asset cap until this time (unix seconds): the key reads "Full until …". */
  fullUntil: number | null;
  /**
   * FINAL_SWEEP J3: the simulated preset on an asset in a circuit breaker, while the keeper's sandbox keeps
   * running (devnet, /state demoInCrisis). The card badges it and calls the price a sandbox price.
   */
  sandboxInCrisis: boolean;
  /** FINAL_SWEEP J4: a live position whose asset is in a circuit breaker. Activate reads "Paused by circuit breaker". */
  pausedByBreaker: boolean;
  /** J4: what the cover would cost once it resumes (a model figure, not for sale), or why there is none. */
  indicativePaused: string | null;
  /**
   * J3's fallback: the simulated preset cannot run right now (the sandbox is paused with live cover, or
   * the keeper cannot open a pool). Why, for Preview mode, which plays a recorded devnet cycle instead.
   */
  previewWhy: string | null;
  activate: () => Promise<PolicyReceipt | null>;
  clearError: () => void;
}

const postJson = async <T,>(url: string, body: unknown): Promise<T> => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return (await res.json()) as T;
};

export function friendlyError(e: unknown): string {
  const mapped = mapAnchorError(e);
  if (mapped) {
    if (mapped.name === "SlippageExceeded") return "Price moved while signing. Tap again for a fresh quote.";
    if (mapped.name === "MarketExpired") return "That cover window just closed. Tap again to open a new one.";
    // The keeper pulled its liquidity (touch, halt zone, crisis, or a sandbox pool that sat unsold): the pool has nothing left to trade against.
    if (mapped.name === "InsufficientLiquidity") {
      return "This pool is closed: the keeper withdrew its liquidity (it was touched, came too close to its trigger, or sat unsold). Cover already bought still pays if it is touched.";
    }
    return mapped.msg ?? mapped.name;
  }
  // A wallet can reject with a plain object; String() of that reads "[object Object]".
  const msg = errorText(e) || "The wallet reported an error without saying what went wrong. Check the wallet and tap again.";
  const known = transportErrorCopy(msg);
  if (known) return known;
  return msg.length > 160 ? `${msg.slice(0, 160)}…` : msg;
}

export function useCover(
  position: PerpPosition | null,
  duration: DurationPreset,
  coverPct: CoverPct,
  trigger: Trigger = "liq",
): CoverState {
  const { burner, keeper, addPolicy, refreshKeeper, now, feed, prices } = useApp();
  const [stage, setStage] = useState<ActivateStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [requote, setRequote] = useState<CoverQuote | null>(null);
  // Finding 9: the asset is at its per-asset cap until this pool closes (unix seconds), as /state lists it.
  const [fullUntil, setFullUntil] = useState<number | null>(null);
  const busy = useRef(false);
  const [poolRead, setPoolRead] = useState<{ pda: string; at: number } | null>(null);

  const demo = position?.source === "simulated";
  // The venue whose pools sell this cover: Phoenix, or Hyperliquid (VENUES.HYPERLIQUID_ENABLED, off). Null: none.
  // A typed-in position (Any position mode) is sold on Phoenix pools: its cover pays on Phoenix's price.
  const venue = position ? saleVenue(position) : null;
  // A pool on a venue whose price the keeper samples itself (Hyperliquid, Jupiter: VENUES switches, off), not Phoenix's.
  const sampled: SampledVenue | null = venue === "hyperliquid" || venue === "jupiter" ? venue : null;
  const hl = sampled != null;
  /** Any position mode: typed in, nothing read. Liquidation cover only, at the mode's own cap (src/config/any-position.ts). */
  const declared = position?.source === "declared";
  // A typed-in position has no account (saleAuthority gives none for it).
  const posAccount = position && !demo ? saleAuthority(position) : null;
  const liq = position?.liqPrice ?? null;
  const movePct = trigger === "liq" ? null : trigger;
  const lookupBody = useMemo(
    () =>
      position && (liq != null || movePct != null)
        ? {
            symbol: position.symbol,
            side: position.side,
            ...(liq != null ? { liqPrice: Number(liq.toFixed(4)) } : {}),
            ...(movePct != null ? { movePct } : {}),
            duration,
            demo,
            // A live position names its account on its venue: before opening a pool the keeper reads the
            // position from that venue itself instead of taking this page's liquidation price.
            ...(posAccount ? { authority: posAccount } : {}),
            // A Hyperliquid position is matched only to Hyperliquid pools, settled on Hyperliquid's mark.
            ...(sampled ? { venue: sampled } : {}),
            // A typed-in position names no account: the keeper takes its liquidation price as typed, on a quote
            // signed for a typed-in position only (keeper/quote-check.ts).
            ...(declared ? { declared: true as const } : {}),
          }
        : null,
    [position?.symbol, position?.side, posAccount, hl, liq, movePct, duration, demo, declared], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Liquidation cover replaces the margin; price-move cover replaces the loss that move causes. On a
  // position that shares its collateral (cross margin) there is no margin of its own to replace:
  // liquidation cover replaces what the position loses on the way to its liquidation price.
  const base = useMemo(
    () => (position ? coverBase(position, movePct) : null),
    [position?.notionalUsd, position?.collateralUsd, position?.sizeBase, position?.markPrice, position?.liqPrice, position?.marginShared, movePct], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const coverBaseUsd = base?.usd ?? null;
  const coverBaseKind: CoverBaseKind = base?.kind ?? "margin";

  // A missing or stale price blocks quoting and arming outright: Phoenix's, or for a Hyperliquid position the
  // Hyperliquid mark the keeper last read (its pools settle on that, never on Phoenix's).
  const stale = position ? (sampled ? hlFeedBlocker(keeper, position.symbol, sampled) : feedBlocker(position.symbol, feed[position.symbol])) : null;
  // P0-3: no sale on a price older than 10 s (R-DATA-1), and none while the asset is in CRISIS (R-VOL-1).
  // REGIME_BACKTEST §5 item 4: no live 24h cover while the asset is ELEVATED.
  // RISK_MODES_V2: the asset's mode on /state (absent with the flag off: every rule as today).
  // Phoenix's regime and modes are Phoenix's: a Hyperliquid cover answers to Hyperliquid's risk view (`hlRisk`) alone.
  const assetMode = position && !hl ? (keeper?.risk?.[position.symbol]?.mode?.mode ?? null) : null;
  const regime = position && !hl ? keeper?.risk?.[position.symbol]?.regime : undefined;
  // FINAL_SWEEP J3: the keeper's sandbox keeps selling during a circuit breaker (devnet only, /state demoInCrisis).
  const sandboxInCrisis = demo && regime === "CRISIS" && keeper?.demoSimEnabled === true && keeper?.demoInCrisis === true;
  // The circuit breaker's own refusal (CRISIS), apart from the other holds, so the card can tell it apart.
  const crisisHold =
    position && !hl
      ? regimeRefusal(position.symbol, {
          regime: regime ?? null,
          reason: keeper?.risk?.[position.symbol]?.regimeReason ?? null,
          markStuck: keeper?.risk?.[position.symbol]?.markStuck ?? null,
        })
      : null;
  // After a keeper restart, while the asset's volatility is measured again: no live cover (the sandbox sells).
  // Any regime the keeper reports as not measured (null) holds, with or without a time, as the keeper's own
  // guard does; a keeper that reports no regime at all (an older one) is not held here.
  const measuringHold =
    position && !demo && !hl && regime === null
      ? unmeasuredLiveRefusal(position.symbol, keeper?.risk?.[position.symbol] ?? { regime: null }, Math.floor(Date.now() / 1000))
      : null;
  const saleHold = !position
    ? null
    : hl
      ? // The keeper's own refusal for the asset on Hyperliquid (a move or volatility crisis, volatility being measured), or 24h.
        hlSaleHold(keeper, position.symbol, duration, sampled ?? undefined)
      : (saleFeedBlocker(position.symbol, feed[position.symbol]?.ageSecs) ??
      (sandboxInCrisis ? null : crisisHold) ??
      measuringHold ??
      dayCoverBlocker(position.symbol, duration, demo, regime) ??
      surgeWindowBlocker(position.symbol, assetMode, duration, demo));

  // The seed of the last "no pool yet" answer, filed under the exact cover it answered (see indicativeSeed).
  const lookupKey = lookupBody ? JSON.stringify(lookupBody) : null;
  const [lastSeed, setLastSeed] = useState<(PoolSeed & { key: string }) | null>(null);
  const { data: lookup, mutate: refreshLookup, isLoading } = useSWR<CoverMarketResponse>(
    lookupKey && !stale ? ["cover-lookup", lookupKey] : null,
    async ([, key]: [string, string]) => {
      const r = await postJson<CoverMarketResponse>("/api/cover/market", { ...JSON.parse(key), findOnly: true });
      if (!r.ok && r.code === "not-found" && r.seedBps && r.seedUsdc) setLastSeed({ key, seedBps: r.seedBps, seedUsdc: r.seedUsdc });
      return r;
    },
    { refreshInterval: 10_000, dedupingInterval: 3000, keepPreviousData: true },
  );

  const pool = lookup?.ok ? lookup.market : null;
  const strike = lookup?.ok ? lookup.market.strike : (lookup?.strike ?? null);

  const client = burner.client;
  const { data: account } = useSWR<MarketAccount | null>(
    pool && client ? ["market-account", pool.pda] : null,
    () => client!.fetchMarket(new PublicKey(pool!.pda)),
    {
      refreshInterval: 15_000,
      dedupingInterval: 5000,
      onSuccess: (data) => {
        if (data && pool) setPoolRead({ pda: pool.pda, at: Math.floor(Date.now() / 1000) });
      },
    },
  );

  // SURGE: one live cover pays at most a third of the usual cap (the keeper refuses more).
  const maxPayoutUsdc = Math.min(
    modePayoutCap(keeper?.maxPayoutUsdc ?? 500, assetMode, demo),
    declared ? ANY_POSITION.MAX_PAYOUT_USDC : Infinity,
  );
  const notFound = lookup && !lookup.ok && lookup.code === "not-found" ? lookup : null;
  const seed = indicativeSeed({
    notFound,
    lastSeed: lastSeed?.key === lookupKey ? lastSeed : null,
    pool,
    poolRead: account != null,
    now,
  });
  const seedBps = seed?.seedBps ?? null;
  const seedUsdc = seed?.seedUsdc ?? null;
  const synthetic = useMemo(() => {
    if (!seedBps || !seedUsdc) return null;
    const at = Math.floor(Date.now() / 1000);
    return {
      at,
      market: syntheticMarket({
        seedUsdc,
        priceBps: seedBps,
        durationSecs: DURATION_SECS[duration],
        now: at,
      }),
    };
  }, [seedBps, seedUsdc, duration]);

  const alpha = coverPct / 100;
  const quote = useMemo<CoverQuote | null>(() => {
    if (!position || coverBaseUsd == null) return null;
    const base = {
      marginUsdc: position.collateralUsd,
      coverBaseUsdc: coverBaseUsd,
      alpha,
      notionalUsd: position.notionalUsd,
      maxPayoutUsdc,
    };
    try {
      if (pool && account) return quoteCover({ ...base, market: account, now });
      if (synthetic) return quoteCover({ ...base, market: synthetic.market, now: synthetic.at });
    } catch {
      return null;
    }
    return null;
    // `now` re-prices the live pool every second as L_eff decays.
  }, [position?.collateralUsd, coverBaseUsd, position?.notionalUsd, alpha, maxPayoutUsdc, pool, account, synthetic, now]); // eslint-disable-line react-hooks/exhaustive-deps

  const indicative = !(pool && account) && Boolean(synthetic);
  // A pool the keeper has closed is never quoted; a live pool priced under the model floor does not sell.
  const closedText = pool ? poolClosedText(pool) : null;
  // On the venue that settles the pool: Hyperliquid's price and σ for a Hyperliquid pool, Phoenix's otherwise.
  const floorAt = pool ? floorInputs(pool, keeper, prices) : null;
  const floorText =
    pool && account && quote && !requote && floorAt
      ? modelFloorRefusal({
          poolPrice: quote.poolPrice,
          spot: floorAt.spot,
          strike: pool.strike,
          sigma: floorAt.sigma,
          secsLeft: pool.endTs - now,
          mult: floorAt.mult,
          lead: floorAt.lead,
        })
      : null;
  // REGIME_BACKTEST §5 item 5: the busy-side multiplier on this cover's side, for the quote breakdown (1 = none).
  const busyMult = position && !hl && !(pool?.demo ?? demo) ? busyMultFrom(keeper, position.symbol, position.side === "long" ? "DN" : "UP") : 1;
  // R-HALT-3: the last minute before a pool's end sells nothing.
  const lastMinute = pool ? lastMinuteBlocker(pool.endTs, now) : null;
  // R-GAME-1/2: the server's margin check, run early on this page's copy of the position so the card
  // says why before Activate (the server runs it again on its own Phoenix read). Not for the simulated preset.
  const marginCheck =
    position && (position.source === "phoenix-live" || (sampled && position.source === `${sampled}-live`))
      ? verifyMargin({ positions: [position], symbol: position.symbol, side: position.side, payoutUsdc: 1, ...(sampled ? { venueName: saleVenueName(sampled) } : {}) })
      : null;
  // Under the margin cover needs: the card says so with the way forward, and offers the demo position instead.
  const tooSmall = Boolean(position && marginCheck && !marginCheck.ok && marginCheck.code === "collateral");
  const marginText = marginCheck && !marginCheck.ok ? (tooSmall && position ? tooSmallCardText(position.collateralUsd) : marginCheck.error) : null;
  const blocker =
    !position
      ? null
      : stale
        ? stale
        : // The position's own refusal before an asset's pause: it is still true when the pause lifts.
          marginText
          ? marginText
        : saleHold
          ? saleHold
        : liq == null && movePct == null
        ? "This position has no liquidation price. Pick a price-move trigger instead."
        : base?.kind === "liq-loss" && !(base.usd > 0)
          ? "What this position would lose at its liquidation price cannot be worked out right now. Pick a price-move trigger instead."
        : lookup && !lookup.ok && lookup.code === "uninsurable"
          ? lookup.error
          : lookup && !lookup.ok && lookup.code !== "not-found"
            ? lookup.error
            : closedText
              ? closedText
              : lastMinute
                ? lastMinute
              : floorText
                ? floorText
                : newPoolBlocker(keeper, lookup);

  // FINAL_SWEEP J4: a live position on an asset in a circuit breaker. In place of a quote, what the
  // cover would cost once it resumes: the keeper's opening price at today's σ_eff, never on a stale input.
  const pausedByBreaker = !demo && crisisHold != null && blocker === crisisHold;
  const reportedSigma = position ? keeper?.risk?.[position.symbol]?.sigmaEff : undefined;
  const indicativePaused =
    pausedByBreaker && position
      ? indicativeWhilePaused({
          symbol: position.symbol,
          side: position.side,
          duration,
          liqPrice: liq,
          movePct,
          spot: prices[position.symbol]?.mark ?? null,
          spotAgeSecs: feed[position.symbol]?.ageSecs ?? null,
          sigmaEff: typeof reportedSigma === "number" && Number.isFinite(reportedSigma) ? sigmaEffFrom(keeper, position.symbol) : null,
          sigmaAgeSecs: keeper?.risk?.[position.symbol]?.feedAgeSecs ?? null,
          payoutUsd: coverBaseUsd != null ? Math.min(coverBaseUsd * alpha, maxPayoutUsdc) : null,
          now,
          seedFloor: keeper?.seedFloor === "tail" ? "tail" : "fixed",
        }).text
      : null;
  // J3's fallback: the simulated preset cannot run (the sandbox is paused with live cover, or the keeper
  // cannot open a pool): Preview mode plays a cycle the keeper already ran on devnet.
  const demoPaused = demo && !sandboxInCrisis && crisisHold != null && blocker === crisisHold;
  const previewWhy = demo && blocker != null && (demoPaused || blocker === NO_NEW_POOL) ? blocker : null;

  const activate = useCallback(async (): Promise<PolicyReceipt | null> => {
    if (busy.current || !position || !lookupBody) return null;
    // Cover is sold on Phoenix and simulated positions, and on Hyperliquid's with VENUES.HYPERLIQUID_ENABLED on
    // (src/lib/venues/hl-sale.ts): nothing is bought for any other venue.
    if (!venue) return null;
    if (!client || !burner.publicKey) {
      setError("The wallet is still loading.");
      return null;
    }
    if (stale || saleHold) {
      setError(stale ?? saleHold);
      return null;
    }
    const owner = burner.publicKey;
    busy.current = true;
    setError(null);
    // "tx:" flights lock the wallet controls: the wallet cannot be swapped under a transaction.
    return singleFlight("tx:activate", async () => {
    try {
      // 0. a signed quote: the server reads the position from Phoenix itself and checks the cover
      //    against the verified margin (R-GAME-1/2); the keeper wants it with the sale (R-API-3).
      setStage("opening");
      const target = Math.min(alpha * (coverBaseUsd ?? position.collateralUsd), maxPayoutUsdc);
      if (strike == null || !(target > 0)) {
        setError("Still finding a cover pool. Tap again in a moment.");
        return null;
      }
      const signed = await postJson<SignedQuoteResponse>("/api/cover/quote", {
        buyer: owner.toBase58(),
        symbol: lookupBody.symbol,
        side: lookupBody.side,
        ...(lookupBody.movePct != null ? { movePct: lookupBody.movePct } : {}),
        duration: lookupBody.duration,
        demo: lookupBody.demo,
        ...(lookupBody.authority ? { authority: lookupBody.authority } : {}),
        ...(lookupBody.venue ? { venue: lookupBody.venue } : {}),
        ...(lookupBody.declared ? { declared: true } : {}),
        pool: pool?.pda ?? null,
        strike,
        payoutUsdc: Number(target.toFixed(6)),
      });
      // Unsigned only for the simulated preset on a deployment with no quote key (./engine/sale-quote).
      const sale = saleQuote(signed, lookupBody.demo);
      if (!sale.ok) {
        setError(sale.error);
        return null;
      }

      // 1. find-or-create the shared pool (keeper signs; it is the market authority)
      const res = await postJson<CoverMarketResponse>("/api/cover/market", {
        ...lookupBody,
        buyer: owner.toBase58(),
        ...(sale.quote != null ? { quote: sale.quote } : {}),
      });
      if (!res.ok) {
        // A pool that changed since the lookup: read it again so the next tap quotes the right one.
        if (res.code === "quote") void refreshLookup();
        // The keeper's own words for this one are "Could not open a cover pool: keeper is low on devnet SOL (0.050)".
        if (isAssetCapRefusal(res.error)) {
          const nowSecs = Math.floor(Date.now() / 1000);
          const closes = nextPoolCloses(keeper?.markets, position.symbol, Boolean(lookupBody.demo), nowSecs);
          setFullUntil(closes);
          setError(poolFullText(position.symbol, closes, nowSecs));
          return null;
        }
        setError(res.code === "underfunded" ? NO_NEW_POOL : res.error);
        return null;
      }
      const market = res.market;
      // Never a pool that settles on another venue's price than the position's own.
      if ((market.venue ?? "phoenix") !== venue) {
        setError("The keeper named a pool on another venue's price. Nothing was bought. Tap again.");
        return null;
      }
      const closed = poolClosedText(market) ?? lastMinuteBlocker(market.endTs, landingNow());
      if (closed) {
        setError(closed);
        return null;
      }
      const pda = new PublicKey(market.pda);

      // 2. fresh quote from the real account, right before signing
      setStage("quoting");
      const fresh = await client.fetchMarket(pda);
      if (!fresh) {
        setError("The cover pool is not visible on devnet yet. Tap again in a moment.");
        return null;
      }
      const q = quoteCover({
        market: fresh,
        marginUsdc: position.collateralUsd,
        coverBaseUsdc: coverBaseUsd ?? position.collateralUsd,
        alpha,
        notionalUsd: position.notionalUsd,
        // Never more than the signed quote allows (the verified margin, trimmed when it moved).
        maxPayoutUsdc: Math.min(maxPayoutUsdc, signed?.ok ? signed.payoutUsdc : target),
        now: landingNow(),
        // At the cap, sized at the real time so the landed payout never goes over it.
        capAt: Math.floor(Date.now() / 1000),
      });
      if (!q) {
        setError("This pool is too thin to fill the cover right now. Underwriters can deepen it.");
        return null;
      }
      // Model floor (R-PRICE-1): never sell cover cheaper than the odds of a touch at the live price, on the venue
      // whose price settles the pool.
      const at = floorInputs(market, keeper, prices);
      const floor = modelFloorRefusal({
        poolPrice: q.poolPrice,
        spot: at.spot,
        strike: market.strike,
        sigma: at.sigma,
        secsLeft: market.endTs - landingNow(),
        mult: at.mult,
        lead: at.lead,
      });
      if (floor) {
        setError(floor);
        return null;
      }
      const shown = requote ?? quote;
      if (shown && q.premiumUsdc > shown.premiumUsdc * 1.25 + 1) {
        setRequote(q);
        setError(null);
        return null;
      }
      const short = fundsBlocker(burner.balances?.usdc, q.premiumUsdc);
      if (short) {
        setError(short);
        return null;
      }

      // 3. one swap, signed silently by the burner
      setStage("signing");
      const yesAta = getAssociatedTokenAddressSync(fresh.yesMint, owner);
      const readYes = () =>
        burner.connection
          .getTokenAccountBalance(yesAta, "confirmed")
          .then((b) => Number(b.value.amount))
          .catch(() => 0); // no YES account yet
      const yesBefore = await readYes();
      let sig: string | null;
      let recovered: number | null = null;
      try {
        sig = await client.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);
      } catch (e) {
        // A send can throw after the swap landed (lost confirmation on a rate-limited RPC).
        // Check the wallet before the user is ever asked to pay twice.
        if (neverSent(errorText(e))) throw e;
        setStage("confirming");
        const landed = await recoverLandedSwap({
          before: yesBefore,
          readBalance: () => burner.connection.getTokenAccountBalance(yesAta, "confirmed").then((b) => Number(b.value.amount)),
          latestSignature: () => burner.connection.getSignaturesForAddress(yesAta, { limit: 1 }).then((r) => r[0]?.signature ?? null),
        });
        if (!landed) throw e;
        sig = landed.sig;
        recovered = landed.filled;
      }

      // The receipt records what actually landed in the wallet, not the quote:
      // the claim pays $1.00 per YES held.
      setStage("confirming");
      const filled = recovered ?? (await readYes()) - yesBefore;
      const yesRaw = filled > 0 ? filled : q.outRaw;

      const receipt: PolicyReceipt = {
        id: sig ?? `recovered:${market.pda}:${Date.now()}`,
        market: market.pda,
        marketId: market.marketId,
        wallet: owner.toBase58(),
        symbol: position.symbol,
        side: position.side,
        strike: market.strike,
        endTs: market.endTs,
        demo: market.demo,
        positionSource: receiptSource(position.source),
        // A live position's account on its venue (0x in lower case on Hyperliquid), its id and size.
        ...(position.source !== "simulated" && posAccount
          ? { positionAuthority: posAccount, positionId: position.id, sizeBase: position.sizeBase }
          : {}),
        ...(position.marginShared != null && position.marginShared > 1 ? { marginShared: position.marginShared } : {}),
        leverage: position.leverage,
        collateralUsd: position.collateralUsd,
        ...(position.entryPrice > 0 ? { entryPrice: position.entryPrice } : {}),
        ...(position.liqPrice != null && Number.isFinite(position.liqPrice) ? { liqPrice: position.liqPrice } : {}),
        coverPct,
        ...(movePct != null ? { movePct } : {}),
        coverBaseUsd: coverBaseUsd ?? position.collateralUsd,
        yesRaw,
        premiumRaw: q.premiumRaw,
        buySig: sig ?? "",
        createdAt: Math.floor(Date.now() / 1000),
      };
      addPolicy(receipt);
      setRequote(null);
      void burner.refresh();
      void refreshLookup();
      refreshKeeper();
      return receipt;
    } catch (e) {
      setError(friendlyError(e));
      return null;
    } finally {
      busy.current = false;
      setStage("idle");
    }
    });
  }, [position, venue, posAccount, lookupBody, stale, saleHold, client, burner, alpha, maxPayoutUsdc, requote, quote, coverPct, movePct, coverBaseUsd, addPolicy, refreshLookup, refreshKeeper, keeper, prices, strike, pool]);

  return {
    pool,
    strike,
    quote: requote ?? quote,
    indicative: requote ? false : indicative,
    poolReadAt: pool && account && poolRead?.pda === pool.pda ? poolRead.at : null,
    insurable: Boolean(position && lookupBody && !blocker),
    openAssets:
      position && !demo && !hl && blocker
        ? openAssetsLine(position.symbol, keeper?.risk, (s) => feedBlocker(s, feed[s]) == null && saleFeedBlocker(s, feed[s]?.ageSecs) == null)
        : null,
    blocker,
    coverBaseUsd,
    coverBaseKind,
    loading: isLoading && !lookup,
    stage,
    error,
    requote,
    marginExempt: demo,
    tooSmall: tooSmall && blocker === marginText,
    fullUntil: fullUntil != null && fullUntil > now ? fullUntil : null,
    sandboxInCrisis,
    pausedByBreaker,
    indicativePaused,
    previewWhy,
    busyMult,
    activate,
    clearError: () => setError(null),
  };
}
