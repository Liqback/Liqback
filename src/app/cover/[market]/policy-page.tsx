"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Footer } from "@/components/Footer";
import { PoolNotFound } from "@/components/PoolNotFound";
import { pythKnownOff } from "@/components/PythCredit";
import { ShareCard } from "@/components/ShareCard";
import { TopBar } from "@/components/TopBar";
import { SolflareReconnect } from "@/components/SolflareReconnect";
import { Card, Stat, TxLink } from "@/components/ui";
import { useApp } from "@/lib/app-context";
import { predictMarketUrl, SETTLEMENT_LINE, solscanAccount, solscanTx } from "@/lib/config";
import { STATUS_LABEL } from "@/lib/engine/policy";
import { fmtCountdown, fmtCstDateTime, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { useMarket } from "@/lib/use-market";
import { usePolicy } from "@/lib/use-policy";
import { HL_TOUCH_RULE, JUP_TOUCH_RULE } from "@/lib/policy-face";

const SOURCE_LABEL: Record<string, string> = {
  "phoenix-mark": "Phoenix mark price",
  "phoenix-oracle": "Phoenix oracle price",
  "hyperliquid-mark": "Hyperliquid mark price",
  "hyperliquid-trade": "Hyperliquid trade candles (a gap in the samples)",
  "jupiter-oracle": "Jupiter oracle price",
  "jupiter-pyth": "Pyth candles (a gap in the oracle reads)",
  pyth: "Pyth Hermes",
  "demo-sim": "Wick simulator (not a real price)",
};

export default function PolicyPage() {
  const params = useParams<{ market: string }>();
  const pda = params.market;
  const { policies, now, keeper, setShownVenue } = useApp();
  const [confirmExit, setConfirmExit] = useState(false);

  // The live list first; a pool too old for it is asked for by address.
  const { market, source } = useMarket(pda);
  // The footer names the pool's venue ("Liqback for Hyperliquid").
  const poolVenue = market?.venue ?? "phoenix";
  useEffect(() => {
    setShownVenue(poolVenue);
    return () => setShownVenue("phoenix");
  }, [poolVenue, setShownVenue]);
  const policy = useMemo(
    () => [...policies].reverse().find((p) => p.market === pda) ?? null,
    [policies, pda],
  );
  const v = usePolicy(policy);
  /** The payout is real money only once the barrier has been touched. */
  const paidOut = ["triggered", "claimable", "claimed"].includes(v.status) || (v.status === "settling" && Boolean(v.touch));

  const symbol = market?.symbol ?? policy?.symbol ?? "SOL";
  const strike = market?.strike ?? policy?.strike ?? null;
  const endTs = market?.endTs ?? policy?.endTs ?? null;
  const dir = market?.dir ?? (policy ? (policy.side === "long" ? "DN" : "UP") : "DN");
  const demo = market?.demo ?? policy?.demo ?? false;
  const left = endTs ? Math.max(0, endTs - now) : 0;
  const touch = market?.touch ?? null;

  const poolStatus = !market
    ? source === "unknown"
      ? "Unknown pool"
      : source === "unavailable"
        ? "Keeper is not answering — retrying"
        : "Loading…"
    : market.resolved
      ? market.resolved.side === "yes"
        ? "Resolved YES — touched"
        : "Resolved NO — not touched"
      : touch
        ? left > 0
          ? "Touched — payout locked, waiting for expiry"
          : "Touched — keeper is resolving"
        : left > 0
          ? "Open — watching the price"
          : "Closed — keeper is resolving";

  const steps: { title: string; done: boolean; body: React.ReactNode }[] = [
    {
      title: "Pool opened by the keeper",
      done: Boolean(market),
      body: market ? (
        <>
          <span className="mono">{fmtCstDateTime(market.createdAt)}</span>
          {market.createSig && (
            <>
              {" · "}
              <TxLink href={solscanTx(market.createSig)}>createMarket {shortAddr(market.createSig, 6)} ↗</TxLink>
            </>
          )}
        </>
      ) : (
        "—"
      ),
    },
    {
      title: touch ? "Barrier touched — payout locked" : "Barrier touch",
      done: Boolean(touch),
      body: touch ? (
        <>
          <span className="mono">{fmtPrice(symbol, touch.price, 2)}</span> at <span className="mono">{fmtCstDateTime(touch.ts)}</span> ·{" "}
          {SOURCE_LABEL[touch.source] ?? touch.source}
          {touch.memoSig && (
            <>
              {" · "}
              <TxLink href={solscanTx(touch.memoSig)}>on-chain receipt {shortAddr(touch.memoSig, 6)} ↗</TxLink>
            </>
          )}
        </>
      ) : market?.resolved ? (
        "The price never reached the strike during the window."
      ) : (
        "Not touched so far."
      ),
    },
    {
      title: "Resolved on-chain at expiry",
      done: Boolean(market?.resolved),
      body: market?.resolved ? (
        <>
          <span className="mono font-bold">{market.resolved.side.toUpperCase()}</span>
          {market.resolved.sig && (
            <>
              {" · "}
              <TxLink href={solscanTx(market.resolved.sig)}>resolveMarket {shortAddr(market.resolved.sig, 6)} ↗</TxLink>
            </>
          )}
        </>
      ) : endTs ? (
        left > 0 ? (
          <>
            in <span className="mono">{fmtCountdown(left)}</span> — the program only allows resolution after expiry
          </>
        ) : (
          "any second now"
        )
      ) : (
        "—"
      ),
    },
  ];

  // The keeper answered that it knows no pool here, and this browser holds no policy in it: say so, with no
  // explorer link and no empty proof (page.tsx already sent a 404 for an id that is not an address at all).
  if (!market && !policy && source === "unknown") {
    return (
      <>
        <TopBar width="max-w-[1040px]" />
        <main className="mx-auto max-w-[1040px] px-4 pb-4 pt-8 sm:px-6">
          <PoolNotFound address={pda} />
        </main>
        <Footer />
      </>
    );
  }

  return (
    <>
      <TopBar width="max-w-[1040px]" />
      <main className="mx-auto max-w-[1040px] px-4 pb-4 pt-8 sm:px-6">
        <Link href="/" className="mono inline-flex items-center gap-1.5 text-[12px] text-ink-2 underline decoration-ink/30 underline-offset-2">
          <ArrowLeft size={13} aria-hidden /> Back to Liqback
        </Link>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="label">Cover pool</span>
          {!(market || policy) ? null : demo ? (
            <span className="badge">Sandbox pool · wick simulator allowed</span>
          ) : (
            <span className="badge badge-green">Resolves from recorded prices</span>
          )}
        </div>
        <h1 className="font-display mt-2 text-[30px] font-bold leading-tight tracking-tight sm:text-[40px]">
          {strike != null && endTs != null ? (
            <>
              Will {symbol} touch <span className="mono text-orange">{fmtPrice(symbol, strike)}</span> before{" "}
              <span className="mono">{fmtCstDateTime(endTs)}</span>?
            </>
          ) : (
            "Cover pool"
          )}
        </h1>
        <p className="mono mt-2 break-all text-[11.5px] text-ink-3">{market?.name ?? pda}</p>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card className="p-5 sm:p-7 lg:col-span-7">
            <div className="sm:px-3">
              <span className="label">Resolution proof</span>
              <p className="font-display mt-2 text-[19px] font-bold">{poolStatus}</p>
              {/* GUIDE_AND_TOUR_SPEC §3.4. */}
              <p className="mt-1 text-[12.5px] text-ink-2">
                <Link href="/guide#safety" className="underline decoration-orange underline-offset-2 hover:text-orange" data-part="guide-resolution-link">
                  New to this? How resolution works →
                </Link>
              </p>

              <ol className="mt-5 flex flex-col gap-4">
                {steps.map((s, i) => (
                  <li key={s.title} className="flex gap-3">
                    <span
                      className={`mono mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[11px] font-bold ${
                        s.done ? "border-ink bg-orange text-ink" : "border-ink/30 text-ink-3"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <div>
                      <div className={`text-[14px] font-semibold ${s.done ? "text-ink" : "text-ink-3"}`}>{s.title}</div>
                      <div className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{s.body}</div>
                    </div>
                  </li>
                ))}
              </ol>

              <hr className="rule mt-6" />
              <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Stat label="Direction" value={dir === "DN" ? "Down barrier" : "Up barrier"} sub={dir === "DN" ? "protects longs" : "protects shorts"} />
                <Stat label="Path min" value={market?.minPx != null ? fmtPrice(symbol, market.minPx, 2) : "—"} />
                <Stat label="Path max" value={market?.maxPx != null ? fmtPrice(symbol, market.maxPx, 2) : "—"} />
                <Stat label="Samples" value={market ? String(market.samples) : "—"} sub={market?.venue === "hyperliquid" ? "Hyperliquid mark" : market?.venue === "jupiter" ? "Jupiter oracle" : "mark + oracle"} />
              </div>
              {market?.venue === "hyperliquid" ? (
                // A Hyperliquid pool (VENUES.HYPERLIQUID_ENABLED): keeper/hl-watch.ts, docs/MULTI_VENUE.md §4.
                <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3" data-part="touch-rule-hl">
                  {HL_TOUCH_RULE}
                </p>
              ) : market?.venue === "jupiter" ? (
                // A Jupiter pool (VENUES.JUPITER_ENABLED): keeper/jup-watch.ts, docs/MULTI_VENUE.md §9b.
                <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3" data-part="touch-rule-jp">
                  {JUP_TOUCH_RULE}
                </p>
              ) : (
              <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3">
                Touch rule: a down barrier is touched when the Phoenix mark (the price Phoenix liquidates on), or two of
                mark, oracle and Pyth within 0.3% of each other, is at or below the strike in two samples at least 2 seconds
                apart; an up barrier the same way, at or above it. One stray print on one feed does not count.
                {/* Pyth counts only when the keeper has it on (pythEnabled on /api/keeper/state): said once a real keeper answer is in. */}
                {pythKnownOff(keeper) && (
                  <span data-part="pyth-off"> Pyth is off on this beta, so here a touch is the Phoenix mark at or through the strike, in two samples.</span>
                )}
              </p>
              )}
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1">
                <TxLink href={solscanAccount(pda)}>market account on Solscan ↗</TxLink>
                {market && <TxLink href={predictMarketUrl(market.marketId)}>open in Predict reference app ↗</TxLink>}
              </div>
            </div>
          </Card>

          <Card className="p-5 sm:p-7 lg:col-span-5">
            <div className="sm:px-3">
              <span className="label block">Your policy</span>
              {!policy ? (
                <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
                  This browser holds no policy in this pool.{" "}
                  <Link href="/" className="underline decoration-orange underline-offset-2">
                    Arm one on Get Covered
                  </Link>
                  .
                </p>
              ) : (
                <>
                  <div className="font-display mt-2 inline-block rounded-lg border-[1.5px] border-ink bg-orange px-3 py-1.5 text-[16px] font-bold leading-tight">
                    {STATUS_LABEL[v.status]}
                  </div>
                  <div className="mt-5 grid grid-cols-2 gap-4">
                    <Stat
                      label={paidOut ? "Payout" : "Payout if touched"}
                      tone={paidOut ? "green" : undefined}
                      value={<span className="text-[22px] font-bold">{fmtUsd(v.payoutUsdc)}</span>}
                      sub={v.status === "expired" ? "not touched · nothing to claim" : "$1.00 per YES"}
                    />
                    <Stat label="Premium" value={<span className="text-[22px] font-bold">{fmtUsd(v.premiumUsdc)}</span>} sub={`${(v.payoutUsdc / Math.max(v.premiumUsdc, 0.000001)).toFixed(1)}x`} />
                  </div>
                  <div className="mt-4 flex flex-col gap-1.5">
                    {policy.buySig ? <TxLink href={solscanTx(policy.buySig)}>cover tx {shortAddr(policy.buySig, 6)} ↗</TxLink> : null}
                    {policy.claimSig && <TxLink href={solscanTx(policy.claimSig)}>claim tx {shortAddr(policy.claimSig, 6)} ↗</TxLink>}
                    {policy.exitSig && <TxLink href={solscanTx(policy.exitSig)}>exit tx {shortAddr(policy.exitSig, 6)} ↗</TxLink>}
                  </div>

                  <div className="mt-5" aria-live="polite">
                    {v.status === "claimable" && (
                      <button type="button" className="key key-primary w-full py-3.5 text-[15px]" disabled={v.busy !== null || !v.ownsWallet} onClick={() => void v.claim()}>
                        {v.busy === "claim" ? "Claiming…" : `Claim ${fmtUsd(v.payoutUsdc)}`}
                      </button>
                    )}
                    {(v.status === "triggered" || (v.status === "settling" && touch)) && (
                      <button type="button" className="key key-outline w-full py-3.5 text-[15px]" disabled>
                        <span className="mono">{left > 0 ? `Claim in ${fmtCountdown(left)}` : "Keeper is resolving…"}</span>
                      </button>
                    )}
                    {(v.status === "active" || v.status === "triggered") && left > 20 && v.ownsWallet && (
                      <div className="mt-3">
                        {!confirmExit ? (
                          <button type="button" className="mono text-[12px] text-ink-2 underline underline-offset-2" onClick={() => setConfirmExit(true)}>
                            Early exit: sell this cover back to the pool
                          </button>
                        ) : (
                          <div className="rounded-lg border border-ink/30 p-3">
                            <p className="text-[12.5px] leading-snug text-ink-2">
                              Selling now pays the pool&apos;s current price for YES, minus the 2% fee
                              {touch ? " — far less than the $1.00 per YES you can claim at expiry" : ""}. This cannot be undone.
                            </p>
                            <div className="mt-2 flex gap-2">
                              <button type="button" className="key key-ink px-3 py-2 text-[12.5px]" disabled={v.busy !== null} onClick={() => void v.exit()}>
                                {v.busy === "exit" ? "Selling…" : "Sell cover now"}
                              </button>
                              <button type="button" className="key key-outline px-3 py-2 text-[12.5px]" onClick={() => setConfirmExit(false)}>
                                Keep it
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {v.status === "exited" && (
                      <p className="text-[13.5px] leading-snug text-ink-2">
                        Sold back to the pool{policy.proceedsRaw != null ? <> for about <span className="mono font-medium text-ink">{fmtUsd(policy.proceedsRaw / 1_000_000)}</span></> : null}. This cover no longer pays out.
                      </p>
                    )}
                    {!v.ownsWallet && <p className="mt-3 text-[12.5px] text-ink-2">Bought by {shortAddr(policy.wallet)}, which is not the wallet connected here now.</p>}
                    {!v.ownsWallet && <SolflareReconnect wallet={policy.wallet} className="mt-2" />}
                    {v.error && (
                      <p role="alert" className="mt-3 text-[13px] text-red">
                        {v.error}
                      </p>
                    )}
                  </div>
                </>
              )}
              <p className="mt-5 text-[12.5px] font-medium text-ink-2">{SETTLEMENT_LINE}</p>
            </div>
          </Card>
        </div>

        {policy && touch && (
          <section className="mt-5" aria-label="Payout share card">
            <ShareCard policy={policy} touch={touch} liqPrice={null} />
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
