> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# Airbag — Regime Backtest: do LP pools survive crashes AND pumps?

Written Sat Dec 5, 2026, ~11:45 AM CST. Scripts, raw data and full results: `/workspace/airbag/regime-backtest/`. Nothing here was deployed, sent or funded.

**Price data is 100% real**: Binance SOLUSDT spot 1-minute candles. Monthly files came from `data.binance.vision`, sha256-checked against Binance's `.CHECKSUM` files. The last 30 days came from Binance's public market-data mirror `data-api.binance.vision`, because `api.binance.com` returns "restricted location" from this box. No price was simulated, interpolated or invented, and none of the windows had missing minutes.
**Buyer flow is assumed**, because Airbag has no real order flow yet (0 real policies on devnet). Every demand number below is an assumption and is labeled as one.

## 0. Bottom line (read this first)

1. **Solvency holds in every run.** Across 42,048 simulated runs (9 real market windows plus 2 multi-year runs × 3 tiers × 8 demand scenarios × 24 rule sets × 4–8 random seeds), **no pool ever owed more than its own vault.** The worst single-pool loss under honest flow was 30% of its seed with the recommended rules (50% under the spec as written). Even under a fast on-chain attacker, a pool could lose at most its seed. That is the pm-AMM complete-set design working as the spec says.
2. **With honest buyers (low/medium/high demand, plus buyers piling into the side that's moving), LP pools survive every regime.** That includes the FTX crash (−62% in 9 days), the Aug 5 2024 flash crash, the Jan 2025 run to $295, an +80% bull grind, a −36% selloff and the last 30 days (−38%). Under the **recommended rules**, the $1,000 pool's worst outcome in any window was **−6.3% (FTX, worst seed)**, with a max drawdown of **11.2%** and a worst day of **−8.8%**. Under the spec as written it was −22.9%, 28.6% and −17.8%.
3. **Crashes and pumps are not where LPs make money. They are where LPs give some back.** FTX was flat to slightly negative under every rule set. Most of the profit comes from calm, sideways and grinding months.
4. **Two adversaries can still hurt LPs, and rule tweaks alone don't fix them:**
   - **A fast on-chain bot that front-runs touches** (we gave it a full 60-second information edge, which is a ceiling). If the keeper **can** pull its liquidity when price nears a strike, the recommended rules keep the worst seed at −6%. If it **can't** (probe V5 fails), LPs lose up to 39% per window at the median and 55% in the worst seed, under any rules.
   - **Professional NO-side sellers.** Our cover is priced well above how often strikes are really hit (T2), and pools are permissionless. So someone can sell the overpriced side down to fair value plus the 2% fee, and LPs then lose 6–38% in 8 of the 9 windows. The structural fix is **atomic just-in-time pools**: create the pool, fill the buyer and pull the keeper's liquidity in the same minute. That neutralized both attackers in the backtest (worst seed −3%), but it depends on probe V5 and on rent economics, so it's **post-hackathon**.
5. **The yield is real in the backtest, but it is a pricing and demand story, not a promise.** Under the recommended rules, LPs kept about 75–85% of every premium dollar, so payouts were 15–25% of premiums. That is because a 3%-floored, vol-padded quote charges several times the real touch rate in calm markets. The APR then just scales with how many covers get sold per dollar of LP capital. At a realistic launch pace of ~5 covers/day, a $1,000 pool made **+48% over 2025** (backtest estimate). Competitors or NO-sellers will push that margin down over time. **Pool rent is the other problem:** about $2.2 of SOL per pool, which isn't reclaimable. Rent exceeds LP profit for Tiers A and B, and only Tier C ($5k) clears it.
6. **What this means for LP marketing:** say "survived every crash and pump we replayed, worst window −6%", plus a **realized** yield once real flow exists. Never quote a backtest APR as expected yield, and always show the "you can lose your deposit" line.

## 1. Data and periods

### T1. Data periods (real Binance SOLUSDT 1-minute candles)

| Regime | UTC window | Minutes | SOL open → close | Low / High | Sales paused (crisis) spec / rec |
|---|---|---|---|---|---|
| FTX crash | 2022-11-06 → 2022-11-14 | 12,960 | $36.90 → $14.00 (-62%) | $12.07 / $37.06 | 62.0% / 75.6% |
| Aug 5 2024 flash crash | 2024-08-01 → 2024-08-10 | 14,400 | $171.70 → $154.01 (-10%) | $110 / $172.91 | 22.4% / 37.9% |
| Jan 2025 ATH pump (incl. Jan 17-19) | 2025-01-10 → 2025-01-25 | 23,040 | $184.96 → $256.41 (+39%) | $168.88 / $295.83 | 18.9% / 29.0% |
| Nov 2024 bull run | 2024-11-01 → 2024-11-30 | 43,200 | $168.69 → $237.60 (+41%) | $155.11 / $264.39 | 3.7% / 12.1% |
| Oct 2023 steady bull grind | 2023-10-01 → 2023-10-31 | 44,640 | $21.37 → $38.40 (+80%) | $20.93 / $38.62 | 4.5% / 11.0% |
| Jun 2025 choppy sideways | 2025-06-01 → 2025-06-30 | 43,200 | $156.45 → $154.81 (-1%) | $126 / $168.36 | 1.7% / 4.0% |
| Jan 2026 bear grind | 2026-01-01 → 2026-01-31 | 44,640 | $124.64 → $105.58 (-15%) | $96.4 / $148.74 | 1.1% / 3.6% |
| Feb 2025 bear selloff | 2025-02-01 → 2025-02-28 | 40,320 | $231.77 → $148.18 (-36%) | $125.55 / $236.46 | 8.5% / 18.2% |
| Last 30 days (Nov 5-Dec 5 2026) | 2026-11-05 → 2026-12-05 | 43,200 | $89.93 → $55.43 (-38%) | $52 / $91.62 | 4.6% / 11.3% |


- "Sales paused" is the share of minutes in CRISIS mode (R-VOL-1), where no new covers are sold. The recommended rules pause more often because their crisis triggers are stricter (§5, rule 3).
- Tier C ($5,000) results are identical in % terms to Tier B ($1,000), because seeds and cover caps scale 5×. So B stands for both.

## 2. Model (reused from the spec, solvency-sim and mainnet-sim)

| Piece | What the backtest does | Source |
|---|---|---|
| Cover | One-touch barrier binary. LONG = down barrier, SHORT = up barrier. Touch = 1-minute candle low ≤ K (or high ≥ K) after the sale minute | `CLAUDE_SPEC.md` §3, F1 |
| Products (demand mix) | 5m ±1% (20%), 15m ±2% (10%), 1h ±3% (20%), 1h ±5% (10%), 24h ±3% (10%), ±5% (15%), ±8% (10%), ±12% (5%). Long and short each 50% unless skewed | spec §3.2 ladders. 5m uses ±1% instead of the demo ±0.25%, because live pools must clear the 0.5% halt zone |
| Pool math | pm-AMM invariant with L_eff = L0·√(T−t) and seed→L mapping. Closed form **matches `@pm-amm/sdk` `estimateSwapOutput` to 6 decimals** (`test.cjs`) | `solvency-sim/sim.cjs`, MAINNET_READINESS §2 (V6 calibration) |
| Price | Seed = clamp(p_model, 3%, 95%) with σ_eff = max(0.85, 1.25 × realized 15-min vol). Guardian lifts price to p_model when the pool is < 0.90 × p_model, budget-capped at 10% of seed per pool. Sales are refused below 0.85 × p_model. Buyers pay the pool price plus price impact plus the **2% fee** | R-PRICE-1/2, R-GUARD-1 |
| Fees | 1% to the protocol DAO. 1% creator fee split **80% to LPs, 20% to the project** (the owner's split). LPs keep 100% of premium | The owner Dec 5 |
| Safety rules | Halt within 0.5% of strike or after touch, last-minute freeze, utilization stop 80%, premium ≤ 35% of payout, min strike distance, CRISIS (vol > 2.5× or ≥ 2.5% move in 5 min or stale feed, 5-min hysteresis), ELEVATED (vol > 1.5×: half payout caps), global seed cap 80%, side cap 50%, keeper pulls liquidity on halt/touch/crisis | R-HALT, R-SOLV, R-VOL, R-GUARD-2 |
| Tiers | A $250 (seed $125, max cover $10), B $1,000 ($250, $25), C $5,000 ($1,250, $125) | MAINNET_READINESS §2 |
| Pools | Created on demand per (direction, expiry, strike), joined by later buyers while ≥ half their life is left. Rent ~$2.2 each (0.04 SOL at ~$55), reported separately and **not** charged to LPs | MAINNET_READINESS §1/§3 |
| Accounting | Vault accounting: LP P&L = premiums into the vault − payouts owed + fee share − guardian fees. Max drawdown and worst day are mark-to-market. Profits are swept out, with no compounding | — |

### Demand assumptions (all assumed, none observed)
| Flow | Definition |
|---|---|
| low / med / high | Poisson buyers at 2 / 6 / 20 per hour. Payout uniform 25–100% of the tier's max cover. Buyers walk away if the quote is > 1.5× the spec quote, with price elasticity 1 when a variant marks prices up |
| skew (adverse selection) | Base 6/h. Intensity × (1 + \|60-min move\| / 1%), up to 4×. Direction tilts up to 90/10 toward the side that's moving (buyers pile into long cover after drops, short cover after pumps) |
| informed | 20% of buyers have **perfect 60-minute foresight**: they only buy the nearest strike that *will* be touched, at max size. UI rules still apply |
| arb | On-chain bot with **perfect 1-minute foresight** of touches. It ignores every UI rule and buys YES until the price hits 0.9 or the vault is exhausted. The keeper pulls liquidity on halt/crisis (R-GUARD-2) |
| arbNoPull | Same bot, but the keeper **cannot** pull liquidity (if probe V5 fails) |
| competitive | Medium demand plus NO-side sellers who sell the YES price down to their own fair value (realized vol) + the 2% fee band whenever it's above that |

## 3. Results

### T2. Model check: how often strikes were really touched vs what the spec model charges (no demand assumptions)

Each cell: real touch rate / spec p_model / quote with 3% floor, sampled every 5 minutes.

| Product | ftx | aug5 | jan25 | nov24 | oct23 | jun25 | jan26 | feb25 | recent |
|---|---|---|---|---|---|---|---|---|---|
| Long 5m -1% | 19.5 / 24.9 / 25.5 | 4.3 / 7.2 / 8.7 | 3.7 / 5.8 / 7.7 | 0.9 / 1.8 / 4.1 | 0.9 / 1.8 / 4.2 | 0.3 / 0.7 / 3.4 | 0.3 / 0.6 / 3.4 | 1.7 / 3.2 / 5.3 | 0.8 / 1.7 / 4.2 |
| Short 5m +1% | 18.2 / 25.2 / 25.8 | 4.8 / 7.4 / 8.9 | 3.7 / 5.9 / 7.8 | 0.6 / 1.9 / 4.1 | 1.0 / 1.9 / 4.3 | 0.4 / 0.7 / 3.4 | 0.3 / 0.7 / 3.4 | 1.9 / 3.3 / 5.4 | 1.0 / 1.8 / 4.2 |
| Long 1h -3% | 27.1 / 29.0 / 29.4 | 6.9 / 9.6 / 10.8 | 4.9 / 7.7 / 9.3 | 1.4 / 2.9 / 4.9 | 1.0 / 2.8 / 4.9 | 1.0 / 1.1 / 3.7 | 1.0 / 1.0 / 3.6 | 3.0 / 4.6 / 6.4 | 2.1 / 2.5 / 4.8 |
| Short 1h +3% | 21.1 / 29.9 / 30.3 | 6.2 / 10.2 / 11.3 | 6.1 / 8.2 / 9.7 | 1.1 / 3.2 / 5.1 | 2.1 / 3.0 / 5.1 | 0.7 / 1.3 / 3.7 | 0.4 / 1.1 / 3.7 | 2.1 / 4.9 / 6.7 | 1.1 / 2.7 / 4.9 |
| Long 24h -5% | 96.0 / 64.3 / 64.2 ⚠️ | 58.8 / 48.2 / 48.2 ⚠️ | 27.8 / 42.6 / 42.6 | 18.3 / 35.8 / 35.8 | 12.1 / 34.0 / 34.0 | 22.1 / 29.2 / 29.2 | 13.4 / 27.9 / 27.9 | 41.2 / 37.0 / 37.0 ⚠️ | 27.9 / 31.2 / 31.2 |
| Short 24h +5% | 42.8 / 65.7 / 65.7 | 35.8 / 50.1 / 50.1 | 54.1 / 44.7 / 44.7 ⚠️ | 29.5 / 38.1 / 38.1 | 34.5 / 36.3 / 36.3 | 17.9 / 31.6 / 31.6 | 6.5 / 30.2 / 30.2 | 18.5 / 39.2 / 39.2 | 9.3 / 33.5 / 33.5 |
| Long 24h -8% | 90.3 / 48.3 / 48.3 ⚠️ | 32.1 / 28.3 / 28.3 ⚠️ | 14.7 / 23.1 / 23.1 | 3.2 / 15.5 / 15.5 | 0.3 / 14.0 / 14.0 | 6.0 / 9.7 / 9.7 | 7.1 / 8.5 / 8.5 | 22.6 / 17.0 / 17.0 ⚠️ | 13.1 / 11.6 / 11.6 ⚠️ |
| Short 24h +8% | 31.8 / 51.0 / 51.0 | 21.7 / 31.5 / 31.5 | 33.0 / 26.0 / 26.0 ⚠️ | 12.8 / 18.4 / 18.4 | 22.8 / 16.8 / 16.8 ⚠️ | 4.3 / 12.2 / 12.2 | 0.0 / 11.0 / 11.0 | 4.1 / 19.9 / 19.9 | 4.3 / 14.2 / 14.2 |
| Long 24h -12% | 65.8 / 33.8 / 34.1 ⚠️ | 12.8 / 14.2 / 14.9 | 5.7 / 11.0 / 12.2 | 0.1 / 4.9 / 6.4 | 0.0 / 4.4 / 6.0 | 1.1 / 2.0 / 4.1 | 0.9 / 1.5 / 3.8 | 7.4 / 6.4 / 7.9 | 5.6 / 3.1 / 5.1 ⚠️ |
| Short 24h +12% | 20.0 / 37.8 / 37.9 | 11.4 / 17.6 / 18.0 | 12.8 / 13.8 / 14.6 | 4.5 / 7.0 / 8.0 | 7.3 / 6.2 / 7.3 | 0.0 / 3.3 / 4.7 | 0.0 / 2.6 / 4.2 | 1.3 / 8.6 / 9.6 | 0.2 / 4.6 / 6.0 |

⚠️ = strikes were hit more often than we charged (LP loses on that product in that regime).


**What T2 says:** for short covers (5 minutes to 1 hour), the spec model plus the 3% floor charges **2–10× the real touch rate** in normal markets, and still roughly matches in crashes. For **24h covers on the trend side** (long cover in FTX, Aug 2024, Feb 2025 and the last 30 days; short cover in the Jan 2025 pump and the Oct 2023 grind), the driftless model **underprices**. That's where LP losses come from, and why the recommended rules cap 24h exposure.

### T3B. Headline per regime — Tier B $1,000 (Tier C $5,000 gives identical % results: every size scales 5x), medium demand (6 buyers/h), 8 demand seeds

| Regime | Rules | LP P&L median (worst seed) | Max drawdown | Worst day | Worst single pool (% of its seed) | Pools that owed more than their vault | Payouts ÷ premiums | Buyers served | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| FTX crash | spec | -2.8% (-13.7%) | 15.8% | -6.2% | 24% | 0 | 148% | 5% | Hurt |
|  | recommended | +0.8% (-5.6%) | 7.9% | -3.5% | 14% | 0 | 90% | 5% | Survived |
| Aug 5 2024 flash crash | spec | -0.6% (-4.6%) | 13.5% | -6.0% | 20% | 0 | 109% | 8% | Survived |
|  | recommended | +8.3% (+4.8%) | 4.9% | -3.7% | 19% | 0 | 42% | 12% | Survived |
| Jan 2025 ATH pump (incl. Jan 17-19) | spec | +12.6% (+2.7%) | 12.8% | -7.8% | 21% | 0 | 55% | 9% | Survived |
|  | recommended | +15.1% (+9.9%) | 6.2% | -3.1% | 13% | 0 | 33% | 13% | Survived |
| Nov 2024 bull run | spec | +32.9% (+21.7%) | 10.2% | -8.9% | 28% | 0 | 42% | 9% | Survived |
|  | recommended | +35.6% (+32.2%) | 6.3% | -5.7% | 24% | 0 | 23% | 16% | Survived |
| Oct 2023 steady bull grind | spec | +19.3% (+12.3%) | 12.8% | -10.8% | 24% | 0 | 54% | 9% | Survived |
|  | recommended | +39.3% (+27.9%) | 5.3% | -3.3% | 16% | 0 | 22% | 16% | Survived |
| Jun 2025 choppy sideways | spec | +41.4% (+20.9%) | 12.2% | -6.5% | 23% | 0 | 40% | 9% | Survived |
|  | recommended | +40.6% (+36.9%) | 5.5% | -3.0% | 16% | 0 | 16% | 18% | Survived |
| Jan 2026 bear grind | spec | +51.8% (+42.9%) | 8.1% | -6.2% | 24% | 0 | 29% | 9% | Survived |
|  | recommended | +45.8% (+40.4%) | 5.4% | -2.3% | 16% | 0 | 11% | 17% | Survived |
| Feb 2025 bear selloff | spec | +13.9% (+10.2%) | 13.9% | -11.3% | 23% | 0 | 68% | 9% | Survived |
|  | recommended | +31.7% (+24.3%) | 7.8% | -8.8% | 24% | 0 | 21% | 15% | Survived |
| Last 30 days (Nov 5-Dec 5 2026) | spec | +30.8% (+13.7%) | 11.4% | -8.6% | 24% | 0 | 55% | 9% | Survived |
|  | recommended | +37.4% (+31.0%) | 5.2% | -4.2% | 18% | 0 | 25% | 16% | Survived |

### T3A. Headline per regime — Tier A $250, medium demand (6 buyers/h), 8 demand seeds

| Regime | Rules | LP P&L median (worst seed) | Max drawdown | Worst day | Worst single pool (% of its seed) | Pools that owed more than their vault | Payouts ÷ premiums | Buyers served | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| FTX crash | spec | -0.7% (-7.6%) | 8.3% | -7.6% | 15% | 0 | 129% | 2% | Survived |
|  | recommended | +0.7% (-1.3%) | 7.0% | -4.1% | 7% | 0 | 58% | 5% | Survived |
| Aug 5 2024 flash crash | spec | -1.7% (-6.3%) | 8.5% | -7.1% | 15% | 0 | 174% | 1% | Survived |
|  | recommended | +10.9% (-1.6%) | 4.7% | -2.1% | 8% | 0 | 17% | 13% | Survived |
| Jan 2025 ATH pump (incl. Jan 17-19) | spec | +1.2% (-0.9%) | 8.4% | -7.0% | 12% | 0 | 52% | 3% | Survived |
|  | recommended | +20.9% (-0.9%) | 4.1% | -2.3% | 11% | 0 | 23% | 15% | Survived |
| Nov 2024 bull run | spec | +4.2% (-4.3%) | 11.3% | -9.2% | 18% | 0 | 36% | 3% | Survived |
|  | recommended | +54.7% (+48.1%) | 4.1% | -3.5% | 11% | 0 | 14% | 19% | Survived |
| Oct 2023 steady bull grind | spec | +13.2% (-6.0%) | 12.1% | -11.2% | 16% | 0 | 30% | 3% | Survived |
|  | recommended | +53.2% (-0.3%) | 3.1% | -2.7% | 11% | 0 | 14% | 19% | Survived |
| Jun 2025 choppy sideways | spec | +22.0% (+11.8%) | 11.1% | -9.5% | 19% | 0 | 30% | 3% | Survived |
|  | recommended | +59.9% (+54.1%) | 3.5% | -2.4% | 12% | 0 | 10% | 21% | Survived |
| Jan 2026 bear grind | spec | +27.0% (-3.3%) | 12.3% | -11.3% | 22% | 0 | 39% | 3% | Survived |
|  | recommended | +64.2% (+57.2%) | 3.1% | -1.4% | 7% | 0 | 6% | 21% | Survived |
| Feb 2025 bear selloff | spec | -4.6% (-7.3%) | 8.3% | -7.3% | 16% | 0 | 326% | 0% | Survived |
|  | recommended | +46.3% (+38.2%) | 7.3% | -4.9% | 12% | 0 | 10% | 18% | Survived |
| Last 30 days (Nov 5-Dec 5 2026) | spec | +24.0% (-0.2%) | 11.7% | -10.2% | 23% | 0 | 38% | 3% | Survived |
|  | recommended | +53.7% (+49.6%) | 3.0% | -2.6% | 8% | 0 | 13% | 20% | Survived |


### T4-V0. Every demand scenario, Tier B, spec rules — LP P&L median (worst seed) / max drawdown

| Flow | ftx | aug5 | jan25 | nov24 | oct23 | jun25 | jan26 | feb25 | recent |
|---|---|---|---|---|---|---|---|---|---|
| low | -2% (-6%) / 8% | +2% (-1%) / 7% | +5% (+1%) / 12% | +21% (+8%) / 8% | +13% (+8%) / 8% | +28% (+13%) / 9% | +34% (+22%) / 8% | +7% (-4%) / 12% | +22% (+13%) / 8% |
| med | -3% (-14%) / 16% | -1% (-5%) / 13% | +13% (+3%) / 13% | +33% (+22%) / 10% | +19% (+12%) / 13% | +41% (+21%) / 12% | +52% (+43%) / 8% | +14% (+10%) / 14% | +31% (+14%) / 11% |
| high | -11% (-23%) / 29% | -2% (-6%) / 21% | +13% (-4%) / 16% | +47% (+35%) / 12% | +40% (+25%) / 17% | +65% (+42%) / 13% | +77% (+58%) / 15% | +29% (+12%) / 17% | +51% (+37%) / 12% |
| skew | -6% (-11%) / 14% | +0% (-9%) / 18% | +10% (+1%) / 15% | +40% (+24%) / 12% | +29% (+4%) / 18% | +44% (+19%) / 18% | +54% (+38%) / 11% | +18% (+12%) / 17% | +37% (+19%) / 14% |
| informed | -11% (-18%) / 20% | +2% (-6%) / 12% | -0% (-9%) / 17% | +26% (+18%) / 11% | +24% (+7%) / 10% | +31% (+17%) / 10% | +47% (+39%) / 9% | +5% (-4%) / 17% | +21% (+15%) / 12% |
| arb | -10% (-43%) / 48% | -1% (-5%) / 13% | +12% (-3%) / 23% | +31% (+22%) / 18% | -35% (-64%) / 65% | +26% (-18%) / 31% | +43% (+21%) / 19% | +10% (-4%) / 21% | +30% (-7%) / 27% |
| competitive | +126% (+51%) / 41% | +78% (+8%) / 51% | +121% (+59%) / 60% | +53% (-16%) / 67% | +79% (-54%) / 80% | +15% (-53%) / 74% | -52% (-57%) / 65% | +117% (+40%) / 68% | +50% (-56%) / 68% |
| arbNoPull | -57% (-69%) / 70% | -47% (-67%) / 68% | -59% (-71%) / 73% | -58% (-63%) / 65% | -55% (-61%) / 62% | -52% (-63%) / 68% | -8% (-30%) / 51% | -51% (-69%) / 71% | -53% (-62%) / 69% |

### T4-REC. Every demand scenario, Tier B, recommended rules — LP P&L median (worst seed) / max drawdown

| Flow | ftx | aug5 | jan25 | nov24 | oct23 | jun25 | jan26 | feb25 | recent |
|---|---|---|---|---|---|---|---|---|---|
| low | -0% (-2%) / 5% | +5% (+3%) / 2% | +7% (+0%) / 8% | +22% (+14%) / 4% | +15% (+12%) / 5% | +22% (+17%) / 3% | +24% (+19%) / 3% | +15% (+10%) / 5% | +18% (+15%) / 4% |
| med | +1% (-6%) / 8% | +8% (+5%) / 5% | +15% (+10%) / 6% | +36% (+32%) / 6% | +39% (+28%) / 5% | +41% (+37%) / 5% | +46% (+40%) / 5% | +32% (+24%) / 8% | +37% (+31%) / 5% |
| high | -2% (-6%) / 11% | +15% (+14%) / 4% | +28% (+21%) / 7% | +70% (+59%) / 8% | +69% (+59%) / 5% | +78% (+69%) / 6% | +82% (+71%) / 4% | +60% (+38%) / 8% | +64% (+52%) / 7% |
| skew | +0% (-5%) / 9% | +11% (+6%) / 4% | +17% (+12%) / 5% | +47% (+41%) / 5% | +41% (+33%) / 7% | +51% (+43%) / 4% | +53% (+45%) / 4% | +40% (+30%) / 5% | +47% (+42%) / 4% |
| informed | -6% (-17%) / 18% | +4% (-8%) / 14% | +3% (-3%) / 12% | +25% (+14%) / 10% | +15% (+8%) / 12% | +33% (+28%) / 5% | +32% (+28%) / 5% | +20% (+10%) / 9% | +21% (+9%) / 11% |
| arb | +1% (-6%) / 8% | +8% (+5%) / 5% | +15% (-0%) / 26% | +34% (+22%) / 18% | +21% (+2%) / 28% | +41% (+27%) / 22% | +46% (+32%) / 12% | +32% (+15%) / 31% | +37% (+18%) / 20% |
| competitive | -6% (-14%) / 23% | -11% (-28%) / 33% | +25% (-22%) / 46% | -38% (-40%) / 55% | -25% (-42%) / 53% | -20% (-26%) / 40% | -12% (-23%) / 36% | -23% (-38%) / 55% | -12% (-23%) / 46% |
| arbNoPull | -34% (-54%) / 54% | -32% (-47%) / 49% | -28% (-48%) / 51% | -4% (-23%) / 38% | -39% (-47%) / 50% | +3% (-29%) / 37% | -12% (-38%) / 50% | -39% (-55%) / 56% | -28% (-44%) / 50% |


Note on the spec's "competitive" row: the big swings (+126% in FTX, −57% in Jan 2026) happen because NO-sellers flip the LP into being *long* crashes. It isn't stable either way.

### T5. Rule variants, Tier B, worst case across all 9 regimes

Cells: worst median-seed P&L / worst single-seed P&L / worst max drawdown. "Fair" = low, medium, high and adverse-skew demand.

| Variant | Fair flow | Informed (20%, 60-min foresight) | Latency arb, keeper can pull | Latency arb, pull fails (V5) | NO-side sellers | Avg 30-day P&L, medium | Losing cells (of 72) |
|---|---|---|---|---|---|---|---|
| **V0** Spec as written | -11% / -23% / 29% | -11% / -18% / 20% | -35% / -64% / 65% | -59% / -71% / 73% | -52% / -57% / 80% | +31% | 21 |
| **V1** Premium x1.5 (vol multiplier on quote) | -4% / -10% / 20% | -8% / -19% / 21% | -20% / -61% / 62% | -59% / -72% / 72% | -50% / -55% / 72% | +30% | 22 |
| **V2** Halt/pull zone 1.0% (was 0.5%) | -10% / -23% / 29% | -12% / -18% / 20% | -18% / -43% / 48% | -57% / -69% / 71% | -52% / -57% / 75% | +33% | 22 |
| **V3** Pool utilization stop 50% (was 80%) | -11% / -23% / 29% | -11% / -18% / 20% | -35% / -64% / 65% | -59% / -71% / 73% | -52% / -57% / 80% | +31% | 21 |
| **V4** Direction balancing: crowded side + momentum priced up | -5% / -15% / 20% | -8% / -19% / 20% | -17% / -54% / 55% | -59% / -70% / 70% | -53% / -57% / 76% | +30% | 17 |
| **V5** First-loss reserve: 10% of premium + project fee cut | -11% / -23% / 28% | -11% / -18% / 20% | -35% / -64% / 66% | -60% / -71% / 75% | -51% / -57% / 81% | +33% | 22 |
| **V6** Stricter crisis: 2x vol, 1.5%/5m, 4%/60m, 15-min cooldown | -7% / -13% / 24% | -7% / -15% / 18% | -4% / -22% / 34% | -60% / -68% / 71% | -54% / -57% / 76% | +32% | 19 |
| **V7** 24h covers: <=25% of capital, none in ELEVATED | -3% / -8% / 14% | -14% / -24% / 26% | -25% / -63% / 64% | -58% / -68% / 73% | -51% / -53% / 68% | +86% | 22 |
| **V8** Lower caps: global 50%, side 30% | -5% / -13% / 16% | -5% / -13% / 14% | -13% / -23% / 35% | -31% / -36% / 41% | -20% / -23% / 60% | +19% | 25 |
| **S1** Sensitivity: no 3% price floor (pure model quote) | -12% / -13% / 22% | -12% / -25% / 26% | -38% / -55% / 58% | -60% / -73% / 74% | -51% / -55% / 81% | +22% | 26 |
| **S2** Sensitivity: keeper re-quotes both ways on every sale | -34% / -60% / 68% | -25% / -49% / 49% | -22% / -47% / 53% | -31% / -50% / 56% | -62% / -83% / 92% | -11% | 61 |
| **S3** Sensitivity: smaller pools (seed 10% of capital, cover 10% of seed) | -9% / -13% / 17% | -13% / -16% / 20% | -17% / -47% / 48% | -77% / -86% / 86% | -37% / -80% / 83% | +33% | 18 |
| **R1** Combo: x1.5 quote + 1% halt/pull + strict crisis + 24h limits | -2% / -7% / 12% | -12% / -16% / 28% | +1% / -13% / 27% | -54% / -66% / 70% | -37% / -51% / 57% | +78% | 19 |
| **R2** R1 + direction balancing (RECOMMENDED candidate) | -2% / -9% / 14% | -12% / -18% / 20% | +2% / -4% / 32% | -52% / -66% / 71% | -49% / -54% / 63% | +77% | 17 |
| **R4** R2 with x1.3 quote instead of x1.5 | -1% / -7% / 12% | -9% / -18% / 20% | +1% / -5% / 28% | -53% / -68% / 71% | -47% / -52% / 66% | +78% | 17 |
| **R5** R2 without the 3% price floor (pure model x1.5) | -4% / -14% / 16% | -25% / -32% / 34% | -3% / -38% / 47% | -56% / -68% / 69% | -51% / -53% / 64% | +11% | 34 |
| **R6** R2 but seed floor 1% (not 3%) and x1.25 quote | -5% / -10% / 17% | -16% / -32% / 34% | -4% / -12% / 36% | -59% / -68% / 69% | -28% / -52% / 63% | +30% | 26 |
| **R7** R2 + lower caps (global 60%, side 40%) | -1% / -4% / 8% | -11% / -16% / 17% | +2% / -1% / 38% | -44% / -52% / 58% | -38% / -42% / 55% | +40% | 17 |
| **REC** RECOMMENDED: x1.3 quote, 1% halt/pull, strict crisis, 24h limits, direction balancing, caps 60%/40% | -2% / -6% / 11% | -6% / -17% / 18% | +1% / -6% / 31% | -39% / -55% / 56% | -38% / -42% / 55% | +38% | 19 |
| **RECg** REC + guardian budget 25% of seed | -2% / -6% / 10% | -5% / -17% / 18% | -0% / -4% / 26% | -38% / -57% / 63% | -38% / -41% / 66% | +38% | 19 |
| **RECh** REC + 1.5% halt/pull zone | -4% / -6% / 9% | -7% / -21% / 21% | -0% / -3% / 31% | -41% / -54% / 54% | -32% / -41% / 56% | +28% | 21 |
| **RECw** REC + just-in-time pools (keeper pulls liquidity 2 min after creation; post-hackathon, needs V5) | -1% / -3% / 7% | -8% / -18% / 19% | +1% / -3% / 5% | -39% / -55% / 56% | -34% / -40% / 51% | +34% | 19 |
| **RECj** REC + atomic just-in-time pools (create, sell, pull liquidity in the same minute; post-hackathon, needs V5) | -1% / -5% / 8% | -8% / -18% / 19% | +1% / -3% / 5% | -39% / -55% / 56% | +1% / -3% / 5% | +35% | 12 |


What the variants taught us:
- **Helped most:** a higher quote multiplier (V1), limits on 24h exposure (V7), direction balancing (V4), lower caps (V8) and stricter crisis triggers (V6). Combined (REC), the worst honest-flow window improves from −23% to −6%, and drawdown from 29% to 11%.
- **No effect:** the 50% utilization stop (V3), because the per-cover cap and the 35% premium cap always bind first. A first-loss reserve (V5) just moves money around; it doesn't make LPs safer in a crash that starts with an empty reserve.
- **Hurt:** re-quoting both ways on every sale (S2), because each re-quote is a trade that burns 1% to the DAO, about −34% worst case. Dropping the 3% floor (S1, R5) collapses the yield and adds losing windows. Smaller pools (S3) are worse against arbs.
- **Only structural fixes beat the adversaries:** atomic JIT pools (RECj) took NO-sellers from −42% to −3% and latency arbs to −3%, but only if liquidity can be pulled (probe V5).

### T6. Continuous long runs (yield estimate). Backtest estimate, not a promise. Profits are swept out (no compounding).

| Window | Tier | Rules | Demand | LP P&L per year | Max drawdown | Worst day | Payouts ÷ premiums | Pool rent per year (keeper SOL) | LP P&L minus rent |
|---|---|---|---|---|---|---|---|---|---|
| 2025 | B | spec | low | +265% | 14.1% | -7.3% | 51% | $7,146 | -449% |
| 2025 | B | spec | med | +412% | 17.1% | -8.8% | 45% | $7,797 | -367% |
| 2025 | B | spec | competitive | +772% | 60.1% | -60.2% | 48% | $8,160 | -44% |
| 2025 | B | rec | low | +256% | 6.3% | -4.3% | 21% | $9,667 | -711% |
| 2025 | B | rec | med | +487% | 6.1% | -6.6% | 15% | $17,926 | -1305% |
| 2025 | B | rec | competitive | -38% | 44.5% | -10.2% | 17% | $2,627 | -301% |
| 2025 | B | rec + atomic JIT | low | +232% | 3.4% | -3.8% | 15% | $9,698 | -738% |
| 2025 | B | rec + atomic JIT | med | +425% | 3.9% | -3.2% | 14% | $17,811 | -1356% |
| 2025 | B | rec + atomic JIT | competitive | +425% | 3.9% | -3.2% | 14% | $17,811 | -1356% |
| 2025 | C | spec | low | +265% | 14.1% | -7.3% | 51% | $7,146 | +123% |
| 2025 | C | spec | med | +412% | 17.1% | -8.8% | 45% | $7,797 | +256% |
| 2025 | C | spec | competitive | +772% | 60.1% | -60.2% | 48% | $8,160 | +609% |
| 2025 | C | rec | low | +256% | 6.3% | -4.3% | 21% | $9,667 | +62% |
| 2025 | C | rec | med | +487% | 6.1% | -6.6% | 15% | $17,926 | +129% |
| 2025 | C | rec | competitive | -38% | 44.5% | -10.2% | 17% | $2,627 | -91% |
| 2025 | C | rec + atomic JIT | low | +232% | 3.4% | -3.8% | 15% | $9,698 | +38% |
| 2025 | C | rec + atomic JIT | med | +425% | 3.9% | -3.2% | 14% | $17,811 | +69% |
| 2025 | C | rec + atomic JIT | competitive | +425% | 3.9% | -3.2% | 14% | $17,811 | +69% |
| Jan 2023–Oct 2026 | B | spec | low | +271% | 16.2% | -9.1% | 46% | $7,192 | -449% |
| Jan 2023–Oct 2026 | B | spec | med | +384% | 22.0% | -11.3% | 48% | $7,754 | -391% |
| Jan 2023–Oct 2026 | B | spec | competitive | +615% | 67.5% | -71.9% | 46% | $8,151 | -200% |
| Jan 2023–Oct 2026 | B | rec | low | +246% | 5.8% | -5.0% | 18% | $9,623 | -716% |
| Jan 2023–Oct 2026 | B | rec | med | +485% | 4.5% | -5.8% | 16% | $17,706 | -1285% |
| Jan 2023–Oct 2026 | B | rec | competitive | -10% | 82.3% | -33.1% | 23% | $1,197 | -130% |
| Jan 2023–Oct 2026 | B | rec + atomic JIT | low | +232% | 4.5% | -3.7% | 17% | $9,666 | -735% |
| Jan 2023–Oct 2026 | B | rec + atomic JIT | med | +412% | 4.2% | -4.0% | 16% | $17,703 | -1358% |
| Jan 2023–Oct 2026 | B | rec + atomic JIT | competitive | +412% | 4.2% | -4.0% | 16% | $17,703 | -1358% |
| Jan 2023–Oct 2026 | C | spec | low | +271% | 16.2% | -9.1% | 46% | $7,192 | +127% |
| Jan 2023–Oct 2026 | C | spec | med | +384% | 22.0% | -11.3% | 48% | $7,754 | +229% |
| Jan 2023–Oct 2026 | C | spec | competitive | +615% | 67.5% | -71.9% | 46% | $8,151 | +452% |
| Jan 2023–Oct 2026 | C | rec | low | +246% | 5.8% | -5.0% | 18% | $9,623 | +54% |
| Jan 2023–Oct 2026 | C | rec | med | +485% | 4.5% | -5.8% | 16% | $17,706 | +131% |
| Jan 2023–Oct 2026 | C | rec | competitive | -10% | 82.3% | -33.1% | 23% | $1,197 | -34% |
| Jan 2023–Oct 2026 | C | rec + atomic JIT | low | +232% | 4.5% | -3.7% | 17% | $9,666 | +38% |
| Jan 2023–Oct 2026 | C | rec + atomic JIT | med | +412% | 4.2% | -4.0% | 16% | $17,703 | +58% |
| Jan 2023–Oct 2026 | C | rec + atomic JIT | competitive | +412% | 4.2% | -4.0% | 16% | $17,703 | +58% |


### T6b. Realistic launch pace: ~5 covers/day (0.2 buyers/h), full 2025, 6 seeds (backtest estimate)

| Rules | Tier | Covers sold | Premiums | Payouts | Payouts ÷ premiums | LP P&L (2025) | Max DD | Pool rent | LP P&L minus rent |
|---|---|---|---|---|---|---|---|---|---|
| spec | B | 1,199 | $1,508 | $702 | 47% | $787 (+79%) | 7.6% | $2,598 (1181 pools) | $-1,811 (-181%) |
| spec | C | 1,199 | $7,539 | $3,509 | 47% | $3,934 (+79%) | 7.6% | $2,598 (1181 pools) | $1,336 (+27%) |
| recommended | B | 782 | $652 | $159 | 24% | $482 (+48%) | 6.3% | $1,850 (841 pools) | $-1,368 (-137%) |
| recommended | C | 782 | $3,261 | $793 | 24% | $2,410 (+48%) | 6.3% | $1,850 (841 pools) | $560 (+11%) |
| rec + atomic JIT | B | 785 | $646 | $156 | 24% | $480 (+48%) | 6.2% | $1,874 (852 pools) | $-1,394 (-139%) |
| rec + atomic JIT | C | 785 | $3,231 | $782 | 24% | $2,400 (+48%) | 6.2% | $1,874 (852 pools) | $526 (+11%) |

### T7. Solvency invariants

- Configurations run: 5,328 (5184 short-window configs x 8 seeds + 144 long-run configs x 4 seeds).
- Pools whose claims ever exceeded their own vault: **0**.
- Largest loss on a single pool: **107.0% of that pool's seed**. Pools that lost more than their seed: 89. Every case was caused by costs the sim charges to LPs outside the pool (keeper re-quote fees, reserve skim), never by an unbacked claim.

## 4. Where LPs lose money anyway (honest list)

- **FTX-type multi-day collapses:** flat to −6% even with the best rules. 24h long covers sold in the calm hours between crisis pauses get hit the next day. Crisis mode doesn't protect cover that was already sold.
- **Trend-side 24h covers in pumps and bear selloffs:** underpriced by the driftless model (T2 ⚠️). Capped, not eliminated.
- **Informed buyers:** 20% with perfect 1-hour foresight cost up to −17% in FTX (worst seed) under the recommended rules.
- **If the keeper can't pull liquidity (V5 fails):** a fast bot can take up to 39% per window at the median (55% in the worst seed). That's the single biggest risk, so **probe V5 decides whether mainnet is safe at all.**
- **Professional NO-side sellers:** LPs lose 6–38% in 8 of 9 windows until pools are atomic JIT or priced close to fair. This also means the high backtest yields won't last once real competition shows up.
- **Rent:** at Tier A/B sizes, the keeper's pool rent ($1.9k–$18k per year) exceeds LP profit. A minimum cover size, longer-lived shared pools or passing rent into the premium are all required before mainnet.
- **Tier A ($250)** can't hold more than one pool, and under the spec caps (50% side cap, $125 seed) it **stops selling after its first loss**. The recommended caps shrink its seed to $100 and its max cover to $8.

**For LP marketing:** "survives crashes and pumps" is supported by the numbers for honest flow. "High yield" is supported only as a backtest estimate that depends on demand and on our pricing staying above real touch odds. Say both plainly, and show realized yield from real pools once they exist.

## 5. Recommended rules: paste-ready for the owner's dev

> **Airbag risk update from the regime backtest (P1, before the Mon Dec 7 6:00 PM CST freeze). Config plus small gate logic only, no new SDK calls.** Source: `/workspace/airbag/REGIME_BACKTEST.md` §5. All numbers go in `src/lib/risk/config.ts` (`RISK`). Live pools only; `:D` demo pools stay exempt as in SOLVENCY spec §2.
>
> 1. **Quote multiplier.** Add `PRICE_MULT: 1.3`. Seed price = clamp(`PRICE_MULT` × p_model(σ_eff), 300..9500 bps). Guardian target and the R-PRICE-1 floor both use `PRICE_MULT` × p_model.
> 2. **Wider halt and pull zone.** `HALT_ZONE_PCT: 1.0` (was 0.5). Use the same distance for R-GUARD-2's pull trigger. Live 5m Fast strikes must be ≥ 1.5% away. Keep the ±0.25% 5m pool as `DEMO-GRADE` only.
> 3. **Stricter CRISIS.** `REGIME.crisisX: 2.0` (was 2.5), `crisisMove5mPct: 1.5` (was 2.5), and a new `crisisMove60mPct: 4.0`, where 5-min and 60-min moves use the high/low inside the window, not only closes. Add `CRISIS_COOLDOWN_MIN: 15` on top of the 5-min hysteresis. In CRISIS: no new sales or pools, and the keeper pulls its liquidity from open live pools (R-GUARD-2).
> 4. **24h limits.** `MAX_24H_SEED_FRAC: 0.25`: Σ seeds of unresolved 24h pools ≤ 25% of capital. No 24h sales in ELEVATED.
> 5. **Direction balancing.** quote multiplier ×= min(3, 1 + 1.0 × imbalance + 0.5 × towardMove60m / 1%). Here imbalance = max(0, (soldPayout_side − soldPayout_otherSide) / max(sum, seed)), and towardMove60m = the 60-min move toward that side's barrier (a drop for long cover, a rise for short cover). Show it in the quote breakdown as "busy-side surcharge".
> 6. **Lower caps.** `GLOBAL_SEED_CAP_FRAC: 0.60` (was 0.80), `SIDE_SEED_CAP_FRAC: 0.40` (was 0.50). If `COVER_SEED_USDC > SIDE_SEED_CAP_FRAC × capital`, shrink the seed and `MAX_PAYOUT_PER_COVER_USDC` in proportion.
> 7. **Keep as is:** the 0.85 model floor, guardian trigger 0.90 and guardian budget ≤ 10% of a pool's seed, the 80% utilization stop, the 35% premium cap, and min strike distances. **Don't** re-quote both ways on every sale; every re-quote is a swap that pays 1% to the DAO.
> 8. **Tests (Vitest).** (a) Each rule's gate has a unit test. (b) Replay the fixture `regime-backtest/data/SOLUSDT-1m-2022-11.csv` (Nov 6–14) through the gates and assert no sale happens while CRISIS is active and no live pool sells within 1% of its strike. (c) Assert `soldPayout ≤ vaultBalance` for every pool after every step.
> 9. **UI copy (Earn Yield).** "Backtested on real SOL data through FTX (−62%) and the Jan 2025 pump: worst 9-day window −6% for LPs. Backtest, not a promise. You can lose your deposit." No APY badge until there's real realized yield.

**Post-hackathon (do not start before the freeze):**
- **P0:** run probe **V5** (pulling keeper liquidity keeps YES holders whole and stops further buys). If it fails, mainnet LP capital is exposed to latency bots (up to −39% median and −55% worst seed per window).
- **Atomic JIT pools:** one transaction that creates the pool, fills the buyer and pulls the keeper's remaining liquidity, so no resting liquidity is left for bots or NO-sellers. That needs V5 plus rent economics: a minimum cover size, or rent passed into the premium.
- Keeper tick ≤ 2 s, plus a CEX-lead pull trigger (pull when Binance/Pyth is within the halt zone even if the Phoenix mark isn't yet).
- **Drift-aware 24h pricing:** add a trend term for 24h covers; T2 shows the trend side is underpriced.
- Calibrate σ_eff from realized touch rates on live pools. Monitor NO-side flow, and if it shows up, price closer to fair.
- Audit before outside LP money; a multisig keeper.

## 6. README paragraph: "Survives crashes and pumps" (judge-friendly, real backtest numbers only)

> **Survives crashes and pumps.** We replayed Airbag's pool math against real Binance SOL 1-minute prices from nine market regimes: the FTX collapse (−62% in 9 days), the Aug 5 2024 flash crash, the Jan 2025 run to $295, an +80% bull grind, a choppy sideways month, two bear markets and the last 30 days (−38%). Across 42,048 simulated runs, no pool ever owed more than the collateral in its own vault, because every cover is fully backed in its own pm-AMM vault. With our hardened risk rules (volatility pauses, a 1% no-sale zone near strikes, 24h exposure caps and busy-side pricing), the underwriting pool's worst result in any regime was −6.3%, with a worst drawdown of 11%. Cover sales paused automatically for 76% of the FTX window, so new covers weren't sold into the crash. Backtest on assumed buyer demand. It is not a guarantee, and underwriters can lose their deposit.

## 7. Key assumptions and caveats

- **Demand is assumed.** All yields scale with it. The 5-covers-a-day run (T6b) is the most realistic launch case, and even that is a guess.
- **1-minute candles:** touches inside a minute are caught (high/low), but sub-minute ordering isn't. The latency bot gets a full minute of foresight, which is an upper bound; real edges are seconds.
- **Binance spot is not Phoenix mark/oracle.** There's basis risk (spec §8.7), and Binance wicks may be deeper than Phoenix's.
- **Guardian and pull behaviour** assume probes V1, V5 and V6 pass. Trade-by-trade price impact uses the verified invariant, not on-chain swaps.
- **The NO-seller model** (fair value from realized 15-min vol, 0.2% minimum edge) is one plausible competitor, not a measurement.
- **Rent** is $2.2 per pool at SOL ≈ $55. Pool counts come from this demand model.
- **Not modelled:** Phoenix outages, keeper downtime, oracle manipulation, gas, or LP deposit/withdrawal timing.
- Random seeds only change buyer arrivals. The price path is the same real data every time.

## 8. Reproduce
See `regime-backtest/README.md`. Main files: `sim.cjs` (engine), `variants.cjs` (flows and rules), `calibrate.cjs`, `grid.cjs`, `report.cjs`; results are in `results/`.
