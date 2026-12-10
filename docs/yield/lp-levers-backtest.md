# LP levers backtest (Dec 10, 2026)

Every lever in `src/config/lp-levers.ts` is built and **off**. This note reruns a backtest with each lever switched on by itself, then with all of them on, under honest and bot flow at launch pace (about 5 covers a day) on a $20k book, through the Safe/Boost waterfall. Re-run it with `node docs/yield/lp_levers_sim.cjs 8`. The raw rows are in `docs/yield/lp-levers-backtest.json`.

## Read this first: what the numbers are and are not

- **This is not the spec's engine.** The YIELD_SPEC numbers (+44.3% honest and −27.3% with bots, full 2025, $20k) come from `adversarial.cjs`. That file lives on the research box and is not on this machine. `lp_levers_sim.cjs` rebuilds the engine from `docs/pause-study/sim_pause.cjs`: the same pool math, the same Tier B book ($1,000, scaled to $20k: $250 seeds and $25 maximum cover), the same product menu, and the waterfall copied from `tranche_waterfall.cjs`. It runs the live keeper's rules as of 87035bf: 1.3× markup, the 0.85× model floor (buy page only), a 1% halt pull, a hard-crisis pull (1.5% in 5 min, 4% in 60 min or 2× base vol), and 40% side, 60% global and 25% 24-hour seed caps. Compare each lever only with this file's own "all off" row, never with the spec's figures.
- **The window is the last 12 months on disk (Dec 1 2025 to Dec 1 2026), not full 2025.** The Binance files for most of 2025 are not on this machine, and downloading needs Nathan's permission. Three crash windows are added: FTX (Nov 2022), Aug 5 2024 and Feb 2025. The crash windows also run at the medium pace (6 an hour), where the caps have more to do.
- **The engine models SOL only.** Pool rent is the spec's $2.20 a pool, so the result stays comparable with the spec. The measured figure is below; at $60 SOL it comes to $1.67 to $2.12.
- **The bot is modelled, not measured.** Each minute it sees the next 1-minute candle and does two things. (a) It buys any pool that candle will touch, up to a price of 0.9. (b) It is a stale-quote buyer: it buys any pool priced under the touch chance one minute ahead, at the last day's realized volatility, less the 2% fee and a 1-point margin. It trades the pool on chain, so only a keeper pull stops it. The spec's bot ("preBot 1m + sniper") is not available to copy, so (b) stands in for the sniper.
- 8 demand seeds per row. Each cell is the mean, with the worst seed in brackets.

## What moved

**The bot's money comes from stale quotes at mid-distance, not from touches inside the halt zone.** Over the 12 months the bot made about 99 stale-quote buys a year and about 0.1 touch snipes. Today's 1% halt pull and crisis pull already stop almost every touch snipe. This answers the research report's first open question for this engine: its bot wins by summing small mispricings, as the report expected.

| 12 months, $20k book | single pool, honest | single pool, bots | Boost, honest | Boost, bots (worst seed) | honest covers sold |
|---|---|---|---|---|---|
| all off (today) | +49.8% | +32.9% | +89.1% | −11.3% (−100%) | 892 |
| 1 lead floor | +50.2% | +51.0% | +91.3% | +85.0% (+30.8%) | 863 (−3%) |
| 2 CEX lead (race won half the time) | +49.6% | +51.9% | +88.6% | +82.2% (−19.5%) | 892 |
| 3 fewer pools (visitor joins only) | +50.4% | +33.6% | +91.0% | −12.5% (−100%) | 895 |
| 4 exit fee | not modelled | not modelled | | | |
| 5 correlated caps | no change | no change | | | |
| all on | +50.9% | +52.9% | +93.5% | +91.1% (+63.6%) | 867 (−3%) |
| today + standing pools' rent (6 slots, 8 a day) | +17.6% | −2.2% | −9.1% | −68.9% (−100%) | 892 |
| lever 3 + standing pools' rent (2 slots) | +39.7% | +22.3% | +58.9% | −36.3% (−100%) | 895 |
| all on + standing pools' rent (2 slots) | +40.2% | +42.1% | +61.4% | +57.8% (+26.0%) | 867 |

