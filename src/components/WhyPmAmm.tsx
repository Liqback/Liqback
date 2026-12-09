import { ChevronRight } from "lucide-react";
import { DECLUTTER_N2 } from "@/lib/config";
import { REAL_ROW_LABEL } from "@/lib/folds";
import { Fold } from "./Fold";
import { Card } from "./ui";

/**
 * Three cards under "How it works". The hero's Arm → Wick → Paid strip already says how cover triggers and pays, so
 * these say what else sets Liqback apart. "Both sides of the market" is a differentiator line: said once on the page.
 */
const BULLETS = [
  {
    n: "01",
    title: "Both sides of the market: get covered or earn yield.",
    body: "Traders buy cover here. Underwriters back the payouts on Earn Yield and earn the premiums traders pay (estimated yield, not a promise).",
  },
  {
    n: "02",
    title: "Priced by live on-chain markets.",
    body: "Every cover is a real Predict pm-AMM pool backed by underwriter liquidity, so the premium is a live quote, not a black-box spread.",
  },
  {
    n: "03",
    title: "Verifiable settlement, zero custody.",
    body: "Your Phoenix perp stays in your wallet. The keeper publishes a price-proof receipt. Shareable payout cards are ready for X.",
  },
];

const ROWS: { alt: string; why: string; win?: boolean }[] = [
  { alt: "Stop-loss", why: "Closes the perp on a wick and kills the rebound. Liqback pays the lost margin and the position can still be re-entered." },
  { alt: "Options / order book", why: "Short-dated, exact-strike cover is illiquid. Spreads eat the hedge." },
  { alt: "CPMM (Uniswap-style)", why: "Underwriters bleed to LVR as expiry nears and volatility explodes." },
  {
    alt: "pm-AMM",
    why: "Liquidity decays as L·√(T−t), so loss-versus-rebalancing is uniform to expiry. Underwriters are not wiped at the bell, and traders get fixed-cost cover with no book.",
    win: true,
  },
];

const REAL = (
  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
    <div>
      <span className="label">Who resolves it</span>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
        pm-AMM has no on-chain oracle and no barrier-touch market type. The Liqback keeper is that missing piece: it
        creates each cover pool, records the running min/max of Phoenix mark and oracle, stamps a proof receipt
        on-chain at the first touch, and resolves the pool at expiry. On devnet the keeper is the market authority —
        you are trusting its recorded price path, and it publishes that path so you can check it.
      </p>
    </div>
    <div>
      <span className="label">What is real here</span>
      <ul className="mt-2 flex flex-col gap-1.5 text-[14px] leading-relaxed text-ink-2">
        <li>· Prices and positions are read live from Phoenix on mainnet.</li>
        <li>· Cover is bought, resolved and claimed on Solana devnet with test mUSDC.</li>
        <li>· The wick simulator is labelled and only works on sandbox pools.</li>
        <li>· Traction counts come from on-chain Liqback pools, with our own test wallets left out. If it is zero, it says zero.</li>
      </ul>
    </div>
  </div>
);

