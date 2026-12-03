"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { mapAnchorError, type MarketAccount } from "@pm-amm/sdk";
import { useApp } from "./app-context";
import { landingNow, quoteCover, syntheticMarket, type CoverQuote } from "./engine/quote";
import { DURATION_SECS, type Trigger } from "./engine/strikes";
import type {
  CoverMarketResponse,
  CoverPct,
  DurationPreset,
  KeeperMarket,
  PerpPosition,
  PolicyReceipt,
} from "./types";

export type ActivateStage = "idle" | "opening" | "quoting" | "signing" | "confirming";

export interface CoverState {
  /** The shared pool this position maps onto, if one is open. */
  pool: KeeperMarket | null;
  strike: number | null;
  quote: CoverQuote | null;
  /** True when no pool exists yet and the quote is modelled from the seed. */
  indicative: boolean;
  insurable: boolean;
  /** Why cover cannot be quoted (no liq price, price through the buffer, …). */
  blocker: string | null;
  /** Dollars that cover % applies to: the margin, or the loss at the price-move trigger. */
  coverBaseUsd: number | null;
  loading: boolean;
  stage: ActivateStage;
  error: string | null;
  /** Set when the live quote moved past tolerance: tap again to accept. */
  requote: CoverQuote | null;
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
    return mapped.msg ?? mapped.name;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/user rejected|rejected the request|denied|cancell?ed/i.test(msg)) return "Signature cancelled in the wallet. Nothing was sent.";
  if (/429|Too Many Requests/i.test(msg)) return "Devnet RPC is rate-limiting. Wait a few seconds and tap again.";
  if (/insufficient (funds|lamports)/i.test(msg)) return "The wallet is out of devnet SOL for fees.";
  if (/blockhash|expired|timed out/i.test(msg)) return "Devnet was slow to confirm. Tap again.";
  return msg.length > 160 ? `${msg.slice(0, 160)}…` : msg;
}

export function useCover(
  position: PerpPosition | null,
  duration: DurationPreset,
  coverPct: CoverPct,
  trigger: Trigger = "liq",
): CoverState {
  const { burner, keeper, addPolicy, refreshKeeper, now } = useApp();
  const [stage, setStage] = useState<ActivateStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [requote, setRequote] = useState<CoverQuote | null>(null);
  const busy = useRef(false);

  const demo = position?.source === "simulated";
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
          }
        : null,
    [position?.symbol, position?.side, liq, movePct, duration, demo], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Liquidation cover replaces the margin; price-move cover replaces the loss that move causes.
  const coverBaseUsd = !position ? null : movePct != null ? position.notionalUsd * (movePct / 100) : position.collateralUsd;

  const { data: lookup, mutate: refreshLookup, isLoading } = useSWR<CoverMarketResponse>(
    lookupBody ? ["cover-lookup", JSON.stringify(lookupBody)] : null,
    () => postJson<CoverMarketResponse>("/api/cover/market", { ...lookupBody, findOnly: true }),
    { refreshInterval: 10_000, dedupingInterval: 3000, keepPreviousData: true },
  );

  const pool = lookup?.ok ? lookup.market : null;
  const strike = lookup?.ok ? lookup.market.strike : (lookup?.strike ?? null);

  const client = burner.client;
  const { data: account } = useSWR<MarketAccount | null>(
    pool && client ? ["market-account", pool.pda] : null,
    () => client!.fetchMarket(new PublicKey(pool!.pda)),
    { refreshInterval: 15_000, dedupingInterval: 5000 },
  );

  const maxPayoutUsdc = keeper?.maxPayoutUsdc ?? 500;
  const notFound = lookup && !lookup.ok && lookup.code === "not-found" ? lookup : null;
  const synthetic = useMemo(() => {
    if (!notFound?.seedBps || !notFound.seedUsdc) return null;
    const at = Math.floor(Date.now() / 1000);
    return {
      at,
      market: syntheticMarket({
        seedUsdc: notFound.seedUsdc,
        priceBps: notFound.seedBps,
        durationSecs: DURATION_SECS[duration],
        now: at,
      }),
    };
  }, [notFound?.seedBps, notFound?.seedUsdc, duration]);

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
  const blocker =
    !position
      ? null
      : liq == null && movePct == null
        ? "This position has no liquidation price. Pick a price-move trigger instead."
        : lookup && !lookup.ok && lookup.code === "uninsurable"
          ? lookup.error
          : lookup && !lookup.ok && lookup.code !== "not-found"
            ? lookup.error
            : null;

  const activate = useCallback(async (): Promise<PolicyReceipt | null> => {
    if (busy.current || !position || !lookupBody) return null;
    if (!client || !burner.publicKey) {
      setError("The wallet is still loading.");
      return null;
    }
    busy.current = true;
    setError(null);
    try {
      // 1. find-or-create the shared pool (keeper signs; it is the market authority)
      setStage("opening");
      const res = await postJson<CoverMarketResponse>("/api/cover/market", lookupBody);
      if (!res.ok) {
        setError(res.error);
        return null;
      }
      const market = res.market;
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
        maxPayoutUsdc,
        now: landingNow(),
      });
      if (!q) {
        setError("This pool is too thin to fill the cover right now. Underwriters can deepen it.");
        return null;
      }
      const shown = requote ?? quote;
      if (shown && q.premiumUsdc > shown.premiumUsdc * 1.25 + 1) {
        setRequote(q);
        setError(null);
        return null;
      }
      const balance = burner.balances?.usdc ?? 0;
      if (balance < q.premiumUsdc) {
        setError(`The wallet has ${balance.toFixed(2)} mUSDC; this cover costs ${q.premiumUsdc.toFixed(2)}.`);
        return null;
      }

      // 3. one swap, signed silently by the burner
      setStage("signing");
      const yesAta = getAssociatedTokenAddressSync(fresh.yesMint, burner.publicKey);
      const readYes = () =>
        burner.connection
          .getTokenAccountBalance(yesAta, "confirmed")
          .then((b) => Number(b.value.amount))
          .catch(() => 0); // no YES account yet
      const yesBefore = await readYes();
      const sig = await client.send.swap(pda, "usdcToYes", q.premiumRaw, q.minOutRaw);

      // The receipt records what actually landed in the wallet, not the quote:
      // the claim pays $1.00 per YES held.
      setStage("confirming");
      const filled = (await readYes()) - yesBefore;
      const yesRaw = filled > 0 ? filled : q.outRaw;

      const receipt: PolicyReceipt = {
        id: sig,
        market: market.pda,
        marketId: market.marketId,
        wallet: burner.publicKey.toBase58(),
        symbol: position.symbol,
        side: position.side,
        strike: market.strike,
        endTs: market.endTs,
        demo: market.demo,
        positionSource: position.source,
        leverage: position.leverage,
        collateralUsd: position.collateralUsd,
        coverPct,
        ...(movePct != null ? { movePct } : {}),
        coverBaseUsd: coverBaseUsd ?? position.collateralUsd,
        yesRaw,
        premiumRaw: q.premiumRaw,
        buySig: sig,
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
  }, [position, lookupBody, client, burner, alpha, maxPayoutUsdc, requote, quote, coverPct, movePct, coverBaseUsd, addPolicy, refreshLookup, refreshKeeper]);

  return {
    pool,
    strike,
    quote: requote ?? quote,
    indicative: requote ? false : indicative,
    insurable: Boolean(position && lookupBody && !blocker),
    blocker,
    coverBaseUsd,
    loading: isLoading && !lookup,
    stage,
    error,
    requote,
    activate,
    clearError: () => setError(null),
  };
}