1. **Lead floor (lever 1): the strongest single bot defence.** With bots, the single pool goes from +32.9% to +51.0%, and Boost from −11.3% (one seed wiped) to +85.0% (worst +30.8%). The bot's spend falls from about $11,000 to $1,900 a year. The floor works by pulling pools whose price has fallen under the floor as spot moves toward the trigger (about 157 pulls a year). That happens before the stale quote is worth buying. The cost to honest buyers is about 3% fewer covers sold (863 against 892), from about 30 refusals a year and pools closed early. With honest flow alone, the result barely moves (+50.2% against +49.8%). In the crash windows with bots, Boost's loss shrinks from −20.9% to +2.1% (Aug 2024) and from −41.8% to −5.1% (Feb 2025).
2. **CEX lead (lever 2): close to the lead floor, but only as good as the race.** With bots, the single pool reaches +51.9% and Boost +82.2%, but the worst seed still loses 19.5%. The engine lets the keeper's pull land first half the time (`RACE_WIN` 0.5) whenever a bot wants the same pool, as the research report assumed. That share is a guess, and the result scales with it. The rule also pulls pools on any 0.3% Binance lead move toward their side (about 310 pulls a year). At launch pace that costs honest buyers nothing measurable, because few pools are open at once.
3. **Fewer pools (lever 3): almost nothing inside the engine, a lot through standing pools.** At about 5 covers a day, two visitors rarely ask for the same pool, so the wider join rule saves about nothing (922 pools against 920). The large effect is rent on standing pools, which the spec's engine never counted (next section). Charging today's standing set (6 slots, 8 pools a day measured) to the book takes the single pool from +49.8% to +17.6%, and Boost from +89.1% to −9.1%, on honest flow. Two slots bring it back to +39.7% and +58.9%. The engine does not model the standing pools' own sales or bot exposure, only their rent.
4. **Exit fee (lever 4): cannot be modelled here.** Neither the engine's buyers nor its bot ever sell back: the bot's profit comes from holding to a touch. The lever closes a "buy before the move, sell back after" path that the live app allows (`sellBackGate`). Measuring it needs a bot that sells back, which neither this engine nor the spec's has. One known limit: the fee and the hold apply only in the app. A holder who trades the pm-AMM pool directly pays neither.
5. **Correlated caps (lever 5): never binding in this engine.** The 40% side cap on seeds already allows only one $250 seed per side on the $1,000 base book, so cover owed on a side stays under half of Boost (about $167) even at 6 covers an hour. The cross-asset cap needs a SOL+BTC+ETH engine, which this is not. Expect the caps to bite only when many pools on one side are open at once: a larger book with smaller seeds per pool, more assets, or busier demand.
6. **All on.** With bots, the single pool reaches +52.9% and Boost +91.1% (worst seed +63.6%). On honest flow the result is +50.9% and +93.5%. Honest sales fall about 3%, almost all of it from the lead floor. With today's standing pools cut to two slots and their rent charged, the result is +40.2% (honest) and +42.1% (bots) for the single pool, and +61.4% and +57.8% for Boost.

Two oddities in the tables are not bugs. Safe earns more with bots than without (+36.2% against +30.2%), because bots pay premium and Safe's coupon is a share of gross income while Boost pays the claims. In Feb 2025 one seed loses about 83% of Boost under every lever: that seed's honest covers touched in the selloff, and no lever cancels sales that were already made.

## Pool count and rent, reconciled (read-only, `scripts/rent-measure.ts`, Dec 10 2026)

**Rent rate today.** Both clusters read 2,575 lamports per byte, from the rent-exempt minimum at 0 and 443 bytes. The SIMD-0437 feature gate (`rntCigrTppP5JdZz7K8TyN9sMzLdAcXp8SejYpVpX6D`) is activated on both: at slot 479,520,000 on mainnet and slot 527,904,000 on devnet. **The "5,080 on mainnet" figure is out of date: mainnet is at 2,575 today.** Both rates are priced below, as asked.