export function HowItWorks() {
  return (
    <section id="how-it-works" className="mt-14">
      <span className="label">How it works</span>
      <h2 className="font-display mt-2 text-[32px] font-bold leading-tight tracking-tight sm:text-[40px]">
        Cover that triggers before the liquidation does.
      </h2>

      {DECLUTTER_N2 ? (
        // DECLUTTER_SPEC W1: three one-line items; each one's sentence is a tap away, word for word.
        <ol className="mt-7 grid grid-cols-1 items-start gap-3 md:grid-cols-3" data-part="how-items">
          {BULLETS.map((b) => (
            <li key={b.n} className="card px-5 py-3">
              <details className="group" data-part="how-item">
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
                  <span className="mono text-[12px] font-bold text-ink-2">{b.n}</span>
                  <h3 className="font-display min-w-0 flex-1 text-[16px] font-bold leading-snug">{b.title}</h3>
                  <ChevronRight aria-hidden size={16} strokeWidth={2.5} className="shrink-0 text-ink-2 transition-transform group-open:rotate-90" />
                </summary>
                <p className="mt-1 pb-2 text-[14px] leading-relaxed text-ink-2">{b.body}</p>
              </details>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="mt-7 grid grid-cols-1 gap-4 md:grid-cols-3">
          {BULLETS.map((b) => (
            <li key={b.n} className="card p-5">
              <span className="mono text-[12px] font-bold text-ink-2">{b.n}</span>
              <h3 className="font-display mt-2 text-[18px] font-bold leading-snug">{b.title}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{b.body}</p>
            </li>
          ))}
        </ol>
      )}

      <p className="mt-4 text-[14px] leading-relaxed text-ink-2" data-part="revenue-line">
        <span className="badge badge-muted mr-2 align-[1px]">Planned</span>
        <span className="font-semibold text-ink">Revenue:</span> a protocol fee on each cover, not charged during the beta.
        LPs earn the premium.
      </p>

      <Card className="mt-5 p-5 sm:p-7">
        <div className="sm:px-3">
          <span className="label">Why a pm-AMM</span>
          <h3 className="font-display mt-2 text-[22px] font-bold leading-tight">
            A stop-loss sells your position. Liqback pays you for it.
          </h3>
          {/* The math is for nerds: collapsed by default, and drawn once (one list, laid out as a table from sm up). */}
          <details className="group mt-4" data-part="for-nerds">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-start gap-1.5 text-[14px] font-semibold text-ink hover:text-orange [&::-webkit-details-marker]:hidden">
              <ChevronRight
                aria-hidden
                size={18}
                strokeWidth={2.5}
                className="mt-px shrink-0 text-ink-2 transition-transform group-open:rotate-90"
              />
              <span className="underline decoration-orange decoration-[1.5px] underline-offset-[4px]">
                For nerds: pm-AMM vs a stop-loss, an order book and a CPMM
              </span>
            </summary>
            {/* Column heads for the wide layout only; on a phone each alternative stacks over its verdict. */}
            <div aria-hidden className="mt-4 hidden border-y-[1.5px] border-ink sm:grid sm:grid-cols-[190px_1fr]">
              <span className="label py-2 pr-4 font-semibold">Alternative</span>
              <span className="label py-2 font-semibold">For short-dated liquidation cover</span>
            </div>
            <dl className="mt-4 border-t-[1.5px] border-ink sm:mt-0 sm:border-t-0">
              {ROWS.map((r) => (
                <div key={r.alt} className="border-b border-ink/15 py-3 last:border-0 sm:grid sm:grid-cols-[190px_1fr]">
                  <dt className={`font-display text-[15px] font-bold sm:pr-4 ${r.win ? "underline decoration-orange decoration-2 underline-offset-[4px]" : ""} text-ink`}>{r.alt}</dt>
                  <dd className={`mt-1 text-[13.5px] leading-relaxed sm:mt-0 ${r.win ? "text-ink" : "text-ink-2"}`}>{r.why}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      </Card>

      {/* DECLUTTER_SPEC W4: who resolves a pool and what is real here are one row that opens on a tap; the words are unchanged. */}
      <Card className={`mt-5 ${DECLUTTER_N2 ? "px-5 py-2 sm:px-7" : "p-5 sm:p-7"}`} crosshairs={false} part="what-is-real">
        {DECLUTTER_N2 ? (
          <Fold part="real-fold" label={REAL_ROW_LABEL}>
            {REAL}
          </Fold>
        ) : (
          REAL
        )}
      </Card>
    </section>
  );
}

/** HOME_SIMPLE: "How it works" as one closed row of the "More about Liqback" card; the words are unchanged. */
export const HOW_ROW_LABEL = "How it works";
export const HOW_ROW_NOTE = "both sides of the market · live on-chain prices · zero custody";

export function HowItWorksRow() {
  return (
    <section id="how-it-works" aria-label="How it works" data-part="how-it-works-row">
      <Fold part="how-fold" label={HOW_ROW_LABEL} note={HOW_ROW_NOTE}>
        <h2 className="font-display text-[20px] font-bold leading-tight tracking-tight">Cover that triggers before the liquidation does.</h2>
        <ol className="mt-3 flex flex-col" data-part="how-items">
          {BULLETS.map((b) => (
            <li key={b.n} className="border-t border-ink/15 last:border-b">
              <details className="group" data-part="how-item">
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
                  <span className="mono text-[12px] font-bold text-ink-2">{b.n}</span>
                  <h3 className="font-display min-w-0 flex-1 text-[15px] font-bold leading-snug">{b.title}</h3>
                  <ChevronRight aria-hidden size={16} strokeWidth={2.5} className="shrink-0 text-ink-2 transition-transform group-open:rotate-90" />
                </summary>
                <p className="mt-1 pb-2 text-[14px] leading-relaxed text-ink-2">{b.body}</p>
              </details>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2" data-part="revenue-line">
          <span className="badge badge-muted mr-2 align-[1px]">Planned</span>
          <span className="font-semibold text-ink">Revenue:</span> a protocol fee on each cover, not charged during the beta.
          LPs earn the premium.
        </p>
        <div className="mt-4">
          <span className="label">Why a pm-AMM</span>
          <h3 className="font-display mt-1 text-[17px] font-bold leading-tight">A stop-loss sells your position. Liqback pays you for it.</h3>
          <details className="group mt-2" data-part="for-nerds">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-start gap-1.5 text-[14px] font-semibold text-ink hover:text-orange [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden size={18} strokeWidth={2.5} className="mt-px shrink-0 text-ink-2 transition-transform group-open:rotate-90" />
              <span className="underline decoration-orange decoration-[1.5px] underline-offset-[4px]">For nerds: pm-AMM vs a stop-loss, an order book and a CPMM</span>
            </summary>
            <dl className="mt-2 border-t-[1.5px] border-ink">
              {ROWS.map((r) => (
                <div key={r.alt} className="border-b border-ink/15 py-3 last:border-0 sm:grid sm:grid-cols-[190px_1fr]">
                  <dt className={`font-display text-[15px] font-bold sm:pr-4 ${r.win ? "underline decoration-orange decoration-2 underline-offset-[4px]" : ""} text-ink`}>{r.alt}</dt>
                  <dd className={`mt-1 text-[13.5px] leading-relaxed sm:mt-0 ${r.win ? "text-ink" : "text-ink-2"}`}>{r.why}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      </Fold>
    </section>
  );
}

/** HOME_SIMPLE: "What is real here" as a row of the "More about Liqback" card, words unchanged. */
export function WhatIsRealRow() {
  return (
    <section aria-label={REAL_ROW_LABEL} data-part="what-is-real">
      <Fold part="real-fold" label={REAL_ROW_LABEL}>
        {REAL}
      </Fold>
    </section>
  );
}
