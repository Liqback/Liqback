# Why Liqback works: the math and the evidence

**Liqback for Phoenix**: liquidation cover for Phoenix perps, priced by Predict's pm-AMM and settled by a keeper.
Public Beta on Solana **devnet** with test mUSDC. No real money is involved.

- Live: <https://liqback.vercel.app>
- pm-AMM program: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- Rules and formulas were checked against the code in this repository on Dec 6 2026.
- **Live numbers are a snapshot, not current.** They were read from the site's public `/api` on
  **Sun Dec 6 2026 at 8:16:57 AM CST** (`docs/why-liqback-verify/live/fetched_at.txt`), when the site and keeper ran
  version `0.1.0+e2ac717`. The keeper has been redeployed since. Where a rule changed after the snapshot, this doc
  says so. For current values, read the same endpoints or open [`/proof`](https://liqback.vercel.app/proof).

Every number in this doc comes from the code, a script in this repository or the saved snapshot. §8 lists each one
with its source and how to check it. Backtest and simulation results are labelled **simulated**. They use real
historical prices and assumed buyer demand, and none of them is a promised return.

---

## 1. The 30-second version

**The problem.** A leveraged perp position gets liquidated when the price wicks to its liquidation line, even if
the price bounces straight back. A stop-loss doesn't help: it closes the position on the same wick. Phoenix
liquidations are real and frequent. In the 24 hours to 8:03 AM CST on Dec 6, Phoenix's public fills API showed
**222 liquidation fills (171 transactions) worth $311,629 notional** across SOL, BTC and ETH (Liqback's Wick Tape,
`/api/keeper/state`, snapshot).

**What Liqback does.** You keep your perp open and buy a fixed payout that pays if the price *touches* a trigger set
just before your liquidation price, any time inside the cover window. Each cover is a YES token in its own pm-AMM
market. One YES token pays $1, so the payout is fixed and already sitting in the pool's vault when you buy.

**Three headline numbers.**

| | |
|---|---|
| **$19.76 buys a $500 payout** | A 10x SOL long with $500 margin, 24-hour cover, calm-market inputs. That's a 25.3x multiple, priced by the repo's own code (§2). |
| **0 underfunded pools in 840 simulated runs per rule set** | 12 months plus 4 shorter periods of real Binance prices (two of them crashes), 3 assets, 7 buyer flows (including arbitrage and informed bots), 2 book sizes and 4 seeds. No pool owed more than its vault held, and no pool lost more than its seed. Two rule sets were run, 840 runs each: the keeper's rules as of the morning of Dec 6, and the flagged SURGE design (§4, §6). Simulated. |
| **342 pm-AMM markets created, 327 settled on-chain** | Opened and settled by the keeper on devnet since its first market (`/api/stats` `since`: Dec 3 2026, 03:47 UTC), with an average of 19.5 s from expiry to settlement. Snapshot. Honest caveat: 295 of the 342 are sandbox demo pools, and `/stats` showed **0 outside wallets** at the snapshot (§7). |

---

## 2. A worked example you can check by hand

**The trader.** A SOL **long**, **10x**, **$500 margin** ($5,000 notional), opened at **$60.85**, which was the
Phoenix SOL mark price in the snapshot (8:16:59 AM CST, Dec 6). They want **24-hour** cover on **100%** of their
margin.

| Step | Rule in code | Value |
|---|---|---|
| Liquidation price | `entry × (1 − 1/leverage)` (`src/lib/engine/liq.ts`, isolated, zero maintenance margin) | 60.85 × 0.9 = **$54.765** |
| Trigger (strike) | 0.5% on the **safe side** of liquidation, rounded to the $0.01 grid toward safety (`strikes.ts`: `LIQ_BUFFER = 0.005`, `roundStrike`) | 54.765 × 1.005 = 55.0388 → **$55.04** (9.55% below the price) |
| Payout | `α × margin`, with α = 1.0, capped at $500 per cover (`RISK.ALPHA_MAX`, `MAX_PAYOUT_PER_COVER_USDC`) | **$500** |
| Volatility input | σ_eff = max(base σ, 1.25 × 15-minute realized σ). SOL's base σ is 0.85 (`barrier.ts` `DEFAULT_VOL`). This example uses a calm market, so σ = 0.85. | **0.85** |
| Touch probability | `2·Φ(−abs(ln(S/K)) / (σ·√T))`, with T in years (`touchProbability`) | ln(60.85/55.04) = 0.10035; σ√T = 0.85 × √(1/365) = 0.04449; d = **2.2555**; p = 2·Φ(−2.2555) = **2.41%** |
| Pool opening price | `clamp(1.3 × p, 3%, 95%)`, in whole basis points (`seedPriceBps`, `RISK.PRICE_MULT = 1.3`) | 1.3 × 2.41% = **3.13%** (313 bps) |
| Buy-page floor | The page refuses a pool priced under `0.85 × 1.3 × p = 1.105 × p` (`model-floor.ts`) | floor 2.66% < pool 3.13% → **sells** |
| Premium | The smallest mUSDC amount whose exact pm-AMM quote (2% fee included) returns ≥ 500 YES (`quote.ts` `solvePremium`) | **$19.76** (fee $0.40; average 3.95¢ per $1 of payout) |
| If SOL touches $55.04 within 24 h | The payout locks on the touch and can be claimed at settlement. The keeper resolves the market YES. | Trader receives **$500**: 25.3x the premium |
| If it doesn't | The market resolves NO | The $19.76 stays with the pool's LPs |

**Why 3.95¢ and not 3.13¢?** 3.13¢ is the pool's price for the *first* dollar of cover. On top of it come the 2%
pm-AMM fee and the price impact of buying 500 YES from a $5,000 pool. The quote reproduces the program's own swap
math, so the number shown is the number the swap is sized for. A 1% slippage floor is applied (minimum 495.0 YES).

**The same position under other inputs** (same code, same $5,000 seed):

| Case | Opening price | Premium for $500 | Multiple |
|---|---|---|---|
| 24 h, calm (σ 0.85) | 3.13% | $19.76 | 25.3x |
| 1 h, calm: model ≈ 0%, so the **3% minimum** applies | 3.00% | $19.01 | 26.3x |
| 24 h, the snapshot's live SOL inputs (σ_eff 1.39, busy-side ×1.367 for longs, from `/api/keeper/state`) | 29.91% | $159.03 | 3.1x |

The last row shows that pricing reacts to the market. When volatility is high and the price has been falling,
cover for longs gets much more expensive, which protects the LPs.

Reproduce (after `npm ci`): `npx tsx docs/why-liqback-verify/example.ts`. It imports the repo's own `liq.ts`,
`strikes.ts`, `barrier.ts`, `pricing.ts` and `quote.ts`. Set `DUR=1h`, or `SIGMA=1.391634 BUSY=1.367`, for the
other rows. All three rows were re-run on the current code on Dec 6 and match the saved outputs
(`example-24h.json`, `example-1h.json`, `example-24h-now.json`).

---

## 3. How pricing works

**pm-AMM in plain words.** Each cover window is a binary market: *will the price touch K before T?* A YES token pays
$1 if it does and $0 if it doesn't. The pool quotes YES with Paradigm's pm-AMM curve (Moallemi & Robinson, 2024).
For reserves x (YES) and y (NO) and liquidity L, the YES price is Φ((y − x)/L). Liquidity shrinks as
**L_eff = L₀·√(T − t)** as expiry approaches. In the paper's model, this "dynamic pm-AMM" loses value to
arbitrageurs at a **constant expected rate** over the market's life, instead of a rate that climbs as expiry nears.
In that same model, with no fees and nothing else done, an LP still expects to lose half its starting value to
arbitrage by expiry, which is why Liqback adds a markup, a minimum price and the keeper's pulls (below and §4)
([Paradigm, *pm-AMM: A Uniform AMM for Prediction Markets*](https://www.paradigm.xyz/2024/11/pm-amm)).

**Why not the alternatives?**
- **CPMM (Uniswap-style) and LMSR.** The Paradigm paper shows both suffer large LVR (loss-versus-rebalancing, as a
  share of pool value) when an outcome token's price is near 0 or 1. Cover tokens live there, at a few cents. The
  pm-AMM is built to keep that loss a uniform share of pool value at every price.
- **Parimutuel.** A parimutuel pays a share of the final pot, so the payout isn't known when you buy. Liquidation
  cover needs a fixed payout that matches the margin at risk.
- **Order book or options.** Liqback found no liquid book for exact-strike cover over windows of 5 minutes to
  24 hours.

**What Liqback adds on top of the curve (all in the code today):**

| Piece | Rule | Code |
|---|---|---|
| Volatility input | σ_eff = max(base σ, 1.25 × realized σ over 15 min of 1-minute returns). Base σ: SOL 0.85, BTC 0.75, ETH 0.80. BTC and ETH were 0.55 and 0.65 until Dec 6 2026, which is what the snapshot ran on. | `keeper/halt.ts`, `barrier.ts` |
| Touch probability | 2·Φ(−abs(ln(S/K)) / (σ√T)), the reflection-principle probability that a driftless log-normal price touches K | `barrier.ts` |
| Markup | Live pools open at 1.3 × the touch probability | `RISK.PRICE_MULT` |
| Busy-side surcharge | × min(3, 1 + imbalance + 0.5 × each 1% the price moved toward that side's trigger in the last hour) | `src/lib/risk/pricing.ts` |
| Minimum price | 3% (and at most 95%) when a pool opens | `RISK.SEED_BPS_MIN/MAX` |
| Buy-page floor | No sale when the pool trades under 1.105 × the model at the live price (× busy) | `model-floor.ts` |
| Fee | 2% on the USDC leg: half to the pm-AMM DAO, half to the market creator (the keeper). LPs get 80% of the creator fee through the book. | `pm-amm-helpers.ts` `FEE_BPS`; `keeper/stats.ts`; `LP_FEE_SHARE = 0.8` |
| Fair-fill guard | An order is shrunk if its average fill would exceed 2.5x the pool's marginal price | `quote.ts` `MAX_FILL_IMPACT` |

**What counts as a touch.** In this beta, touches come from **Phoenix's own prices**. A touch needs either the
Phoenix **mark** at or through K, or two feeds through K within 0.3% of each other. Either way, the cross must hold
over consecutive samples at least **2 seconds** apart (`barrier.ts` `checkTouch` and `stepTouch`). Phoenix
liquidates on mark, so that's the event the cover pays out on. **Pyth is supported in code** (it counts only if it is
under 10 s old and its confidence interval is under 0.5%), but it is **off in the beta** (`pythEnabled: false` on
`/api/keeper/state`). Payouts are **parametric**: they pay on the price touch, not on your account's liquidation
event. The trigger sits 0.5% before the liquidation line, so the cover is meant to trigger before the liquidation
does.

![Price of cover vs distance](why-liqback-charts/pricing-curve.png)

---

## 4. Why LPs stay solvent

**The hard bound: a pool can lose at most its seed.** A pm-AMM pool's vault holds one mUSDC for every complete
YES+NO pair, so it can pay every winning token whichever way the market settles. `/safety` checks this live, pool
by pool. In the snapshot the badge read **FULLY BACKED**: "All 15 open pools hold at least the mUSDC their token
holders would be paid, whichever way they settle."

**The keeper defends the seed before a touch can be sniped (all in the code today):**

| Guard | Rule | Code |
|---|---|---|
| **Pull on touch** | On a touch, the keeper withdraws its liquidity *first*, and only then publishes the touch, so a touched pool has no keeper liquidity left to sell cheap YES. Snapshot: `unpulledTouchedPools: 0` and `swapsAfterTouch: 0` on `/api/health` (the separate counter for sandbox and test pools read 1). | `keeper/pull.ts` |
| **1% halt zone** | No sale, and liquidity is pulled, once the price is within 1% of a live pool's strike. New live strikes must open outside it (≥1.5% for 5-minute cover). | `RISK.HALT_ZONE_PCT`, `keeper/halt.ts`, `strikes.ts` |
| **Crisis pull** | Any feed ranging ≥1.5% in 5 min or ≥4% in 60 min, or realized σ over 2.0x base, puts the asset in CRISIS. Live pools on it are pulled, and no new live cover opens until 20 calm minutes pass. On this devnet beta the labelled sandbox pools keep running during a crisis so a visitor can still try the flow. Snapshot proof: a standing ETH pool was pulled at 6:32 AM CST on Dec 6 and redeemed 999.999999 of its 1,000 mUSDC seed ([withdraw tx](https://solscan.io/tx/MPBPBpZkhLsPekUPvVRE4tpVYJb41khPV3u5sB8vgAaGTtvGHjaVPjmfG3BCXnChoGVqnMzc2YaqDToPYa13J9j?cluster=devnet)). | `RISK.CRISIS_*`, `keeper/pull.ts`, `fly.toml` `DEMO_IN_CRISIS` |
| **Stale data** | A price older than 10 s sells nothing. Older than 30 s puts the asset in CRISIS (sales stop; a stale price pulls nothing). No sale in a pool's last 60 s. | `RISK.STALE_*`, `LAST_SALE_SECS` |
| **Caps** | $500 max payout per cover. Live-pool seed in open pools ≤ 60% of capital overall, ≤ 40% per asset and ≤ 40% per side. Positions under $10 collateral, or with liquidation under 1% away, can't buy. | `RISK`, `keeper/limits.ts` |
| **Kill switch** | Pulls every pool | `keeper/kill.ts` (snapshot: wired, off) |

One honest limit: the 1.105x floor guards the website. A buyer calling pm-AMM directly is stopped by the keeper's
pulls, not by the floor. That's why the pulls exist.

**Simulation: 840 runs per rule set** (`docs/pause-study/lpgrid.cjs`: the REGIME_BACKTEST replay engine with its
recommended rule set, driven minute by minute by a re-implementation of the keeper's pause rules,
`docs/pause-study/modes.cjs`). Grid: 5 periods (last 12 months, last 30 days, Dec 1–6 2026, FTX week Nov 2022,
Aug 2024 crash) × 3 assets × 2 LP book sizes ($1k, $5k) × 7 buyer flows × 4 seeds = **840 runs**. The flows are low,
medium, high and skewed honest demand, plus informed (20% perfect 60-minute foresight), latency-arb (knows the next
candle and ignores UI rules) and competitive NO-side arbitrage.

The table is the rule set called `current` in the study: the keeper's pause rules as they stood on the morning of
Dec 6 (`e2ac717`), with BTC and ETH on their old base σ (0.55 and 0.65). The keeper now runs the same rules on
calibrated BTC and ETH bases (§6), and that exact combination was not run through this grid. SOL's rules did not
change, and every worst case in the table is a SOL run.

| Result, simulated (`current` rule set) | Value |
|---|---|
| Underfunded pools (a claim not backed by its vault) | **0** |
| Pool losses beyond the pool's seed | **0** |
| Worst single pool loss, as a share of its seed | 0.94 |
| Worst LP book result, any flow | −40.3% (12 months, SOL, $1k book, competitive NO-side arbitrage) |
| Worst LP book result, honest flows | −3.0% (FTX week, SOL, $1k book, high demand) |

The worst cases are real losses. Even so, nothing went underfunded and no loss reached past the seed.

---

## 5. Yield for LPs: Safe and Boost

Tranches don't create yield. They split the same book into a safer piece and a riskier piece.

- **Safe (senior, ⅔ of the book)** is paid first. Its coupon is **κ = 40%** of its pro-rata share of gross LP
  income, and it loses money only after the reserve and **all** of Boost are gone.
- **Boost (junior, ⅓ of the book)** gets everything else and pays every claim.
- If Boost hits zero, Safe pays. Boost's future income then repays Safe before Boost earns again.
- New exposure is capped at `capacity = min(Safe + Boost, Boost / 0.25)`, so at Boost = 0 no new pools open.

Code: `src/lib/yield/waterfall.ts` and `params.ts` (`KAPPA 0.4`, `BOOST_TARGET 1/3`, `BOOST_FLOOR 0.25`,
`LP_FEE_SHARE 0.8`). Epochs close daily at 00:00 UTC (6 PM CST).

**A worked epoch** (run through the repo's own `epochClose`). Book: Safe $2,000, Boost $1,000.

| | Day 1: quiet, no touch | Day 2: one $500 cover touched |
|---|---|---|
| LP income (INC) | $60 | $30 |
| Claims paid (OWE) | $0 | $500 |
| Safe coupon = 0.40 × INC × 2,000/3,000 | **$16** | **$8** |
| Boost net = INC − coupon − OWE | +$44 | −$478 |
| Safe after | $2,016 | **$2,024** (still up) |
| Boost after | $1,044 | **$566** (absorbs the whole loss) |

The coupon weights use capital at risk, capped at principal. On Day 2 that's min(2,016, 2,000) and
min(1,044, 1,000). Reproduce (after `npm ci`): `npx tsx docs/why-liqback-verify/epoch.ts` → `epoch.json`
(re-run on the current code on Dec 6; identical).

**Simulated results** (`docs/yield/yield-backtest.json` and `docs/yield/tranche.md`, produced by
`docs/yield/tranche.cjs` and `tranche_waterfall.cjs`. The replay engine and price files those scripts need are not
in this repository, so the figures below were checked against the committed result files, not re-run).
Assumptions: real Binance SOL 1-minute prices; **assumed** Poisson demand at launch pace (about 5 covers a day);
$1k book ($250 seed, $25 max cover); the engine's FIX_ALL rule set (pull-on-touch, 1% halt zone, side and global
caps, 0.85x model floor, and an **older crisis rule**: a pull at a 2.5% move in 5 minutes, where the live keeper
now uses 1.5% in 5 minutes, 4% in 60 minutes or σ over 2.0x base); simple annualisation (total × 365 / days).

| Full 2025, simulated | Safe | Boost | One pool, no tranches |
|---|---|---|---|
| Honest buyers, before pool rent | +39.4% (worst seed +37.9%) | +83.1% (worst seed +46.9%) | +53.8% |
| Honest buyers, $20k book, pool rent charged to LPs | +39.6% | +53.7% | +44.3% |
| Honest buyers, $5k book, pool rent charged to LPs | +37.7% | **−36.7%** | +15.0% |
| Fast bots (a pre-touch bot with 1-minute perfect foresight plus a post-touch sniper: a stress case) | +37.5% | **−100% (wiped)** | −20.6% |

- **Safe ended every simulated run above principal; it dipped up to 3.1% within a run.** That is across 582
  simulated runs: 9 regime windows and 2 multi-year runs, × honest and bot flows, × seeds, seen in 3 book/rent
  views (162 short-window and 32 multi-year runs per view). Safe's worst run ended at +1.3%. The assumption behind
  it: a fixed book, two thirds Safe and one third Boost, with no deposits or withdrawals during a run
  (`docs/yield/tranche_waterfall.cjs`), under the older crisis rule named above. It says nothing about runs in which
  LPs deposit or withdraw.
- **Boost can lose everything.** In each view it was wiped in 11 of 162 short-window runs and 15 of 32 multi-year
  runs. No honest-flow run wiped it. Pool rent (about $2.20 per pool) is why outside LP money needs a book of $20k
  or more.
- These simulated returns are high because the assumed buyers pay well above the modelled touch rate. Competition
  would compress them. None of this is a forecast.

![Simulated Safe vs Boost](why-liqback-charts/safe-boost-simulated.png)

---

## 6. Safety and pauses

**Why cover pauses.** When an asset is in CRISIS (§4), new live cover on that asset stops, so LPs aren't sold cheap
cover into a crash. Cover already bought keeps tracking and pays if touched. The pause is per asset. In the
snapshot, SOL was NORMAL and BTC and ETH were in CRISIS (BTC volatility read 2.6x its base, which was 0.55 at the
time).

**How often (simulated: `docs/pause-study/run_modes.cjs` replays a re-implementation of the keeper's pause rules
on Binance 1-minute prices; results in `docs/pause-study/results-modes-final.tsv`):**

| % of minutes new cover is paused | SOL | BTC | ETH | Any asset |
|---|---|---|---|---|
| Last 12 months, rules on the morning of Dec 6 (old BTC/ETH bases) | 4.27% | 5.25% | 7.03% | 8.32% |
| Last 12 months, **live rules** (calibrated bases) | 4.27% | 2.15% | 4.18% | 5.56% |
| Last 12 months, with the SURGE tier (**built, not live**) | 2.07% | 0.92% | 1.93% | 2.73% |
| Last 30 days, same three rule sets | 9.51% → 9.51% → 6.54% | 17.31% → 9.97% → 6.61% | 15.78% → 10.53% → 6.44% | 20.06% → 13.86% → 9.30% |
| Dec 1–6 2026, same three rule sets | 23.34% → 23.34% → 22.05% | 51.29% → 34.46% → 30.35% | 34.78% → 24.45% → 20.54% | 52.44% → 36.26% → 32.39% |

![Pause rates](why-liqback-charts/pause-rates.png)

**Why BTC and ETH paused so much at the snapshot.** Their base σ (0.55 and 0.65) had never been calibrated, so
ordinary 1-minute noise tripped the 2x volatility trigger. The fix has two parts
(`docs/PAUSE_REDUCTION_SPEC.md`):
1. **Calibrated bases of BTC 0.75 and ETH 0.80. Live since Dec 6 2026** (`barrier.ts` `DEFAULT_VOL`, pinned by
   `tests/vol-bases.test.ts`). Simulated on Binance 1-minute prices for the 90 days from Sep 7 to Dec 5 2026
   (`scripts/vol-calibration.data.txt`): the volatility trigger alone, with no move-rule crisis, paused BTC 2.7% and
   ETH 2.9% of minutes at these bases, against 6.4% and 6.8% at the old ones and 3.2% for SOL.
2. **A SURGE tier. Built behind the `RISK_MODES_V2` flag, which is off on the live keeper, so it is not live.**
   In SURGE, cover would stay on sale on stricter terms: 60-minute cover only, strikes ≥4% away, ×1.15 price,
   one-third size and a 2.5% pull zone. Hard pauses would be kept for larger moves (2.5% in 5 minutes, a fresh 7%
   in 60 minutes, σ over 3.0x base or a stale feed), with a 24-hour crash guard that brings back today's strict
   triggers when the day's range reaches 10% (`src/lib/risk/config.ts` `RISK_MODES`).

**The honest trade-off, simulated (840 runs per rule set, the grid in §4):**

| | Rules on the morning of Dec 6 (`current`) | With the SURGE tier (`P3e`, not live) |
|---|---|---|
| Underfunded pools / losses beyond seed | 0 / 0 | 0 / 0 |
| Worst LP result, any flow | −40.3% | −38.8% |
| Worst LP result, honest flows | **−3.0%** | **−8.4%** (FTX week) |
| Worst single pool loss / seed | 0.94 | 0.77 |

More time on sale means more income for LPs, but a worse worst honest week. Fewer pauses are not free.

---

## 7. What's live versus planned

| Status | What |
|---|---|
| **In the code and running on devnet** | pm-AMM pricing (σ_eff, 1.3x markup, 3% minimum, busy-side surcharge); exact fee-aware quotes; buy-page model floor; Phoenix-mark touch rule; pull on touch; 1% halt zone; crisis pull; stale-data rules; caps; kill switch; calibrated BTC and ETH volatility bases (since Dec 6); `/safety` per-pool backing check; Wick Tape of Phoenix liquidations; a read-only **house book** that splits the keeper's devnet capital ⅔ Safe / ⅓ Boost and runs the real waterfall (snapshot, `/api/yield/state`: Safe $43,237.52, Boost $21,618.76, no epoch closed yet) |
| **Live state at the snapshot, honestly** | 342 pm-AMM markets created and 327 settled. 295 of the 342 were sandbox demo pools. 568 swaps ($5,279.06 volume) were recorded on Liqback's pools and none counted as traction: 565 came from the keeper's own or test wallets and 3 were on sandbox pools. `/stats` counted **0 outside wallets, 0 policies and $0 premiums**. `/api/health` read **red** (HTTP 503 by the health rule): no standing pool was open, and BTC and ETH were in CRISIS. Since then a crisis reads amber "safety-pause" instead of red (`keeper/health.ts`). |
| **In the code, switched off** | Pyth as a touch feed (`pythEnabled: false`). The SURGE tier and the rest of the risk modes (`RISK_MODES_V2` off). |
| **Not in use at the snapshot** | A sponsor RPC: at the snapshot the site thanked Helius and OrbitFlare as "RPC sponsors, not used on this beta". Changed on Dec 7 2026: the keeper reads through Helius's devnet RPC, and the site says "Helius (keeper RPC · live)". The site and visitors' browsers use the public devnet RPC, and OrbitFlare is not in use. |
| **Not open on the live site** | User deposits into Safe/Boost (`safeDepositsOpen: false`) |
| **Planned (spec only)** | An on-chain vault program with share tokens; a multisig resolver key (today the keeper key is the sole resolver); an audit; mainnet. pm-AMM itself is unaudited and has a single-key upgrade authority (`docs/MAINNET_READINESS.md`). |
| **Token boost** | Not live. |
| **What's next** | Multi-venue: Drift, Jupiter Perps, Hyperliquid. |

---

## 8. Verification appendix

Live API reads: `https://airbag-seven.vercel.app/api/{health,stats,safety,keeper/state,yield/state,price}` (the
site's original domain, read before the product was renamed Liqback on Dec 7 2026) on Sun Dec 6 2026 at
8:16:57 AM CST (site and keeper `0.1.0+e2ac717`). Saved copies are in
`docs/why-liqback-verify/live/`. They are a snapshot: running the `curl` commands below today returns different
numbers. Code paths are in this repository. Scripts live in `docs/why-liqback-verify/`, `docs/pause-study/` and
`docs/yield/`.

What can be re-run from a clean clone: the worked example and the worked epoch (`npx tsx`, after `npm ci`), the
grid summary (`node docs/why-liqback-verify/summarize.cjs`) and the charts (`python charts.py` in
`docs/why-liqback-verify/`, needs matplotlib). What cannot: the LP grid, the pause replay and the yield backtest
need Binance 1-minute price files and a replay engine that are not committed (file checksums are in
`docs/pause-study/checks.txt`). Their rows below are checked against the committed result files.

| # | Number in this doc | Value | Source | How to check |
|---|---|---|---|---|
| 1 | Phoenix liquidation fills, 24 h | 222 fills, 171 txs, $311,628.9 notional; window Dec 5 8:02:57 AM → Dec 6 8:02:57 AM CST | snapshot `live/keeper_state.json` `.tape.total` (from Phoenix's public fills API) | read the file; `curl …/api/keeper/state \| jq .tape` for today's |
| 2 | Headline premium / payout / multiple | $19.755839 / $500 / 25.31x | `quote.ts` `quoteCover` on `syntheticMarket(seed 5000, 313 bps, 86400 s)` | `npx tsx docs/why-liqback-verify/example.ts` → `example-24h.json` |
| 3 | Underfunded pools / loss beyond seed | 0 / 0 in 840 runs, for each of `current` and `P3e` | `lp-grid-rerun.json` (output of `docs/pause-study/lpgrid.cjs`, `SETS=current,P3e`) | `node docs/why-liqback-verify/summarize.cjs` → `lp-grid-summary.txt` |
| 4 | Runs per rule set | 840 = 5 × 3 × 2 × 7 × 4 | `lpgrid.cjs` job loop × 4 seeds | count `lp-grid-rerun.json` rows per rule set (210) × 4 |
| 5 | Markets created / settled / sandbox | 342 / 327 / 295 | snapshot `live/stats.json` `.pools.created/.settled/.demo` | read the file |
| 6 | Avg expiry-to-settlement | 19.5 s over 327 settlements | `live/stats.json` `.pools.avgSettleLagSecs`, `.lagSamples` | same |
| 7 | Outside wallets / policies / premiums | 0 / 0 / $0 | `live/stats.json` `.traction` | same |
| 8 | Swaps / volume / who | 568 / $5,279.06; 565 keeper or test wallets, 3 sandbox | `live/stats.json` `.pmAmm.allSwaps/.allVolumeUsd`, `.excluded.byReason` | same |
| 9 | Stats start | Dec 3 2026, 03:47:38 UTC | `live/stats.json` `.since` = 1796269658 (the earliest market's creation time, `keeper/stats.ts`) | same |
| 10 | Example entry price | $60.85 | `live/price.json` SOL mark, 8:16:59 AM CST | read the file |
| 11 | Liquidation price | $54.765 | `liq.ts` `liqPriceIsolated` | 60.85 × (1 − 1/10) |
| 12 | Trigger | $55.04 (9.55% away) | `strikes.ts` `chooseStrike` (custom: `roundStrike(liq × 1.005)`) | example.ts → `strikeChoice` |
| 13 | Base σ SOL/BTC/ETH | 0.85 / 0.75 / 0.80 (BTC/ETH 0.55 / 0.65 before Dec 6) | `barrier.ts` `DEFAULT_VOL`; old values in `docs/pause-study/rules.cjs` `CUR_BASE` | read files |
| 14 | d, touch probability | 2.2555, 2.41% | `barrier.ts` `touchProbability` | ln(60.85/55.04) / (0.85·√(1/365)); 2·Φ(−d) |
| 15 | Opening price | 313 bps | `seedPriceBps` with `seedMult(false,1) = 1.3` | round(0.024099 × 1.3 × 10⁴) |
| 16 | Buy-page floor multiple / value | 1.105 / 2.66% | `pricing.ts` `floorMult` = 0.85 × 1.3 | 1.105 × 2.41% |
| 17 | Fee in example / avg price / min out | $0.395 / 3.951¢ / 495.006 YES | `quoteCover` output (`feeRaw`, `avgPrice`, `minOutRaw`) | example.ts |
| 18 | 1 h row | 300 bps, $19.01, 26.3x | example.ts with `DUR=1h` | → `example-1h.json` |
| 19 | Live-inputs row | σ_eff 1.3916, busy 1.367 → 2,991 bps, $159.03, 3.1x | `live/keeper_state.json` `.risk.SOL`; example.ts | `SIGMA=1.391634 BUSY=1.367` → `example-24h-now.json` |
| 20 | Snapshot BTC volatility ratio | 2.6x (against the 0.55 base of the time) | `live/keeper_state.json` `.risk.BTC.regimeReason` | read the file |
| 21 | Markup / min / max price | 1.3 / 300 bps / 9,500 bps | `src/lib/risk/config.ts` `RISK` | read file |
| 22 | Busy-side formula | min(3, 1 + 1.0·imb + 0.5·move%) | `pricing.ts` `busyMultiplier` | read file |
| 23 | σ_eff multiplier, window | 1.25x, 15 min of 1-minute returns | `keeper/halt.ts` `SIGMA_EFF_MULT`, `VOL_WINDOW_SECS`, `VOL_STEP_SECS` | read file |
| 24 | Fee split / LP share | 2% (half DAO, half creator) / 80% | `pm-amm-helpers.ts` `FEE_BPS`; `keeper/stats.ts`; `params.ts` `LP_FEE_SHARE` | read |
| 25 | Fair-fill guard / slippage | 2.5x / 1% | `quote.ts` `MAX_FILL_IMPACT`, `SLIPPAGE_BPS` | read |
| 26 | Touch rule | mark through K, or 2 feeds within 0.3%; held ≥2 s | `barrier.ts` `AGREE_RATIO`, `PERSIST_MS` | read |
| 27 | Pyth limits / status | 10 s, 0.5% conf / off | `barrier.ts` `PYTH_MAX_AGE_MS`, `PYTH_MAX_CONF_RATIO`; `live/keeper_state.json` `pythEnabled: false` | read |
| 28 | Strike buffer | 0.5% | `strikes.ts` `LIQ_BUFFER` | read |
| 29 | Halt zone / live 5m min strike | 1% / 1.5% | `RISK.HALT_ZONE_PCT`, `LIVE_5M_MIN_STRIKE_PCT` | read |
| 30 | Crisis triggers / clear | 1.5%/5 min, 4%/60 min, σ > 2.0x; 20 min | `RISK.CRISIS_*`, `CRISIS_CLEAR_SECS` = 300 + 15×60 | read |
| 31 | Stale data / last sale | 10 s / 30 s / 60 s | `RISK.STALE_SALES_SECS`, `STALE_CRISIS_SECS`, `LAST_SALE_SECS` | read |
| 32 | Caps | $500/cover; 60% global, 40% per asset, 40% per side (live pools); $10 min collateral; 1% min distance to liquidation | `RISK`; `keeper/limits.ts` `PER_ASSET_SEED_CAP_FRAC`, `seedCapFracs`; `live/safety.json` `.keeper.*CapFrac` | read |
| 33 | Seed per pool | $5,000 (standing pools $1,000) | `live/keeper_state.json` `.seedUsdc`; `keeper/standing.ts` `STANDING_SEED_USDC` | read |
| 34 | FULLY BACKED, 15 open pools | text quoted | `live/safety.json` `.badge`, `.reason` | read |
| 35 | unpulledTouchedPools / swapsAfterTouch / sandbox-or-test counter | 0 / 0 / 1 | `live/health.json` | read |
| 36 | Crisis-pull proof | ETH standing pool pulled 6:31:59 AM CST, redeemed 999.999999 | `live/keeper_state.json` market `ABG:ETH:DN:1329.7000:…` `.pull` | read; open the withdraw tx |
| 37 | Worst pool loss/seed, worst any, worst honest (`current`) | 0.94, −40.3%, −3.0% | `lp-grid-rerun.json` | `summarize.cjs` |
| 38 | Same, `P3e` | 0.77, −38.8%, −8.4% | same | same |
| 39 | Tranche params | κ 0.4, Boost ⅓, floor 0.25, epoch 86,400 s | `src/lib/yield/params.ts` | read |
| 40 | Worked epoch | coupons $16 and $8; Safe $2,016 → $2,024; Boost $1,044 → $566 | `waterfall.ts` `epochClose` | `npx tsx docs/why-liqback-verify/epoch.ts` → `epoch.json` |
| 41 | Safe/Boost/single pool, 2025 honest gross | +39.4 (37.9) / +83.1 (46.9) / +53.8% | `docs/yield/yield-backtest.json` `annual.gross_1k.full2025_launch_honest` | read the file (not re-runnable from this repo) |
| 42 | $20k after rent | +39.6 / +53.7 / +44.3% | `…afterRent_20k.full2025_launch_honest` | same |
| 43 | $5k after rent | +37.7 / −36.7 / +15.0% | `…afterRent_5k.full2025_launch_honest` | same |
| 44 | Fast bots | +37.5 / −100 / −20.6% | `…gross_1k.full2025_launch_bots` | same |
| 45 | 582 runs; Safe ended every run above principal, worst +1.3%, largest dip 3.1% | 3 views × (162 + 32) runs; "runs Safe lost money" 0/162 and 0/32 in each view. Fixed book, no deposits or withdrawals | `docs/yield/tranche.md`, design-sweep rows "Boost 33% / Safe coupon 40%"; `docs/yield/tranche_waterfall.cjs` (capital set once: `S = C0·(1 − b)`, `J = C0·b`) | read the files |
| 46 | Boost wiped | 11/162 short, 15/32 long, in each view; no honest-flow row at −100% | same rows; the per-window tables | read the file |
| 47 | Pool rent | about $2.20 per pool | `docs/yield/tranche_waterfall.cjs` `RENT = 2.2` | read |
| 48 | Yield backtest's crisis rule | a pull at a 2.5% move in 5 minutes (older than the live rule) | `docs/YIELD_SPEC.md` §"Rules" (`FIX_ALL`) | read |
| 49 | Pause %, all rows in §6 | see table | `docs/pause-study/results-modes-final.tsv` rule sets `current`, `calOnly`, `P3e` (copy: `pause-results-modes.tsv`) | read the file (not re-runnable from this repo) |
| 50 | SURGE terms | 1h only, ≥4% strikes, ×1.15, 0.33 size, 2.5% zone; HARD 2.5%/5 min, 7%/60 min, 3.0x; crash guard 10%/24 h | `src/lib/risk/config.ts` `RISK_MODES`; flag `keeper/halt.ts` `riskModesOn` | read |
| 51 | Snapshot regimes | SOL NORMAL; BTC and ETH CRISIS | `live/health.json` `.regimeByAsset` | read |
| 52 | House book | Safe $43,237.52, Boost $21,618.76, 0 epochs, deposits closed | `live/yield_state.json` | read |
| 53 | Health status | `status: "red"`, "No standing pool is open."; red is served as HTTP 503 | `live/health.json`; `keeper/health.ts` `healthHttpStatus` | read |
| 54 | Paper statements | L = L₀√(T − t); constant expected loss rate; half the starting value lost by expiry in the paper's model; CPMM and LMSR lose more near 0 and 1 | the Paradigm post linked in §3 | read the post |
| 55 | Volatility-only pause share, last 90 days | BTC 2.7% at 0.75 (6.4% at 0.55); ETH 2.9% at 0.80 (6.8% at 0.65); SOL 3.2% at 0.85. Window 2026-09-07 to 2026-12-05, 129,600 minutes each | `scripts/vol-calibration.data.txt`, "Check a", column `vol-only` | read the file (price files not committed; their sha256 are listed there) |