**One pool's account set**, read from the create transactions of the live keeper's four newest pools (all four identical): 7 accounts and 3,027 bytes counting the 128-byte overhead each. They are the market (443 bytes), two 145-byte pm-AMM accounts, a 165-byte SPL account for the pool's mUSDC, two 82-byte mints and two 607-byte Metaplex metadata accounts. Together they hold 0.027795 SOL. 0.007795 SOL of that is rent at 2,575. The other 0.020 SOL sits in the two metadata accounts, 0.01 SOL above rent in each. This looks like the Metaplex metadata program's creation fee. It is not rent, and SIMD-0437 does not shrink it. Nothing in the set can be closed (pm-AMM has no close instruction).

| lamports per byte | rent | with the Metaplex 0.02 SOL | at $60 SOL |
|---|---|---|---|
| 6,960 (before SIMD-0437) | 0.021068 SOL | 0.041068 SOL | $2.46 |
| 5,080 (mainnet, Sept 2026) | 0.015377 SOL | 0.035377 SOL | $2.12 |
| 2,575 (both clusters today) | 0.007795 SOL | 0.027795 SOL | $1.67 |
| 696 (SIMD-0437 step 5) | 0.002107 SOL | 0.022107 SOL | $1.33 |

From step 3 on, most of a pool's cost is the Metaplex fee, not rent. A program that names its pools without Metaplex metadata would save more than the remaining rent cuts.

**Pools the live keeper (DQH1…) opened on devnet**, 410 in all since Dec 3 (sandbox / 24-hour live / shorter live, by UTC day):

| day | sandbox | 24-hour live | shorter live |
|---|---|---|---|
| Dec 3 | 39 | 0 | 2 |
| Dec 4 | 72 | 0 | 12 |
| Dec 5 | 88 | 6 | 20 |
| Dec 6 | 116 | 8 | 1 |
| Dec 7 | 5 | 8 | 0 |
| Dec 8 | 7 | 8 | 0 |
| Dec 9 | 6 | 8 | 0 |
| Dec 10 (to 09:11 UTC) | 0 | 4 | 0 |

Test traffic ended on Dec 6. Since Dec 7 the keeper opens **8 standing 24-hour pools a day** (six slots plus replacements for pulled pools), or **2,920 a year**, plus about 6 sandbox pools a day on devnet. **The spec's 770 to 880 pools a year counts only visitor pools** (this engine opens about 920 at launch pace). It never counted the standing set, which is three times as large.

**Before and after lever 3** (sandbox pools left out: they are devnet only):

| | pools a year | at 5,080: SOL / $ | at 2,575: SOL / $ |
|---|---|---|---|
| Standing, today (6 slots, 8 a day) | 2,920 | 103.3 / $6,198 | 81.2 / $4,870 |
| Standing, lever 3 (2 slots, about 2.7 a day) | 973 | 34.4 / $2,065 | 27.0 / $1,623 |
| Visitor pools (engine, launch pace) | 920 | 32.5 / $1,953 | 25.6 / $1,534 |
| **All, today** | **3,840** | **135.8 / $8,151** | **106.7 / $6,404** |
| **All, lever 3** | **1,893** | **67.0 / $4,018** | **52.6 / $3,157** |

Each pool is priced with the Metaplex fee included, at $60 SOL. The two-slot figure assumes pulled standing pools are replaced at today's rate. On a $20k book, lever 3 saves about 20 points a year at 5,080 and about 16 at 2,575.

## Not done, and follow-ups

- **Exit fee and cross-asset caps** need a bot that sells back and a three-asset engine. Neither exists yet.
- **The race share for the CEX lead** (0.5) is an assumption. Measure the keeper's pull latency against Binance on devnet before trusting lever 2's number.
- **Full 2025 and the spec's own engine.** Rerun this on the research box with `adversarial.cjs`, or once full-2025 klines are downloaded (with permission).
- **Hyperliquid position-aware cover prototype:** skipped by request; it is the next follow-up.

## Every row

The mean of 8 seeds, worst seed in brackets. Bot dollars are scaled to the $20k book.

