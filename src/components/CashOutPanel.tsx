"use client";

/**
 * F2 Cash-Out Now, parts (a) and (b), on an armed policy whose pool is still trading:
 *  - the cover value meter: exactly what the pool would pay for this policy's YES right now
 *    (quoteSwap yesToUsdc, 2% fee included), with the pool's market-implied touch chance;
 *  - sell back: a two-step confirm that shows that quote and the 1% slippage floor the swap sends.
 * A touched pool, or one the keeper pulled its liquidity from (pull-halt's `pull`), does not buy cover
 * back, so there the panel says the cover pays at expiry instead. A crisis pause on the asset or a
 * keeper-wide halt only adds a note while the pool still trades (in a crisis the keeper pulls the pool). Mounted by CoverCard's PolicyPanel; the rules live in src/lib/engine/cover-value.ts.
 */
import { useEffect, useState } from "react";
import useSWR from "swr";
import { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import { CASHOUT, CASHOUT_COPY, cashoutConfirmLine, cashoutHaltLine, cashoutKeepLine, cashoutValueLine } from "@/config/cashout";
import { InfoTip } from "./InfoTip";
import { slowSellLine } from "@/lib/engine/sold-back";
import { useApp } from "@/lib/app-context";
import { coverValue, readPoolTrading, readRiskSignals, sellBackGate, type PoolTrading } from "@/lib/engine/cover-value";
import { exitFeeLine, exitTerms } from "@/lib/engine/exit-fee";
import { LP_LEVERS } from "@/config/lp-levers";
import { fmtCountdown, fmtCstClock, fmtPrice, fmtUsd } from "@/lib/format";
import type { PolicyReceipt } from "@/lib/types";
import type { PolicyView } from "@/lib/use-policy";

const usd = (raw: number) => fmtUsd(raw / 1_000_000);

export function CashOutPanel({ policy, v }: { policy: PolicyReceipt; v: PolicyView }) {
  const { burner, now, keeper } = useApp();
  const [confirming, setConfirming] = useState(false);
  // A sale refused with InsufficientLiquidity: the pool was pulled between the quote and the send.
  const [pulledSeen, setPulledSeen] = useState(false);
  useEffect(() => {
    if (v.error === CASHOUT_COPY.pulledError) setPulledSeen(true);
  }, [v.error]);
  // Finding 10: when the sale started sending (unix seconds), so a slow devnet is said, with the seconds.
  const [sellingSince, setSellingSince] = useState<number | null>(null);
  useEffect(() => {
    setSellingSince(v.busy === "exit" ? Math.floor(Date.now() / 1000) : null);
  }, [v.busy]);
  const slow = sellingSince != null ? slowSellLine(now - sellingSince) : null;

  const open = (v.status === "active" || v.status === "triggered") && !policy.exitSig;
  const pool: PoolTrading = pulledSeen ? { closed: "pulled" } : readPoolTrading(v.market);
  const trading = open && v.status === "active" && pool.closed === null;
  const client = burner.client;

  // Same key and reader as the cover form's pool read, so the two share one cache entry.
  // Only while the pool trades: a closed pool's quote is not something anyone can get.
  const {
    data: account,
    error,
    mutate,
  } = useSWR<MarketAccount | null>(trading && client ? ["market-account", policy.market] : null, () => client!.fetchMarket(new PublicKey(policy.market)), {
    refreshInterval: 15_000,
    dedupingInterval: 5000,
  });

  if (!open) return null;

  const risk = readRiskSignals(keeper, policy.symbol);
  const gate = sellBackGate({ status: v.status, ownsWallet: v.ownsWallet, secondsLeft: v.secondsLeft, risk, pool, heldSecs: now - policy.createdAt });

  if (!gate.ok && gate.code === "touched") {
    return (
      <p data-part="cashout-closed" className="mono mt-3 text-[11px] leading-snug text-ink-2">
        {CASHOUT_COPY.claimLine} <span className="text-green">Claim {fmtUsd(v.payoutUsdc)} at expiry in {fmtCountdown(v.secondsLeft)}.</span>
      </p>
    );
  }
  if (!gate.ok && (gate.code === "pulled" || gate.code === "halted")) {
    return (
      <section aria-label="Cover value" data-part="cashout-paused" className="mt-4 rounded-xl border-[1.5px] border-ink/70 p-3">
        <span className="mono text-[11px] font-bold uppercase tracking-wider text-ink">Sell back paused</span>
        <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{CASHOUT_COPY.pausedLine}</p>
      </section>
    );
  }

  const quoted = coverValue(account ?? null, policy.yesRaw, now);
  // LP lever 4 (EXIT_FEE, off): an early sale back pays a fee to the pool's backers; the figures below are net of it.
  const fee = LP_LEVERS.EXIT_FEE.ENABLED && quoted ? exitTerms({ boughtAt: policy.createdAt, now, valueRaw: quoted.valueRaw }) : null;
  const value =
    quoted && fee ? { ...quoted, valueRaw: fee.netRaw, minOutRaw: exitTerms({ boughtAt: policy.createdAt, now, valueRaw: quoted.minOutRaw }).netRaw } : quoted;
  const feeLine = fee ? exitFeeLine(fee) : null;
  const reading = account === undefined && !error;
  const slipPct = CASHOUT.SELL_SLIPPAGE_BPS / 100;

  return (
    <section aria-label="Cover value" data-part="cashout" className="mt-4 rounded-xl border-[1.5px] border-ink/70 p-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="mono text-[11px] font-bold uppercase tracking-wider text-ink">{CASHOUT_COPY.meterLabel}</span>
        <span data-part="cover-value" className="mono text-[20px] font-bold leading-none text-ink">
          {value ? usd(value.valueRaw) : reading ? "…" : "unavailable"}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{CASHOUT_COPY.meterSub}</p>
      {value && (
        <p data-part="cover-value-detail" className="mono mt-1 text-[11px] leading-snug text-ink-3">
          {cashoutValueLine({
            paidUsd: policy.premiumRaw / 1_000_000,
            valueUsd: value.valueRaw / 1_000_000,
            chancePct: value.touchChance * 100,
            symbol: policy.symbol,
            strike: fmtPrice(policy.symbol, policy.strike),
            ends: fmtCstClock(v.market?.endTs ?? policy.endTs),
          })}
        </p>
      )}
      {feeLine && (
        <p data-part="cashout-exit-fee" className="mono mt-1 text-[11px] leading-snug text-ink-2">
          {feeLine}
        </p>
      )}
      {!value && !reading && (
        <p className="mono mt-1 text-[11px] leading-snug text-ink-3">The pool could not be read just now. Nothing is sold without a fresh quote.</p>
      )}
      <p data-part="cashout-keep" className="mono mt-2 text-[11px] leading-snug text-ink-2">
        {cashoutKeepLine({ payoutUsd: v.payoutUsdc, symbol: policy.symbol, strike: fmtPrice(policy.symbol, policy.strike) })}
      </p>

      {(risk.salesHalted || risk.regime === "CRISIS") && (
        <p data-part="cashout-halt" className="mono mt-2 text-[11px] leading-snug text-ink-2">
          {cashoutHaltLine(risk.haltReason)}
          {risk.haltReason ? (
            <>
              {" "}
              <InfoTip topic="the pause" title="Why new cover is paused" part="cashout-halt-why">
                <span>{risk.haltReason}</span> <span>{CASHOUT_COPY.haltNote}</span>
              </InfoTip>
            </>
          ) : null}
        </p>
      )}

      <div className="mt-3">
        {!gate.ok ? (
          <p className="mono text-[11px] leading-snug text-ink-3">{gate.reason}</p>
        ) : !confirming ? (
          <>
            <p className="text-[12.5px] leading-snug text-ink-2">{CASHOUT_COPY.sellPrompt}</p>
            <button
              type="button"
              className="key key-outline mt-2 w-full py-3 text-[14px]"
              disabled={!value || v.busy !== null}
              onClick={() => {
                setConfirming(true);
                void mutate(); // the confirm step shows a fresh pool read
              }}
            >
              {value ? `Sell back for ${usd(value.valueRaw)}` : "Sell back"}
            </button>
          </>
        ) : (
          <div role="group" aria-label="Confirm sell back" className="rounded-lg border border-ink/30 p-3">
            {value ? (
              <p data-part="sell-quote" className="text-[12.5px] leading-snug text-ink-2">
                {cashoutConfirmLine({ valueUsd: value.valueRaw / 1_000_000, minUsd: value.minOutRaw / 1_000_000, slipPct })}
              </p>
            ) : (
              <p className="text-[12.5px] leading-snug text-ink-2">Reading a fresh quote…</p>
            )}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                className="key key-ink px-3 py-2 text-[12.5px]"
                disabled={!value || v.busy !== null}
                onClick={() =>
                  void v.exit().then((ok) => {
                    if (!ok) setConfirming(false);
                  })
                }
              >
                {v.busy === "exit" ? "Selling…" : "Sell back now"}
              </button>
              <button type="button" className="key key-outline px-3 py-2 text-[12.5px]" disabled={v.busy === "exit"} onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </div>
            {slow && (
              <p role="status" data-part="sell-slow" className="mono mt-2 text-[11px] leading-snug text-ink-2">
                {slow}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
