> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag: LP Yield Spec (Safe and Boost tranches, Earn Yield panel, token backstop)

Written Sat Dec 5, 2026 (CST) for the owner's Claude dev. It builds on `REGIME_BACKTEST.md`, `REAL_MONEY_TEST_PLAN.md` and `regime-backtest/results/adversarial.md`. Nothing here was deployed, sent or funded.

The only fixed date is **submission: Tue Dec 8, 3 PM CST**. Anything in the "Dec 8" column that isn't stable at submission ships with its flag off and lands after.

**Prices are 100% real** (Binance SOL 1-minute candles, the same files as the regime backtest). **Buyer demand is assumed** (Poisson). Airbag has 0 real policies, so every yield number below is a backtest estimate on assumed demand. None of them is a promise.

---

## 0. Read this first

1. **Tranches don't create yield. They split the same book into a safer piece and a riskier piece.** The whole book earns exactly what today's single pool earns. Safe gives up part of its income, and in exchange Boost takes every loss first.
2. **Three things raise LP yield:**
   - **The critical fixes** (pull-on-touch, 1% halt zone, crisis pull, 0.85× model floor, windowed resolver). As built, LPs lost 74–82% in every regime under bots. With the fixes, the book ends between −19% and +39% per window.
   - **Getting pool rent off the LPs.** Rent is about $1,700–1,950 a year at launch pace, a fixed cost that doesn't depend on book size.
   - **The tranche split itself**, which lets cautious money in without exposing it to the first loss.
3. **Recommended split:**

   | Setting | Value |
   |---|---|
   | Boost size | **⅓ of the book** (Boost = 50% of Safe) |
   | Hard floor | Boost ≥ **25% of the book** (Boost ≥ ⅓ of Safe). Below the floor, the keeper shrinks new exposure. |
   | Safe coupon | Safe is paid first: **κ = 40% of its pro-rata share of gross LP income** |
   | Boost | Gets the rest of the income and pays every claim |
   | `LP_FEE_SHARE` | Stays at **0.8** |
   | Project's 20% of the creator fee | Goes to **pool rent first**. Any surplus goes to a first-loss reserve. |