### Last 12 months (Dec 1 2025 - Dec 1 2026), honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | +49.8% | +30.2% | +89.1% (+72.2%) | 9.7% | 920 | 892 / 1754 | — |
| 1 lead floor | +50.2% | +29.7% | +91.3% (+64.7%) | 10.5% | 890 | 863 / 1754 | — |
| 2 CEX lead | +49.6% | +30.2% | +88.6% (+72.2%) | 9.7% | 921 | 892 / 1754 | — |
| 3 fewer pools | +50.4% | +30.2% | +91.0% (+73.1%) | 9.7% | 922 | 895 / 1754 | — |
| 4 exit fee | +49.8% | +30.2% | +89.1% (+72.2%) | 9.7% | 920 | 892 / 1754 | — |
| 5 correlated caps | +49.8% | +30.2% | +89.1% (+72.2%) | 9.7% | 920 | 892 / 1754 | — |
| all on | +50.9% | +29.6% | +93.5% (+64.7%) | 10.5% | 892 | 867 / 1754 | — |
| all off (today) + standing rent, 6 slots | +17.6% | +30.9% | -9.1% (-27.8%) | 31.0% | 3840 | 892 / 1754 | — |
| 3 fewer pools + standing rent, 2 slots | +39.7% | +30.2% | +58.9% (+40.9%) | 11.3% | 1895 | 895 / 1754 | — |
| all on + standing rent, 2 slots | +40.2% | +29.6% | +61.4% (+32.4%) | 13.8% | 1865 | 867 / 1754 | — |

### Last 12 months (Dec 1 2025 - Dec 1 2026), bots

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | +32.9% | +36.2% | -11.3% (-100.0%) | 100.0% | 931 | 907 / 1754 | $11,001 / $13,521 |
| 1 lead floor | +51.0% | +33.5% | +85.0% (+30.8%) | 55.7% | 890 | 864 / 1754 | $1,934 / $1,770 |
| 2 CEX lead | +51.9% | +35.4% | +82.2% (-19.5%) | 61.9% | 922 | 892 / 1753 | $2,821 / $2,271 |
| 3 fewer pools | +33.6% | +39.5% | -12.5% (-100.0%) | 100.0% | 931 | 909 / 1754 | $10,667 / $13,062 |
| 4 exit fee | +32.9% | +36.2% | -11.3% (-100.0%) | 100.0% | 931 | 907 / 1754 | $11,001 / $13,521 |
| 5 correlated caps | +32.9% | +36.2% | -11.3% (-100.0%) | 100.0% | 931 | 907 / 1754 | $11,001 / $13,521 |
| all on | +52.9% | +33.7% | +91.1% (+63.6%) | 46.9% | 892 | 867 / 1754 | $2,088 / $1,685 |
| all off (today) + standing rent, 6 slots | -2.2% | -0.2% | -68.9% (-100.0%) | 100.0% | 3851 | 907 / 1754 | $11,001 / $13,521 |
| 3 fewer pools + standing rent, 2 slots | +22.3% | +27.9% | -36.3% (-100.0%) | 100.0% | 1904 | 909 / 1754 | $10,667 / $13,062 |
| all on + standing rent, 2 slots | +42.1% | +33.8% | +57.8% (+26.0%) | 49.5% | 1865 | 867 / 1754 | $2,088 / $1,685 |

### FTX crash (Nov 6-15 2022), honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -1.3% | +0.2% | -4.2% (-10.9%) | 11.1% | 8 | 7 / 44 | — |
| 1 lead floor | -1.1% | +0.2% | -3.8% (-11.4%) | 11.8% | 5 | 5 / 44 | — |
| 2 CEX lead | -1.1% | +0.2% | -3.8% (-10.9%) | 11.1% | 8 | 7 / 44 | — |
| 3 fewer pools | -1.3% | +0.2% | -4.2% (-10.9%) | 11.1% | 8 | 7 / 44 | — |
| 4 exit fee | -1.3% | +0.2% | -4.2% (-10.9%) | 11.1% | 8 | 7 / 44 | — |
| 5 correlated caps | -1.3% | +0.2% | -4.2% (-10.9%) | 11.1% | 8 | 7 / 44 | — |
| all on | -1.1% | +0.2% | -3.8% (-11.4%) | 11.8% | 5 | 5 / 44 | — |

### FTX crash (Nov 6-15 2022), bots

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -3.0% | +0.9% | -10.9% (-37.4%) | 37.8% | 8 | 7 / 44 | $343 / $706 |
| 1 lead floor | -1.5% | +0.3% | -5.2% (-22.8%) | 23.1% | 5 | 5 / 44 | $72 / $147 |
| 2 CEX lead | -0.3% | +0.9% | -2.7% (-12.1%) | 14.9% | 8 | 7 / 44 | $345 / $171 |
| 3 fewer pools | -3.0% | +0.9% | -10.9% (-37.4%) | 37.8% | 8 | 7 / 44 | $343 / $706 |
| 4 exit fee | -3.0% | +0.9% | -10.9% (-37.4%) | 37.8% | 8 | 7 / 44 | $343 / $706 |
| 5 correlated caps | -3.0% | +0.9% | -10.9% (-37.4%) | 37.8% | 8 | 7 / 44 | $343 / $706 |
| all on | -1.1% | +0.3% | -4.0% (-12.9%) | 13.3% | 5 | 5 / 44 | $65 / $58 |

### FTX crash (Nov 6-15 2022), medium 6/h, honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -1.5% | +2.5% | -9.4% (-28.7%) | 30.5% | 91 | 88 / 1301 | — |
| 1 lead floor | -1.1% | +1.8% | -6.9% (-20.2%) | 22.2% | 68 | 72 / 1302 | — |
| 2 CEX lead | -1.9% | +2.5% | -10.5% (-24.5%) | 26.5% | 92 | 89 / 1303 | — |
| 3 fewer pools | -2.4% | +2.8% | -12.9% (-41.2%) | 42.5% | 95 | 96 / 1303 | — |
| 4 exit fee | -1.5% | +2.5% | -9.4% (-28.7%) | 30.5% | 91 | 88 / 1301 | — |
| 5 correlated caps | -1.5% | +2.5% | -9.4% (-28.7%) | 30.5% | 91 | 88 / 1301 | — |
| all on | -1.3% | +1.8% | -7.3% (-17.0%) | 19.9% | 67 | 73 / 1303 | — |

### Aug 5 2024 flash crash (Aug 1-11), honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -0.5% | +0.7% | -2.7% (-10.2%) | 10.8% | 20 | 19 / 49 | — |
| 1 lead floor | -0.3% | +0.6% | -2.0% (-8.5%) | 9.4% | 16 | 16 / 49 | — |
| 2 CEX lead | -0.5% | +0.7% | -2.7% (-10.2%) | 10.8% | 20 | 19 / 49 | — |
| 3 fewer pools | -0.5% | +0.7% | -2.7% (-10.2%) | 10.8% | 20 | 19 / 49 | — |
| 4 exit fee | -0.5% | +0.7% | -2.7% (-10.2%) | 10.8% | 20 | 19 / 49 | — |
| 5 correlated caps | -0.5% | +0.7% | -2.7% (-10.2%) | 10.8% | 20 | 19 / 49 | — |
| all on | -0.3% | +0.6% | -2.0% (-8.5%) | 9.4% | 16 | 16 / 49 | — |

### Aug 5 2024 flash crash (Aug 1-11), bots

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -5.7% | +3.3% | -20.9% (-93.6%) | 93.7% | 20 | 19 / 49 | $1,390 / $2,486 |
| 1 lead floor | +1.6% | +1.4% | +2.1% (-9.6%) | 10.6% | 16 | 15 / 49 | $414 / $43 |
| 2 CEX lead | -2.2% | +1.6% | -9.8% (-51.4%) | 51.6% | 20 | 19 / 49 | $460 / $809 |
| 3 fewer pools | -5.7% | +3.3% | -20.9% (-93.6%) | 93.7% | 20 | 19 / 49 | $1,390 / $2,486 |
| 4 exit fee | -5.7% | +3.3% | -20.9% (-93.6%) | 93.7% | 20 | 19 / 49 | $1,390 / $2,486 |
| 5 correlated caps | -5.7% | +3.3% | -20.9% (-93.6%) | 93.7% | 20 | 19 / 49 | $1,390 / $2,486 |
| all on | +1.6% | +1.4% | +2.1% (-9.3%) | 10.6% | 16 | 15 / 49 | $406 / $33 |