4. **Headline numbers.** Source: `regime-backtest/results/tranche.md` and `results/yield-backtest.json`. The realistic launch pace is about 5 covers a day.

   | Case | Safe | Boost | Today's single pool |
   |---|---|---|---|
   | Full 2025, honest buyers, gross of rent | **+39.4%/yr** (worst seed +37.9%) | **+83.1%/yr** (worst seed +46.9%) | +53.8% |
   | Jan 2023 – Oct 2026, honest, gross (simple annualised) | **+39.6%/yr** | **+85.0%/yr** | +54.5% |
   | Full 2025, honest, **$20k book, rent charged to LPs** | **+39.6%/yr** | **+53.7%/yr** | +44.3% |
   | Full 2025, honest, **$5k book, rent charged to LPs** | +37.7%/yr | **−36.7%/yr** (rent kills Boost) | +15.0% |
   | Full 2025, **fast bots** (1-min perfect foresight on every pool, an upper bound) | +37.5% | **−100% (wiped)** | −20.6% |
   | Jan 2023 – Oct 2026, fast bots | +7.4%/yr | **−100% (wiped)** | −9.6%/yr |

   - **Safe ended every simulated run above principal; it dipped up to 3.1% within a run.** That is 582 runs: 9 regime windows and 2 multi-year runs, × honest and bot flows, × 4–6 seeds, × 3 book/rent views (3 × (162 + 32); `docs/yield/tranche.md` counts Safe losing money in 0/162 and 0/32 in each view). Each run simulates a fixed book: ⅔ Safe and ⅓ Boost set at the start, with no deposits or withdrawals during the run. Its worst window ended at +1.3%. The 3.1% dip (measured from Safe's high point within the run) was in the Oct 2023 window under bots with a 2-minute oracle lag, after Boost was wiped (`docs/yield/tranche.md`, `docs/yield/yield-backtest.json`). That's a backtest fact, not a guarantee. *(Corrected Dec 6: this line used to say Safe never went below its principal at any point, which was wrong.)*
   - **The yield backtest used an older crisis rule.** Its `FIX_ALL` rule set pulls on a 2.5% move in 5 minutes (§1.1). The live keeper's rule is stricter: a 1.5% move in 5 minutes, a 4% move in 60 minutes, or volatility over 2× its base (`src/lib/risk/config.ts`). The yield figures have not been re-run on the live rule.
   - **Boost** was never wiped with honest buyers. The worst honest window was **−50.8%** (Aug 5, 2024 crash, worst seed, gross of rent). With rent charged to a $5k book, honest Boost fell **−98%** over 2023–26, which is why §2.4 sets a $20k minimum book. Boost was wiped in **15 of 16** year-plus runs with fast bots, and in 11 of 108 bot runs over short windows.
   - **These yields are high because the quotes charge several times the real touch rate** (REGIME_BACKTEST T2). Competition and NO-side sellers will compress them. Never show them as an APY badge.
5. **What can ship for Dec 8 (devnet):**
   - The waterfall as a pure TypeScript module, with property tests (Y1).
   - A **read-only "house book" ledger** that splits the keeper's own devnet capital into Safe and Boost and runs the real waterfall on every settled pool (Y2).
   - **The Earn Yield panel and calculator** with honest copy, and a token boost row labeled "Coming with token launch" (Y3).
   - User tranche deposits on devnet are a **flagged stretch** (Y4, `EARN_TRANCHE_DEPOSITS=false` by default).
   - **Later:** the on-chain vault program, outside mainnet money, the token backstop (after Dec 15) and the rent fix.

---

## 1. Yield math

### 1.1 What was modelled

- **Engine:** `regime-backtest/adversarial.cjs`, reused verbatim. `tranche.cjs` loads it and instruments `settle()` to emit per-pool events (LP income, claims paid, the project's fee share), plus each pool creation for rent.
- **Rules:** `FIX_ALL` = pull on touch + 1% halt/pull zone + 40% side cap + 60% global cap + 0.85× model floor + crisis pull (2.5% move in 5 min; an older, simpler crisis rule than the live keeper's 1.5% in 5 min / 4% in 60 min / 2× volatility) + windowed candles. This is the "critical fixes in" case the owner asked for.
- **Book:** Tier B, $1,000 ($250 seed, $25 max cover). Percent results scale with book size because seeds and cover caps scale with it. **Pool rent does not scale**, so rent is modelled separately at $5k and $20k.
- **Fees:**
  - The pm-AMM fee is 2%: 1% to the protocol and 1% to the market creator (the keeper).
  - LPs get 100% of premium plus `LP_FEE_SHARE` = 80% of the creator fee. The project keeps 20%, which is 0.2% of cover volume.
- **Flows:**
  - **Regime windows:** medium demand (6 buyers/h), as in adversarial.md. "Honest" means honest buyers only. "Bots" adds a pre-touch latency bot with 1-minute perfect foresight plus a post-touch sniper. "Bots + 2m lag" gives the bot 2 minutes of foresight.
  - **Long runs:** medium (6/h) and launch pace (0.2/h, about 5 covers a day), honest and bots.
- **Waterfall** (`tranche_waterfall.cjs`, §2.2): daily epochs. Static capital, with no deposits or withdrawals inside a run. Profits accrue to NAV but aren't redeployed, matching the engine's "swept" convention.
- **Rent:** $2.20 per pool (0.04 SOL at SOL ≈ $55, not reclaimable). Three views:
  1. Gross of rent (the keeper or project pays).
  2. $5k book with rent charged to the book after the project fee share.
  3. The same at $20k.
- **Seeds:** 6 per regime row and 4 per long-run row. "Worst seed" is the worst of those.

### 1.2 Annual yield (long runs). Run-rate is simple: total × 365 / days.

**Gross of rent, recommended split:**

| Window | Demand | Single pool (today) | Safe, mean (worst seed) | Boost, mean (worst seed) | Safe max DD | Boost max DD |
|---|---|---|---|---|---|---|
| Full 2025 | launch, honest | +53.8% | **+39.4% (+37.9%)** | **+83.1% (+46.9%)** | 0.0% | 18.9% |
| Full 2025 | launch, bots | −20.6% | +37.5% (+23.6%) | **−100% (−100%)** | 0.0% | 100% |
| Full 2025 | medium, honest | +319.7% | +201.0% (+184.7%) | +559.9% (+488.6%) | 0.0% | 33.6% |
| Full 2025 | medium, bots | +248.5% | +105.0% (+23.3%) | −3.5% (−100%) | 0.0% | 100% |
| Jan 2023 – Oct 2026 (1,400 days) | launch, honest | +54.5%/yr | **+39.6%/yr (+37.8%)** | **+85.0%/yr (+72.1%)** | 0.0% | 26.3% |
| Jan 2023 – Oct 2026 | launch, bots | −9.6%/yr | +7.4%/yr (+3.4%) | wiped | 0.0% | 100% |
| Jan 2023 – Oct 2026 | medium, honest | +322.9%/yr | +202.7%/yr | +566.1%/yr | 0.0% | 39.0% |
| Jan 2023 – Oct 2026 | medium, bots | +177.6%/yr | +17.6%/yr (+3.7%) | wiped | 0.0% | 100% |

**With pool rent charged to the book** (the project's 20% fee share pays first, but at launch pace it's about $2 a year against roughly $1,700–1,950 of rent):

| Window | Demand | Book | Single pool | Safe | Boost |
|---|---|---|---|---|---|
| Full 2025 | launch, honest | $5k | +15.0% | +37.7% | **−36.7%** (worst −69%) |
| Full 2025 | launch, honest | $20k | +44.3% | **+39.6%** | **+53.7%** (worst +16.5%) |
| Jan 2023 – Oct 2026 | launch, honest | $5k | +16.1%/yr | +16.9%/yr | −24.3%/yr (≈ wiped) |
| Jan 2023 – Oct 2026 | launch, honest | $20k | +45.1%/yr | +39.6%/yr | +55.9%/yr |
| Full 2025 | launch, bots | $20k | −27.3% | +34.1% | wiped |

How to read this:
- At launch pace, rent is about $1,700–1,950/yr whatever the book size. On a $5k book that's 34% a year, and because Boost is the residual, Boost pays it.
- **Outside LP money only makes sense once the book is ≥ $20k, or rent stops being charged to LPs** (token SOL, §3, or fewer pools, §2.8).
- In the fast-bot case the tranche does its job: Boost is wiped, the keeper stops opening pools (capacity rule), and Safe ends positive. That protects Safe. **It is not a business that works.** The real fix for bots is in the engine: the CEX-lead pull trigger and atomic JIT pools from REGIME_BACKTEST §5, plus probe V5.

### 1.3 Per regime: window returns (gross of rent, $1k book, medium demand, recommended split)

Window return, mean (worst seed). Bots = preBot1m + sniper. Full table, including "bots + 2m lag" and run-rates: `results/tranche.md`.

| Regime | Days | Flow | Single pool (today) | **Safe** | Safe max DD | **Boost** | Boost max DD |
|---|---|---|---|---|---|---|---|
| FTX crash, Nov 2022 | 9 | honest | −0.3 (−6.4) | **+1.8 (+1.3)** | 0.0% | −4.5 (−21.7) | 22.3% |
| FTX crash, Nov 2022 | 9 | bots | −8.7 (−22.5) | +10.2 (+1.3) | 0.0% | −45.7 (−100) | 100% |
| Aug 5, 2024 flash crash | 10 | honest | −1.9 (−15.1) | +3.6 (+2.7) | 0.0% | **−13.0 (−50.8)** | 54.4% |
| Aug 5, 2024 flash crash | 10 | bots | −5.9 (−28.1) | +3.9 (+2.7) | 0.0% | −26.6 (−100) | 100% |
| Jan 2025 ATH pump | 16 | honest | +8.1 (+4.7) | +6.6 (+4.8) | 0.0% | +11.3 (+0.3) | 21.3% |
| Jan 2025 ATH pump | 16 | bots | +8.1 (+4.7) | +6.6 (+4.8) | 0.0% | +11.3 (+0.3) | 21.3% |
| Nov 2024 bull run | 30 | honest | +24.8 (+15.3) | +13.8 (+12.0) | 0.0% | +47.0 (+18.5) | 15.8% |
| Nov 2024 bull run | 30 | bots | +21.0 (+6.2) | +14.9 (+12.0) | 0.0% | +32.8 (−25.2) | 59.2% |
| Oct 2023 bull grind (+80%) | 31 | honest | +18.1 (+8.8) | +14.7 (+13.3) | 0.0% | +25.2 (−3.4) | 43.1% |
| Oct 2023 bull grind (+80%) | 31 | bots | **−12.8 (−24.3)** | +25.7 (+10.2) | 2.7% | **−84.7 (−100)** | 100% |
| Jun 2025 sideways | 30 | honest | +28.9 (+20.7) | +17.9 (+17.3) | 0.0% | +50.9 (+27.2) | 22.6% |
| Jun 2025 sideways | 30 | bots | +25.0 (+13.4) | +21.0 (+17.3) | 0.0% | +33.5 (−6.3) | 43.0% |
| Jan 2026 bear grind | 31 | honest | +38.7 (+31.7) | +20.3 (+18.0) | 0.0% | +75.7 (+55.4) | 13.7% |
| Jan 2026 bear grind | 31 | bots | +30.0 (+12.9) | +28.0 (+21.3) | 0.0% | +33.4 (−46.2) | 68.6% |
| Feb 2025 bear selloff (−36%) | 28 | honest | +20.3 (+17.5) | +12.8 (+9.6) | 0.0% | +35.3 (+27.3) | 19.3% |
| Feb 2025 bear selloff (−36%) | 28 | bots | +13.5 (−1.2) | +19.9 (+10.0) | 0.0% | −0.2 (−72.6) | 80.8% |
| Last 30 days (to Dec 5, 2026) | 30 | honest | +24.8 (+20.0) | +16.1 (+14.3) | 0.0% | +42.5 (+29.4) | 24.9% |
| Last 30 days (to Dec 5, 2026) | 30 | bots | +17.4 (−0.1) | +25.3 (+16.6) | 0.0% | +1.3 (−82.2) | 88.5% |

**Ranges, honest buyers:**
- Safe: **+1.8% to +20.3% per window**.
- Boost: **−13.0% to +75.7% per window** (worst seed −50.8%).
- Crashes are where Boost gives back. Calm, grinding and trending months are where it earns.

**New finding, not in adversarial.md:** the Oct 2023 +80% bull grind is the worst bot regime for the single pool, at −12.8% and −18.6% with the 2-minute lag. A steady grind makes UP barriers easy to front-run. Add it to the §3.7 backtest gate in REAL_MONEY_TEST_PLAN.

Run-rate APYs for 9–31-day windows are in `tranche.md` because they were asked for. **Do not show them anywhere in the UI.** A 9-day crash annualises to nonsense, for example Safe "+74.7%" during FTX.

### 1.4 Design sweep: why ⅓ and κ = 40%

Worst case over all 162 regime runs and all 32 long runs. Full table: `tranche.md` "Design sweep".

| Design | Safe worst window (162 runs) | Runs where Safe lost money | Boost wiped (162 / 32) | Boost median − Safe median (long runs, gross) |
|---|---|---|---|---|
| Boost 20% / κ 40% | −13.1% | 5/162 | 33/162, 15/32 | +49.2 |
| Boost 25% / κ 40% | −7.3% | 2/162 | 26/162, 15/32 | +39.7 |
| **Boost 33% / κ 40%** | **+1.3%** | **0/162, 0/32** | **11/162, 15/32** | **+9.8** |
| Boost 33% / κ 50% | +1.6% | 0/162 | 11/162, 15/32 | −1.5 |
| Boost 40% / κ 40% | +1.3% | 0/162 | 6/162, 12/32 | −45.6 |
| Single pool (today) | −36.9% | 47/162 | — | — |

- Below ⅓ of the book, Safe takes real losses in bot crashes (−7% to −13% windows). Thinner Boost looks better on paper because it's more leveraged, but it buys that by putting Safe at risk.
- Above κ ≈ 0.45, Boost stops out-earning Safe even with honest flow.
- At 40% Boost, Safe is no safer, but Boost's leverage (and its pitch) is gone.
- The long-run "Boost wiped 15/32" are all bot runs: the 16 bot runs, one of which survived. In honest long runs Boost was never wiped.

### 1.5 Caveats (put a short version in the UI)

- Demand is assumed. All yields scale with how many covers sell per dollar of book. The **launch pace is the honest default**.
- Quotes are far above real touch rates (T2), so margins will compress once others sell the NO side (REGIME_BACKTEST §0.4).
- The bots are perfect-foresight upper bounds on 1-minute bars. Binance isn't the Phoenix mark.
- Pool rent is the largest single cost at small book sizes.
- Nothing models smart-contract risk (pm-AMM is unaudited and upgradeable), keeper key compromise, or legal risk.

---

## 2. Tranche design

### 2.1 Names and roles

| | **Safe** (senior) | **Boost** (junior, first-loss) |
|---|---|---|
| Paid | **First** on income (coupon) | Everything left after the Safe coupon |
| Losses | **Last**: only after the reserve and **all** of Boost are gone | **First**, after the reserve |
| Target size | ⅔ of the book | ⅓ of the book (Boost = 50% of Safe) |
| Hard limit | Safe deposits close when Boost < 50% of Safe | Boost < 25% of the book ⇒ the keeper shrinks new exposure (§2.4) |
| Backtest (launch pace, honest; older crisis rule, see §0) | about +39%/yr; ended every simulated run above principal, dipped up to 3.1% within a run | about +83%/yr gross, +54%/yr at a $20k book after rent; −100% under fast bots |

### 2.2 The exact waterfall (per epoch)

**Epoch:** 24 h, closing at **00:00 UTC (6 PM CST)**. Everything below runs once at each epoch close, over the pools that **settled** during the epoch. A pool settles when it is resolved and the keeper has pulled its remaining collateral.

**Inputs per settled pool `p`**, all in USDC:
- `inc_p` = LP income = premiums the pool received from buyers (net of the 2% fee) **+** `LP_FEE_SHARE` × creator fee earned on that pool's swaps.
- `pnl_p` = (USDC recovered from the pool after settlement) − (seed put in) + `LP_FEE_SHARE` × creator fee. This is measured on-chain.
- `owe_p` = claims paid to YES holders = `inc_p − pnl_p`. It's derived, so it can't be fudged.
- `proj_p` = (1 − `LP_FEE_SHARE`) × creator fee. This is the project's share.
- `rent_p` = SOL rent of the pool at creation, in USDC at the creation-time SOL price.

**Epoch totals:** `INC = Σ inc_p`, `OWE = Σ owe_p`, `PROJ = Σ proj_p`, `RENT = Σ rent_p` (pools created this epoch).

**State:**
- Safe: `S` (NAV), `S0` (principal = net deposits).
- Boost: `J`, `J0`.
- Reserve: `R`.
- Safe impairment: `Sdebt`.

```
# 0. rent: the project share pays pool rent first; the remainder is a book cost (RENT_PAYER=lp) or the project's (RENT_PAYER=project)
fromProj = min(PROJ, RENT);  rentBook = (RENT_PAYER == lp) ? RENT - fromProj : 0
R += PROJ - fromProj                                   # surplus project share -> first-loss reserve

# 1. Safe coupon, paid FIRST out of gross income
wS = clamp(S, 0, S0);  wJ = clamp(J, 0, J0)           # capital at risk, capped at principal (no compounding dilution)
coupon = KAPPA * INC * wS / (wS + wJ)                  # KAPPA = 0.40
S += coupon

# 2. Boost gets the residual and pays every claim and the book's rent share
jNet = INC - coupon - OWE - rentBook
if jNet > 0 and Sdebt > 0:  rep = min(Sdebt, jNet); S += rep; Sdebt -= rep; jNet -= rep   # Boost repays Safe first
if jNet >= 0:  J += jNet
else:
    loss = -jNet
    r = min(R, loss); R -= r; loss -= r                 # reserve
    j = min(J, loss); J -= j; loss -= j                 # Boost NAV (principal + retained earnings)
    if loss > 0: S -= loss; Sdebt += loss               # Safe, only after Boost is zero
```

**Invariants:**
- `ΔS + ΔJ + ΔR = INC − OWE − rentBook + (PROJ − fromProj)`, exactly.
- `S` only falls in an epoch where `J` and `R` are 0 at the end.
- The coupon is ≥ 0, and it is 0 when `INC` is 0.

**Reference implementation:** `regime-backtest/tranche_waterfall.cjs`, function `waterfall()`. The TypeScript port must match `results/waterfall-golden.json` to 1e-6.

**Share accounting.** Each tranche has a share supply. `sharePrice = NAV / shares`. Deposits mint at the epoch-close share price after the waterfall. Withdrawals burn at the share price of the epoch in which they're paid (§2.5). `S0` and `J0` are tracked per tranche as Σ deposits − Σ withdrawn principal, pro rata.

### 2.3 Yield-split rule in one line (for the UI and README)

> Safe is paid first: 40% of what its share of the book would earn. Boost gets everything else and pays every claim. If Boost runs out, Safe pays, and Boost's future income repays Safe before Boost earns again.

### 2.4 Caps

| Constant | Value | Rule |
|---|---|---|
| `BOOST_TARGET` | 1/3 of book | Display target. Safe deposits are accepted while `J_active ≥ 0.5 × S_active` (i.e. Boost ≥ ⅓ of the book). Otherwise "Safe is full. Boost is what lets Safe grow." |
| `BOOST_FLOOR` | 0.25 of book | `capacity = min(S_active + J_active, J_active / 0.25)`. The keeper's `seedCapAllows` uses `capacity` instead of the keeper wallet balance. Below the floor, no new pool opens beyond what capacity allows, and at `J = 0`, **no new pools at all**. Existing pools run to expiry. |
| `KAPPA` | 0.40 | Safe coupon share |
| `LP_FEE_SHARE` | 0.80 | Unchanged |
| `RENT_PAYER` | `project` on devnet; `lp` on mainnet until §3 funds rent | — |
| `MIN_BOOK_FOR_OUTSIDE_LP` | $20,000 | Mainnet only. Below this, rent eats Boost (§1.2). |
| Existing caps | — | All existing caps stay (`GLOBAL_SEED_CAP_FRAC`, side cap, open pools, per-policy, daily loss stop) and apply to `capacity` |

### 2.5 Deposits, withdrawals and cooldowns (these stop LP runs before crashes)

The adversarial run test showed that with pro-rata LP, leavers dodge losses and stayers still lose $0.71 per $1. These rules make leaving early pointless:

1. **Deposits are pending until the next epoch close.** Pending money is **not deployed, earns nothing and bears nothing**. It becomes active at epoch close, after the waterfall, at that share price. Active capital only funds pools opened **after** activation, so nobody can deposit right before a batch of safe pools settles and take their premium.
2. **Withdrawals are queued and locked to existing exposure.**
   - A request takes the shares out of `capacity` **immediately**, so no new pools are opened on them.
   - The shares **stay liable for every pool open at the time of the request**.
   - They're paid at the first epoch close after all of those pools have settled, at that epoch's post-waterfall share price. The longest product is 24 h, so payment comes at the 1st or 2nd epoch close after the request.
   - Seeing a crash coming and asking to leave doesn't help: you still eat the losses on the pools you were backing.
3. **Boost can always leave. Its exit shrinks capacity rather than exposing Safe.** When Boost requests would drop `J_active` below the floor, capacity falls at once (rule 2) and Safe is never backing new pools without its cushion.
4. **Kill switch / CRISIS:** withdrawals keep queuing and paying normally. There's no freeze, because freezes cause runs. The kill switch pulls all pools, and everything settles and pays out at the next epoch close.
5. **Per-epoch payout gate:** at most 50% of a tranche's NAV is paid out per epoch. The rest rolls to the next epoch at that epoch's price. This is an ops guard, not a lock.
6. **Minimums:** deposit ≥ 10 USDC. One open withdrawal request per wallet per tranche.

### 2.6 How it maps onto pm-AMM and the keeper (honest version)

pm-AMM liquidity is **pro-rata per pool** and permissionless. It has no seniority, so **tranches can't be enforced inside pm-AMM**. They live one layer up, in a **vault/accounting layer over the keeper's seed capital**:

```
LP deposits (USDC) ──► Book wallet (keeper-controlled ATA) ──► keeper seeds pm-AMM pools (as today: seedFor / depositLiquidity)
                                      ▲                                    │
                                      └──── recovered collateral + 80% of creator fee ◄── settle/recycleSeed
Ledger (keeper/yield/ledger.ts): tranches {S,S0,J,J0,R,Sdebt, shares}, pending deposits, withdrawal queue, epoch log
Every epoch close: waterfall(settled pools) -> new NAVs -> activate deposits -> pay eligible withdrawals -> publish epoch record
```

- **Where the numbers come from:**
  - `inc_p`: the keeper already indexes policy events per market (`store.ts` `events`). Sum the buyers' net USDC per market.
  - `pnl_p`: USDC actually recovered from the pool in `recycleSeed` minus `seedUsdc`, which is already stored per market.
  - Creator fee: the keeper is the market creator, so it's read from chain.
  - Rent: the SOL spent at `createMarket`, which the gas log already tracks.
- **Proof.** Each epoch record (inputs per pool with tx signatures, outputs, NAVs) is hashed. The hash is posted as a memo transaction, the same pattern as the existing touch-proof memos. Anyone can replay the ledger from the epoch log and get the same hash.
- **Devnet (Dec 8):** the book is the keeper's own mUSDC. The ledger can run as a **house book**: the keeper's capital is labelled ⅔ Safe and ⅓ Boost, and the real waterfall runs on real devnet settlements. This is read-only, with no user money, so it adds no drain path. Optional flagged step (Y4): users deposit devnet mUSDC to the book wallet, and the keeper credits shares after verifying the transfer signature.
- **Mainnet, with outside money: not until an on-chain vault exists.** A hot keeper wallet plus an off-chain ledger is custodial "trust me" accounting, and the program is unaudited and upgradeable (REAL_MONEY_TEST_PLAN §1.6). Mainnet needs:
  1. An **Anchor vault program** with two share mints (`aSAFE`, `aBOOST`), a deposit/withdraw queue, and epoch accounting posted by the keeper. The keeper may move USDC only into allowlisted pm-AMM markets, with per-epoch caps. Withdrawals pay from the vault, not the keeper.
  2. Its own audit.
  3. A multisig or KMS resolver key.

  Until then, mainnet runs only on **team capital** (Stage 1–2 of REAL_MONEY_TEST_PLAN), with the same ledger published as proof.
- **The existing direct per-pool LP button on `/earn`** ("Deposit size $50/$100/$250" into pm-AMM pools) bypasses tranches and has the run problem. For the submission, move it under a collapsed "Advanced: back one pool directly (no tranche, pro-rata)".
- Fix its copy too. Today it says swap fees don't go to LPs, but `LP_FEE_SHARE` only reaches LPs **through the book/vault**. Direct pool LPs get no creator-fee share, and the copy must say so.

### 2.7 Buildable for Dec 8 vs later

| Item | Dec 8 (devnet) | Later |
|---|---|---|
| `waterfall.ts` (pure) + property tests + golden parity | ✅ Y1 | — |
| House-book ledger over keeper devnet capital, `/api/yield/state`, epoch memo | ✅ Y2 | — |
| Earn Yield panel + calculator (static backtest JSON + live house book) | ✅ Y3 | Live realized yield once real flow exists |
| User tranche deposits with devnet mUSDC (queue, cooldown, capacity rule) | ⚠️ Y4, flag off by default; ships on only if Y1/Y2 tests and REAL_MONEY_TEST_PLAN P0s are green at submission | — |
| `capacity` replaces keeper balance in `seedCapAllows` | ✅ with Y2 (house book) | — |
| On-chain vault program + audit; outside mainnet LP | ❌ | After funding |
| Token backstop + lock boost | ❌ (panel label only) | After the token launch, which comes after Dec 15 |
| Rent off the LPs (fewer pools / reuse / token SOL) | ❌ | §2.8 |

### 2.8 Rent: the biggest yield lever after the critical fixes

At launch pace, rent is about $1,700–1,950 a year (770–880 pools × $2.20) whatever the book size. Options, in order:
1. **Token SOL pays rent** (§3). Souvenir pays the creator share in SOL, which is exactly what rent is paid in.
2. **Fewer, longer-lived pools.** Reuse one pool per (asset, side, strike bucket, expiry slot) across buyers. The engine already joins existing pools. Widen the bucket and stagger fixed expiries.
3. **Atomic JIT pools**, but only if they don't raise the pool count (REGIME_BACKTEST §5).
4. **A pool-opening fee on the first buyer.** This is the last resort, because $2.20 on a $25 cover is a big price hike.

---

## 3. Token first-loss backstop (after the Dec 15 token launch on souvenir.finance)

Facts from souvenir.finance/docs, read Dec 5:
- A coin's trading fee is fixed at launch: 1–10% on Souvenir's curve, or a 1% creator fee on pump.fun since Nov 13, 2026.
- The prize share (0–100%) goes to the coin's prize pot. **The creator gets the rest after Meteora and Souvenir take their cut.**
- Creator payouts are automatic, and the parts are **sold to SOL**.

So the treasury's inflow is **SOL**, not $AIRBAG. Confirm the exact cut on Souvenir's Creator earnings page before modelling it.

### 3.1 Flow

```
$AIRBAG trades ─► creator share (SOL) ─► Treasury (Squads multisig, 2-of-3)
   1) Rent & gas runway: top keeper SOL up to 30 days of rent+fees            (pays §2.8 first)
   2) Backstop: 70% of the remainder, swapped to USDC on receipt (Jupiter, ≤0.5% slippage, split into ≤$500 clips)
   3) Project: 30% of the remainder
Backstop (USDC) = reserve R in the waterfall: absorbs losses BEFORE Boost
Backstop above its target (15% of book) ─► deposited into Boost as protocol-owned liquidity (POL)
```

The 70/30 split and the 15% target are proposals for the owner to set.

### 3.2 Treasury policy (publish this verbatim)

- **Only USDC counts as backing.** SOL waiting to be swapped is shown as "pending". **Unsold $AIRBAG is never counted as backing** and is shown at $0 in the backing figure. Dev-buy or team tokens are never pledged, never in the backstop, and never sold to refill it.
- **Sell schedule:** none for $AIRBAG, because the treasury receives SOL. If the treasury ever holds $AIRBAG (a gift, a buyback), it sells ≤ 2% of trailing 24 h volume per day, announced in advance, and the proceeds go to the backstop.
- **Backstop draws are automatic.** They're the `R` step of the waterfall and need no vote.
- **Target size:** 15% of the book. Above that, the surplus goes into Boost as POL, which earns Boost yield and is first in line inside Boost.
  - POL withdrawals follow the same queue.
  - POL earns **no** token boost.
  - POL can't be withdrawn while the book is in CRISIS.
- **Monthly report:** inflow, swaps (tx signatures), draws, the POL balance, and a backing number in USDC only.

### 3.3 Token lockup boost (shown separately from real USDC yield)

- **Source:** a fixed weekly budget announced in advance. Proposal: 20% of the treasury's SOL inflow buys $AIRBAG on the market weekly, and that $AIRBAG is distributed. **No minting or emissions.** Souvenir coins have a fixed supply.
- **Weight:** `active capital-seconds × lock multiplier`. Multipliers: no lock 1.0, 30 days 1.25, 90 days 1.5, 180 days 2.0. Measured only on **active** (deployed) shares, per epoch.
- **Vesting:** rewards accrue but are claimable only **after the lock ends, and only if the shares stayed through it**. An early exit (only allowed via the kill switch or a hardship path) forfeits unvested rewards, and the forfeit goes to the backstop.
- **UI:** always a separate line: "Token boost (est.): ~N $AIRBAG/week ≈ $X at today's price. Paid in $AIRBAG, which can go to zero." **Never** added into the USDC yield and **never** shown as an APY.

### 3.4 Anti-gaming

| Attack | Why it fails |
|---|---|
| Deposit right before premium income, withdraw right before losses | Pending deposits don't participate (§2.5.1). Withdrawals stay liable for open pools (§2.5.2). Lock periods (30d+) are far longer than the longest pool (24h). |
| Wash-buying your own cover to farm rewards | The token boost depends on capital × time **only**, never on cover volume or premiums. The real-yield loop costs 1% DAO + 0.2% project + the price edge per round trip, so it loses money. |
| Emissions loops (stake rewards to earn more rewards) | LP is USDC only. $AIRBAG isn't accepted as LP collateral or deposits. LP shares aren't transferable and can't be borrowed against, so there's no recursive leverage. |
| Sybil or splitting wallets | The weight is pro-rata by capital, so splitting gains nothing. |
| Team or insiders farming | Team wallets and POL get no token boost (enforced allowlist). |
| Treasury looks fuller than it is | Only USDC counts. Token and pending SOL are shown separately. |
| Crash-timing the boost (lock after a crash, when Boost is cheap) | Allowed and fine: they take the full first-loss risk going forward. Boost share price already reflects past losses. |

---

## 4. Earn Yield panel + calculator

### 4.1 Layout (`/earn`, replacing the top of the current page)

```
[Public Beta · Devnet]  Mainnet coming soon

Earn Yield
Back the payouts. Earn the premiums traders pay.            (subtitle)

┌──────── SAFE ────────┐  ┌──────── BOOST ───────┐
│ Paid first. Loses last.│  │ Paid more. Loses first.│
│ Backtest est. ~39%/yr  │  │ Backtest est. ~54–83%/yr│
│ Range 7–40%/yr         │  │ Range −100% to +85%/yr │
│ Worst test window +1.3%│  │ Worst honest window −51%│
│ Max loss: your deposit │  │ Max loss: your deposit │
│ (only after Boost=0)   │  │ (first to lose)        │
│ [Deposit] (devnet)     │  │ [Deposit] (devnet)     │
└────────────────────────┘  └────────────────────────┘
Token boost (for locked LPs) ...... Coming with token launch   (greyed row, both cards)

Calculator  |  How the split works  |  Backtest by market (9 chips)  |  Live house book (devnet)
```

### 4.2 Calculator

- **Inputs:**
  - Amount: USDC slider, 10 – 10,000.
  - Tranche: Safe or Boost.
  - Scenario: **Typical** (honest buyers, launch pace) or **Stress** (fast bots).
  - Lock: disabled, tooltip "Coming with token launch".
- **Data:** `public/yield/backtest.json`, a copy of `regime-backtest/results/yield-backtest.json`. Use `annual.afterRent_20k` on mainnet copy, and `annual.gross_1k` on devnet, labeled "before pool rent".
- **Outputs:**

  | Output | Typical | Stress |
  |---|---|---|
  | Estimated USDC in 12 months (range) | `amount × [worstSeedApr, meanApr]` from `full2025_launch_honest` and `jan2023_oct2026_launch_honest`. Show the lower of the two lows and the higher of the two highs. | Same, from `*_launch_bots` |
  | Max loss | **Safe:** "Up to your whole deposit, but only after Boost is wiped. Safe ended every simulated run above principal; it dipped up to 3.1% within a run." **Boost:** "Up to your whole deposit. Boost was wiped in 15 of 16 year-long fast-bot tests." | Same |
  | Backtest worst case | Safe: +1.3% window (worst of 194). Boost: −50.8% (Aug 5 2024, honest) or −100% under bots. | Same |
  | Token boost | "Coming with token launch" (no number before launch) | Same |
  | Scenario line (beside the select) | "Typical: honest buyers at launch pace, about 5 covers a day." | **Safe:** "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Safe ended every simulated run above principal." **Boost:** "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Boost was wiped in 15 of 16 year-long fast-bot tests." Each ends on its tranche's max-loss words, unchanged. *(Dec 7)* |
  | Shares line | "You'd get N shares at $P", at the house book's share price | Same. When Boost's share price is under $1, one more line under it: "Boost's share price is under $1: this is test capital, and the book counts sandbox pools, where a simulated wick pays out on purpose." *(Dec 7)* |

  Example: Safe, $1,000, Typical (devnet, before rent) shows "$378 – $396 in a year (backtest estimate)". Stress shows "$34 – $375". Show the actual computed numbers, not these hard-coded ones.
- **Live house book (devnet):** Safe NAV and share price, Boost NAV and share price, reserve, capacity used, and the last 7 epochs (INC / OWE / coupon / Boost net), each linking to its epoch memo tx.
  - When Boost's share price is under $1, the same line as the shares line's sits under the figures, full width. Why it is true *(checked Dec 7)*: the ledger books every pool the keeper settles, with no sandbox filter (`keeper/yield/epoch.ts`, `ledger.ts`), and a simulated wick pays every YES holder of a sandbox pool from the keeper's seed (`keeper/wick-guard.ts`). The first close (Dec 6) booked 116 pools, OWE $18,506.23 against INC $977.94, and Boost took it first. The public stats list no pool-by-pool split of those 116. Of that day's settlements they still list, 14 of 20 were sandbox, including 8 of the 11 YES outcomes. All-time, 319 of 374 pools were sandbox.

### 4.3 Copy (use verbatim; no "guaranteed", "risk-free", "stable" or "APY" badge)

- Safe card: **"Paid first, loses last. Safe gets 40% of its share of income before anyone else, and only loses money if Boost is wiped out."**
- Boost card: **"Paid more, loses first. Boost earns the rest of the income and pays every claim first. It can lose everything."**
- Under both cards: **"Backtest estimate on real SOL prices (2023–2026) and assumed demand, after our risk fixes. Not a promise. Past backtests don't predict future returns. You can lose your deposit."**
- Withdrawals: **"Withdrawals pay at the next 6 PM CST close after the pools you're backing expire, usually within 1–2 days. You can't step out of pools that are already open."**
- Token row: **"Token boost: coming with token launch. Paid in $AIRBAG, shown separately, never added to your USDC yield."**
- Devnet banner: **"Public Beta · Devnet: test mUSDC only. Mainnet coming soon."**
- Backtests by market, With bots *(Dec 7)*: **"With bots: a worst case, not a forecast. A bot that knows the price a minute ahead buys before a touch, and a sniper buys right after it."**

---

## 5. Tests

### 5.1 Unit (`waterfall.test.ts`)

- **T-U1:** No claims. `INC = 100`, `S = 600`, `J = 300`. Coupon = 0.4 × 100 × 600/900 = 26.667, so Safe +26.667 and Boost +73.333.
- **T-U2:** Claims < Boost. `INC = 100`, `OWE = 250`, so Boost −176.667 and Safe +26.667.
- **T-U3:** Claims > Boost + reserve. Safe is hit by exactly the remainder, and `Sdebt` records it.
- **T-U4:** Repayment. The next epoch's Boost surplus goes to Safe until `Sdebt = 0`.
- **T-U5:** `RENT_PAYER=lp`. Rent net of the project share hits Boost. `RENT_PAYER=project` leaves LP NAVs unchanged.
- **T-U6:** Capacity: `J = 0` ⇒ capacity 0 ⇒ `seedCapAllows` refuses.
- **T-U7:** Safe deposit gate: refused when `J_active < 0.5 × S_active`.

### 5.2 Property (fast-check, ≥ 10,000 cases each; generator: random epochs, each with 0–20 pools, `inc_p ≥ 0`, `0 ≤ owe_p ≤ seed_p + inc_p`, random deposits and withdrawals)

- **P-W1, conservation:** `ΔS + ΔJ + ΔR = INC − OWE − rentBook + reserveIn`, exactly (to 1e-9).
- **P-W2, seniority:** if `S` decreases in an epoch, then `J == 0` and `R == 0` after it. **Safe never loses before Boost is wiped.**
- **P-W3, bounded payouts:** the sum of all claims paid ≤ total capital deployed + total income; `S, J, R ≥ 0` always (since each pool's claims ≤ its vault).
- **P-W4, monotonic:** raising any `owe_p` never raises `S` or `J`. Raising any `inc_p` never lowers them.
- **P-W5, coupon:** `0 ≤ coupon ≤ KAPPA × INC`.
- **P-W6, capacity:** new seed is never > `min(S_active + J_active, J_active / 0.25) − deployed`.
- **P-W7, no dilution:** deposits and withdrawals at the epoch price leave other holders' share price unchanged.
- **P-W8, no free option:** pending deposits get 0 income and 0 loss from pools opened before activation. A withdrawal requested while pool `p` is open is paid only after `p` settles, at the post-settlement price. Deposit then immediate withdraw returns ≤ the deposit.
- **P-W9, replay:** rebuilding the ledger from the epoch log gives an identical state hash.

### 5.3 Golden parity

- **T-GOLD:** for each case in `docs/yield/waterfall-golden.json`, `waterfall.ts` returns the same `safe`, `boost`, `book`, `sDD` and `jDD` as the reference to 1e-6. The cases are 4 runs (FTX, Aug 5, Jun 25, Oct 23) × 2 views.

### 5.4 Integration (devnet)

- **T-I1:** create a pool, sell cover, settle untouched. The epoch record has `inc_p` = indexed premium + 0.8 × fee, `owe_p = 0`, and the Safe coupon is credited.
- **T-I2:** settle a touched pool. `owe_p` = YES claims, and Boost is debited.
- **T-I3:** the sum of tranche NAVs + reserve = book wallet USDC + open pools' seed at cost, within $0.01 at every epoch close.
- **T-I4:** the epoch memo hash equals a local recompute.
- **T-I5** (Y4 only): deposit, wait for pending → active, request a withdrawal while a pool is open; it's paid only after that pool settles.

### 5.5 Backtest gate

Re-run `tranche.cjs` + `tranche_waterfall.cjs` after any pricing or rule change. Merge only if:
- Safe has 0 runs ending below principal, and
- honest-flow Boost has 0 wipes.

---

## 6. What ships for Dec 8 vs after

**Dec 8 (in the submission):**
- Y1 waterfall module and tests.
- Y2 house-book ledger, `/api/yield/state`, epoch memos, and capacity in `seedCapAllows`.
- Y3 Earn panel + calculator + copy.
- The direct-pool LP button moved under "Advanced", with its copy fixed.
- If stable at submission: Y4 devnet tranche deposits. Otherwise the flag stays off.

**After:**
- The on-chain vault program and its audit.
- Mainnet team-capital stage, then outside LPs at ≥ $20k book.
- Rent reduction (§2.8).
- After the token launch (after Dec 15): treasury, backstop, POL and the lock boost.
- Live realized-yield display once there are 4+ weeks of real flow.

**README line (judge-facing):**
> "Two-tranche underwriting: Safe is paid first and loses last; Boost earns more and takes the first loss. In our backtest on real SOL prices through FTX and the 2024 flash crash, Safe ended every simulated run above principal; it dipped up to 3.1% within a run. Backtest on assumed demand and an older crisis rule, not a promise."

---

## 7. Paste-ready Claude session blocks (run in parallel; merge only with tests green)

**Y1: waterfall module**
```
Read docs/YIELD_SPEC.md §2.2–2.5 and §5. Create src/lib/yield/waterfall.ts: a pure function
epochClose(state, settledPools, createdPoolsRent, params) -> {state, record}, implementing §2.2 exactly
(KAPPA=0.40, BOOST_FLOOR=0.25, LP_FEE_SHARE=0.8 from config, RENT_PAYER param), plus capacity(state) and
safeDepositAllowed(state). Port docs/yield/tranche_waterfall.cjs's waterfall() and make it pass T-GOLD against
docs/yield/waterfall-golden.json (1e-6). Add Vitest unit tests T-U1..T-U7 and fast-check properties
P-W1..P-W9 (>=10k runs each). No I/O in this module. Do not touch keeper code in this session.
```

**Y2: house-book ledger on the devnet keeper**
```
Read docs/YIELD_SPEC.md §2.6–2.7. Add keeper/yield/ledger.ts persisted next to store.ts (atomic JSON write,
same pattern). On every resolution+recycleSeed, record per pool: seedUsdc, recoveredUsdc, indexed net premium,
creator fee earned, rent at creation (from gas log), tx signatures. At 00:00 UTC run epochClose() from
src/lib/yield/waterfall.ts on the house book (keeper mUSDC labelled 2/3 Safe, 1/3 Boost; RENT_PAYER=project),
post the epoch record hash as a memo tx (reuse resolver memo helper), and expose GET /api/yield/state
(read-only, cached, no auth, no writes). Change seedCapAllows to use capacity() from the ledger.
Tests: T-I1..T-I4 on devnet. Do not add any deposit/withdraw endpoint in this session.
```

**Y3: Earn Yield panel + calculator**
```
Read docs/YIELD_SPEC.md §4 and §1.5. Copy docs/yield/yield-backtest.json to public/yield/backtest.json.
Rebuild the top of /earn: Safe and Boost cards, greyed "Token boost: coming with token launch" row, calculator
(§4.2 formulas, Typical/Stress, devnet uses annual.gross_1k labelled "before pool rent"), "How the split works"
(§2.3 sentence + a 3-step diagram), backtest chips for the 9 regimes (window returns, never annualised), and the
live house book from /api/yield/state. Use the §4.3 copy verbatim. No APY badge, no "guaranteed/risk-free/stable".
Move the existing direct pool deposit under a collapsed "Advanced: back one pool directly (no tranche, pro-rata)"
and fix its fee copy (§2.6). Screenshot desktop + mobile into artifacts/screenshots/earn-*.png.
```

**Y4: devnet tranche deposits (flag `EARN_TRANCHE_DEPOSITS`, default false)**
```
Only start after Y1 and Y2 are merged green and REAL_MONEY_TEST_PLAN P0 blocks are merged. Read
docs/YIELD_SPEC.md §2.4–2.5. Add POST /api/yield/deposit {tranche, txSig}: verify on-chain that txSig moved
mUSDC from the caller to the book wallet (amount, mint, destination, not reused), add as pending. Add
POST /api/yield/withdraw {tranche, shares, signedMessage}: verify wallet signature, queue with the set of
pools open now; pay at the first epoch close after they all settle, max 50% of tranche NAV per epoch,
from the book wallet. Rate-limit per wallet, one open request per wallet per tranche, min deposit 10.
Tests: T-I5 + P-W7/P-W8 at the API level + a red-team script that tries replayed txSigs, forged
signatures and deposit-just-before-settlement. Leave the flag off unless every test passes.
```

**Y5: backtest gate in CI**
```
Copy docs/yield/tranche_waterfall.cjs and docs/yield/waterfall-golden.json into tests/fixtures/yield/.
Add a CI job that runs T-GOLD and P-W1..P-W9. Document in README how to re-run the full backtest from the
regime-backtest folder (tranche.cjs, LONG=1 SEEDS=4 tranche.cjs, tranche_waterfall.cjs, tranche_export.cjs).
```

---

## 8. Reproduce and files

```
cd regime-backtest
node tranche.cjs                      # 9 regimes x 3 flows x 6 seeds -> results/tranche-events.json (~20 s)
LONG=1 SEEDS=4 node tranche.cjs       # 2025 + Jan 2023-Oct 2026 x 4 flows -> results/tranche-events-long.json
node tranche_waterfall.cjs            # waterfall + sweep -> results/tranche.md, results/tranche-summary.json
node tranche_export.cjs               # panel data -> results/yield-backtest.json
node tranche_golden.cjs               # TS-port fixture -> results/waterfall-golden.json
```

Files in the docs zip:
- `docs/YIELD_SPEC.md` (this file)
- `docs/yield/tranche.md` (full tables)
- `docs/yield/yield-backtest.json` (panel data)
- `docs/yield/waterfall-golden.json` (parity fixture)
- `docs/yield/tranche_waterfall.cjs` (reference waterfall)
- `docs/yield/tranche.cjs` (engine harness; it needs `adversarial.cjs` and the data folder, which stay on the research box)