### Aug 5 2024 flash crash (Aug 1-11), medium 6/h, honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | +5.0% | +5.4% | +4.1% (-2.6%) | 13.2% | 183 | 186 / 1438 | — |
| 1 lead floor | +4.5% | +4.3% | +5.1% (-7.0%) | 10.7% | 151 | 161 / 1437 | — |
| 2 CEX lead | +5.4% | +5.3% | +5.5% (-6.3%) | 16.4% | 184 | 186 / 1436 | — |
| 3 fewer pools | +5.6% | +5.9% | +5.1% (-9.5%) | 25.6% | 191 | 201 / 1438 | — |
| 4 exit fee | +5.0% | +5.4% | +4.1% (-2.6%) | 13.2% | 183 | 186 / 1438 | — |
| 5 correlated caps | +5.0% | +5.4% | +4.1% (-2.6%) | 13.2% | 183 | 186 / 1438 | — |
| all on | +5.1% | +4.3% | +6.8% (+1.6%) | 11.2% | 149 | 161 / 1437 | — |

### Feb 2025 selloff, honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | +2.1% | +2.2% | +1.8% (-4.6%) | 8.0% | 67 | 65 / 141 | — |
| 1 lead floor | +2.1% | +1.9% | +2.5% (-3.6%) | 6.0% | 59 | 58 / 141 | — |
| 2 CEX lead | +2.1% | +2.2% | +1.8% (-4.6%) | 8.0% | 67 | 65 / 141 | — |
| 3 fewer pools | +2.2% | +2.2% | +2.1% (-2.8%) | 8.6% | 67 | 65 / 141 | — |
| 4 exit fee | +2.1% | +2.2% | +1.8% (-4.6%) | 8.0% | 67 | 65 / 141 | — |
| 5 correlated caps | +2.1% | +2.2% | +1.8% (-4.6%) | 8.0% | 67 | 65 / 141 | — |
| all on | +2.1% | +1.9% | +2.5% (-3.6%) | 6.0% | 59 | 58 / 141 | — |

### Feb 2025 selloff, bots

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | -8.7% | +6.8% | -41.8% (-83.2%) | 83.8% | 67 | 65 / 141 | $2,791 / $4,819 |
| 1 lead floor | +1.3% | +4.0% | -5.1% (-83.6%) | 83.8% | 58 | 57 / 141 | $1,168 / $1,287 |
| 2 CEX lead | +3.5% | +5.5% | -1.8% (-83.5%) | 83.8% | 66 | 64 / 141 | $1,793 / $1,276 |
| 3 fewer pools | -8.8% | +6.8% | -42.3% (-83.2%) | 83.8% | 67 | 65 / 141 | $2,791 / $4,827 |
| 4 exit fee | -8.7% | +6.8% | -41.8% (-83.2%) | 83.8% | 67 | 65 / 141 | $2,791 / $4,819 |
| 5 correlated caps | -8.7% | +6.8% | -41.8% (-83.2%) | 83.8% | 67 | 65 / 141 | $2,791 / $4,819 |
| all on | +1.1% | +3.9% | -5.6% (-83.8%) | 83.8% | 58 | 57 / 141 | $1,114 / $1,287 |

### Feb 2025 selloff, medium 6/h, honest

| lever | single pool | Safe | Boost (worst seed) | Boost worst drawdown | pools | covers sold / asked | bot paid / bot won |
|---|---|---|---|---|---|---|---|
| all off (today) | +24.2% | +17.4% | +37.8% (+23.4%) | 16.2% | 615 | 640 / 4062 | — |
| 1 lead floor | +21.3% | +14.8% | +34.2% (+14.2%) | 12.4% | 539 | 577 / 4054 | — |
| 2 CEX lead | +24.9% | +16.8% | +41.0% (+19.2%) | 16.2% | 603 | 623 / 4056 | — |
| 3 fewer pools | +26.2% | +18.0% | +42.7% (+22.0%) | 16.2% | 605 | 648 / 4060 | — |
| 4 exit fee | +24.2% | +17.4% | +37.8% (+23.4%) | 16.2% | 615 | 640 / 4062 | — |
| 5 correlated caps | +24.2% | +17.4% | +37.8% (+23.4%) | 16.2% | 615 | 640 / 4062 | — |
| all on | +21.0% | +15.6% | +31.8% (+19.9%) | 12.4% | 542 | 593 / 4055 | — |
