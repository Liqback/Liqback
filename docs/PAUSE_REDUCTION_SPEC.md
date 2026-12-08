> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# Airbag: Pause Reduction Spec ("Cover paused" far less often, without giving up LP safety)

Written Sun Dec 6 2026, 7:20–7:40 AM CST, by Grok Bot for the owner. Read-only against the repo (`main` = `e2ac717`) and the live site. Nothing was deployed, sent or spent.

> **Status, Dec 6 2026 (evening): PROPOSED, mostly NOT LIVE.** This is a design and a simulation, not a description of the live site.
> - **Live:** layer 1 only, the calibrated base σ (BTC 0.75, ETH 0.80, SOL 0.85; `src/lib/engine/barrier.ts`, commit `ecb128a`). The keeper reports those bases on `/api/keeper/state`.
> - **Not live:** layers 2 and 3. The SURGE tier and its ×1.15 surge pricing, the looser hard-pause thresholds (2.5%/5 min, fresh 7%/60 min, 3× volatility), the 24-hour crash guard and the 45-minute standing hold are built behind the `RISK_MODES_V2` flag, which is **off** on `main` and on the deployed keeper. The live rule is still the strict one: a 1.5% move in 5 minutes, 4% in 60 minutes or volatility over 2× base pauses new cover.
> - So every "recommended (P3e)" row and every pause share in §0 and §4 is a **simulated** result of the full design. With only layer 1 live, the site does not pause as rarely as those rows say.
> - **"Today" in this document is not the live rule set either.** "Today's rules (e2ac717)" is the study's `current` set (`pause-study/rules.cjs`): the strict triggers at the **old** bases, BTC 0.55 and ETH 0.65. Every "today" pause share, and the "today" column of the 840-run LP grid in §4.4, was run at those bases, before `ecb128a`. The live rule set since Dec 6 is the study's `calOnly` (the same strict triggers at the calibrated bases): its 12-month hard-pause shares are SOL 4.27% / BTC 2.15% / ETH 4.18% (§3 and `pause-study/results-modes-final.tsv`). `calOnly` is **not** one of the two rule sets in the final LP grid: `pause-study/results-final-lp.txt` holds `current` and `P3e` only, 840 runs each.

The owner's ask: "not a huge fan of the cover paused … seems like it's on a lot." He's right. It is on a lot, and most of it is **not** a crash.

---

## 0. Bottom line

| Share of time new cover is hard-paused (Binance 1m replay of the keeper's exact rules) | SOL | BTC | ETH | Any of the three |
|---|---|---|---|---|
| **Last 12 months, today's rules (e2ac717)** | 4.3% | 5.3% | 7.0% | 8.3% |
| **Last 12 months, recommended (P3e)** | **2.1%** | **0.9%** | **1.9%** | **2.7%** |
| Last 30 days, today's rules | 9.5% | 17.3% | 15.8% | 20.1% |
| **Last 30 days, recommended** | **6.5%** | **6.6%** | **6.4%** | **9.3%** |
| Dec 1–6 2026 (a wild week), today's rules | 23.3% | **51.3%** | 34.8% | 52.4% |
| **Dec 1–6 2026, recommended** | 22.1% | **30.4%** | 20.5% | 32.4% |
| This morning 5:00–7:25 AM CST, today's rules | 51% | 63% | 54% | 62% |
| **This morning, recommended** (cover still on sale at surge terms for 32% / 19% / 0% of it) | **13%** | **31%** | **20%** | 30% |
| FTX week (Nov 6–15 2022), today's rules → recommended | 71.5% → 70.9% | 32.6% → 18.0% | 43.0% → 28.3% | (crash guard keeps SOL shut) |

- **Why it's on so much:** 85–92% of BTC and ETH pause minutes, and 67% of SOL's, come from the *volatility* trigger, not a real move. A single 0.6% one-minute candle lifts BTC's 15-minute realized σ to about 1.1, which is over 2× BTC's 0.55 base, so BTC pauses for 20 minutes. BTC and ETH were never calibrated (see §2).
- **The fix in three layers:** (1) calibrate BTC and ETH bases on real data (BTC 0.75, ETH 0.80); (2) add a **SURGE** tier between "normal" and "paused": cover stays on sale, but only 60-minute cover with strikes ≥4% away, a 2.5% pull zone, ×1.15 price and one-third size; (3) a hard pause only on a genuine crash: a 2.5%/5-minute range, a fresh 7%/60-minute range, or 3× normal volatility, plus a **24-hour crash guard** that brings back today's strict triggers whenever the day's range is ≥10%.
- **LP safety holds:** across 840 simulated runs per rule set (5 periods × 3 assets × 2 tiers × 7 buyer flows × 4 seeds), there were **0 underfunded pools and 0 losses beyond seed**, the same as under e2ac717's rules ("today": the old bases, see the status note at the top). The worst LP result in any flow is −38.8% vs −40.3% today. Under honest flows the worst is **−8.4% vs −3.0%** today (FTX week), and that is the real cost. Details are in §5.
- **Pull-on-touch, the 1% halt zone, the last-minute freeze, the minimum price, the stale-feed CRISIS and the kill switch are unchanged.** The halt zone gets *wider* (1.5%) while ELEVATED and 2.5% in SURGE.

---

## 1. What I measured and how

- **Data:** Binance spot 1-minute klines.
  - BTCUSDT and ETHUSDT for Dec 2025–Oct 2026: 22 monthly zips from `data.binance.vision`, every one sha256-verified against its `.CHECKSUM` (`pause-study/data/checks.txt`).
  - SOLUSDT from the existing `regime-backtest/data`.
  - The crash months 2022-11 and 2024-08 for all three.
  - Nov 1 to Dec 6 13:25 UTC (7:25 AM CST) 2026 from `data-api.binance.vision`, because Binance hasn't published November's monthly file yet. sha256: BTC `33030be3…`, ETH `7fdb1f05…`, SOL `f661ded8…`.
- **The keeper's rules, replayed exactly** (`pause-study/modes.cjs`, mirrors `keeper/halt.ts` + `src/lib/risk/config.ts` at e2ac717):
  - CRISIS when any 5-minute high-low range is ≥1.5%, any 60-minute range is ≥4%, or 15-minute realized σ (1-minute closes, annualised) is >2.0× base. Base = `DEFAULT_VOL {SOL 0.85, BTC 0.55, ETH 0.65}`.
  - It clears 20 minutes after the last breach (`CRISIS_CLEAR_SECS` = 300 s hysteresis + 15 min cooldown). ELEVATED is >1.5× base.
  - Standing pools are closed in CRISIS and for 2 h after the crisis pull (`STANDING_CRISIS_HOLD_SECS`).
- **LP solvency:** the REGIME_BACKTEST engine (`regime-backtest/sim.cjs`, the REC rule set the live keeper follows) is patched by `pause-study/mksim.cjs` so its regime comes from the mode series above. It adds the SURGE behaviour and the wider ELEVATED halt zone, and runs on each asset's own candles with that asset's base σ.
  - Flows: low, med, high and skew (honest); informed (20% perfect 60-minute foresight); arb (on-chain latency arb that knows the next candle and ignores UI rules); and competitive (NO-side arbitrageurs who sell overpriced cover down to their own fair value).
  - Tiers B ($1k) and C ($5k), 4 seeds each.
- **Caveats (honest):**
  1. Binance 1-minute high/low is a slightly *wider* range than the keeper's ~10 s Phoenix mark/oracle samples, so my "current" numbers may overstate pauses a little. They match what the dev saw: "BTC's cover was paused about half of the evening" vs my 51% for Dec 1–6.
  2. The sim's absolute returns depend on the assumed buyer flow (there is no real order flow yet). Use the **differences between rule sets**, not the headline %.
  3. SURGE is modelled at 1-minute resolution, and the stale-feed rule is approximated as a gap of more than 3 minutes.

---

## 2. Diagnosis

| Last 12 months, today's rules | SOL | BTC | ETH |
|---|---|---|---|
| Hard-paused | 4.27% | 5.25% | 7.03% |
| Pauses per week | 9.3 | 10.9 | 14.7 |
| Median / p90 / max pause | 34 / 80 / 468 min | 34 / 81 / 823 min | 34 / 83 / 843 min |
| Standing pools closed | 10.2% | 11.7% | 15.9% |
| Pause minutes caused by the **volatility** trigger | 67% | **92%** | **85%** |
| …by the 5-min move | 11% | 2% | 4% |
| …by the 60-min move | 22% | 5% | 11% |

Four causes:
1. **Wrong base σ for BTC and ETH.** Calibrated to give each asset the same share of minutes over 2× base as SOL has at 0.85: BTC = 0.625 (12 months) or 0.74 (90 days), and ETH = 0.80 (both). **Use BTC 0.75 and ETH 0.80** (the max of the two windows, so pricing gets *more* conservative, never less). At the current 0.55, BTC spends 4.2% of the last 90 days over the line vs SOL's 2.1% (`results-calib2.json`).
2. **The 15-minute σ is a noisy 15-sample estimate,** and one fast candle trips it. At 2.0× that is a pause trigger, but it is really a pricing signal (σ_eff already prices it at 1.25× realized).
3. **The 60-minute rule lingers:** a 4% move keeps the 60-minute window breached for up to 60 minutes after the price has stopped moving, then the 20-minute clear starts. This morning BTC's 5.4% hour paused it for 56 minutes after the move.
4. **Every pause is a 20-minute minimum,** and standing pools then wait 2 hours. One noisy minute costs 20 minutes of cover and 2 hours of standing pools.

The pause is already **per asset** in the keeper (`crisisBlock(symbol)`). But the site's banner reads "COVER PAUSED" as if everything is off, and the health page goes red when any standing slot is empty. That is a UI problem (§4.5).

---

## 3. Options tested (pause %, last 12 months; full table in `pause-study/results-modes-final.tsv` and `results-modes.tsv`)

| Rule set | SOL hard | BTC hard | ETH hard | Any | Verdict |
|---|---|---|---|---|---|
| current (e2ac717) | 4.27 | 5.25 | 7.03 | 8.32 | baseline |
| calOnly: today's rules, calibrated base | 4.27 | 2.15 | 4.18 | 5.56 | step 1, ship first |
| P1: SURGE tier + fresh-60 + 15/10-min clears, no crash guard | 0.77 | 0.44 | 0.87 | 1.15 | too loose in crashes: honest-flow worst −9% in FTX, NO-arb worst −44% |
| P1b/P1c: different SURGE terms | (same modes as P1) | | | | ×1.5 price markup is bad: it invites NO-side arbitrage (−43.6%); ×1.15 is fine |
| P3: P1 + 24h crash guard | 2.07 | 0.92 | 1.93 | 2.73 | good, but latency-arb −29% on BTC in Dec 1–6 |
| **P3e (recommended): P3 + 1.5% halt zone while ELEVATED** | **2.07** | **0.92** | **1.93** | **2.73** | **fixes it (−29% → −1%)** |

---

## 4. The design (P3e)

### 4.1 Per-asset calibrated base σ
`DEFAULT_VOL = { SOL: 0.85, BTC: 0.75, ETH: 0.80 }`, with a source comment naming the months, the method (equal share of minutes over 2× base as SOL), and the data hashes. These match FINAL_SWEEP §6's expectation and pass its acceptance check a (BTC and ETH vol-over-2× share at or under SOL's + 2 pp over 90 days: BTC 2.00%, ETH 2.11% vs SOL 2.08%).

### 4.2 Four modes per asset (replaces the single CRISIS line)

| Mode | Enter when (any) | New cover | Existing pools |
|---|---|---|---|
| NORMAL | — | everything | normal, 1% halt zone |
| ELEVATED (unchanged trigger, σ > 1.5× base) | σ > 1.5× | no live 24h (as today) | **halt/pull zone 1.5%** (was 1%) |
| **SURGE (new)** | 5m range ≥1.5% · **fresh** 60m range ≥4% · σ > 2.0× | **60-minute cover only**, strike ≥4% from spot (and ≥2× the normal minimum), **price ×1.15** on top of σ_eff, **one-third max size**, no 5m/15m/24h | **pull zone 2.5%**, pull-on-touch as always |
| HARD PAUSE | 5m range ≥2.5% · **fresh** 60m range ≥7% · σ > 3.0× · stale feed (unchanged) · kill switch | none (sandbox still runs, FINAL_SWEEP J3) | all pulled (as today's CRISIS) |

- **Fresh 60m:** the 60-minute range only counts as a breach while one of its extremes (the 60-minute high or low) is inside the last 5 minutes, meaning the move is still going. That stops the 60-minute linger.
- **Crash guard (keeps genuine crashes shut):** when the asset's rolling **24-hour high-low range is ≥10%**, HARD uses **today's strict triggers** (1.5%/5m, 4%/60m un-freshened, 2.0× σ, 20-minute clear). In the FTX week this keeps SOL paused 70.9% of the time (today's rules: 71.5%).
- **Clears:** HARD drops to SURGE after **15 calm minutes** (20 under the crash guard). SURGE drops to NORMAL/ELEVATED after **10 minutes** with no SURGE trigger. The stale-feed CRISIS still ends when the price is fresh again.
- **Standing pools:** closed in HARD and for **45 minutes** after a HARD pull (was 2 h). In SURGE they stay open unless the 2.5% pull zone hits them. Standing closed time over 12 months falls from 10–16% to 1.1–2.6%.

### 4.3 Measured result (P3e)

| Period | Asset | Hard pause: today → P3e | SURGE (still selling) | Standing closed: today → P3e | Pauses/week: today → P3e |
|---|---|---|---|---|---|
| Last 12 mo | SOL | 4.27% → **2.07%** | 1.46% | 10.2% → 2.6% | 9.3 → 4.3 |
| | BTC | 5.25% → **0.92%** | 0.82% | 11.7% → 1.1% | 10.9 → 1.6 |
| | ETH | 7.03% → **1.93%** | 1.49% | 15.9% → 2.4% | 14.7 → 3.9 |
| | any / all three | 8.32 / 3.16% → **2.73 / 0.68%** | | | |
| Last 90 d | SOL / BTC / ETH | 4.71 / 6.98 / 7.49% → **2.57 / 2.25 / 2.49%** | 1.4 / 1.1 / 1.4% | | |
| Last 30 d | SOL / BTC / ETH | 9.51 / 17.31 / 15.78% → **6.54 / 6.61 / 6.44%** | 2.0 / 2.3 / 2.7% | 19.7 / 29.8 / 30.4% → 7.6 / 7.2 / 7.5% | |
| Dec 1–6 | SOL / BTC / ETH | 23.3 / 51.3 / 34.8% → **22.1 / 30.4 / 20.5%** | 0.9 / 3.0 / 3.0% | 40 / 64 / 58% → 25 / 32 / 23% | |
| Dec 6, 5:00–7:25 AM CST | SOL / BTC / ETH | 51 / 63 / 54% → **13 / 31 / 20%** | 32 / 19 / 0% | 98 / 99 / 99% → 30 / 63 / 31% | |
| FTX week 2022 | SOL / BTC / ETH | 71.5 / 32.6 / 43.0% → 70.9 / 18.0 / 28.3% | | | |
| Aug 2024 crash | SOL / BTC / ETH | 30.9 / 23.2 / 25.6% → 23.7 / 8.6 / 14.2% | | | |

**Target to hold the keeper to (alert if missed): over any 30 calm-ish days, hard pause ≤ 3% per asset and SURGE ≤ 3%. Under the crash guard, anything goes.** The last 30 days were busy (Dec 1–6 alone is a third of the pause), so 6.5% there is expected. In an ordinary month like the last 12 months' average, it's 1–2%.

### 4.4 LP solvency (REGIME_BACKTEST REC engine, 840 runs per rule set = 5 periods × 3 assets × 2 tiers × 7 buyer flows × 4 seeds; `pause-study/results-final-lp.txt`)

| | today (e2ac717, old bases BTC 0.55 / ETH 0.65) | **P3e** |
|---|---|---|
| Underfunded pools (a claim not backed by its vault) | **0** | **0** |
| Losses beyond a pool's seed | **0** | **0** |
| Worst LP result, any flow | −40.3% (12 mo, SOL, tier B, NO-arb flow) | −38.8% (12 mo, NO-arb flow) |
| Worst single pool loss / seed | 0.94 | 0.77 |
| Worst, **honest** flows (low/med/high/skew) | −3.0% (FTX) | **−8.4% (FTX)** |
| Worst adversarial: Dec 1–6 / FTX / Aug 24 / last 30 d | −26.9 / −13.7 / −30.7 / −20.7% | −17.7 / −17.9 / −30.7 / −37.9% |
| Median LP result, medium flow, 12 mo (tier-capital %, flow-assumption driven) | +535% | +585% |
| Median, FTX week / Aug 24 | +3.9% / +8.2% | +6.2% / +9.8% |
| Fill rate, medium flow (12 mo / FTX) | 17.4% / 10.4% | 17.7% / 11.6% |
| Premiums, medium flow, 12 mo (median) | $17,904 | $19,384 (+8%) |

**The honest trade:**
- More time on sale means more income (+8% premiums, better medians in every period).
- The worst honest-flow week gets worse: FTX goes from −3.0% to −8.4%.
- The NO-side-arbitrage stress (arbs selling our 1.3× markup back down) has more time to work: last 30 days −20.7% → −37.9%. That is still inside the −40% that flow already reaches over 12 months under today's rules.
- Nothing ever becomes underfunded, because each pool's vault still backs its own claims.

Boost (first loss) absorbs this per YIELD_SPEC. **Keep the YIELD_SPEC Boost caps and the 1% pull zone floor unchanged.**

**What I rejected, and why:**
- **A ×1.5 surge markup:** it creates a NO-side edge, so arbs take the overpricing (worst −43.6%).
- **SURGE without the ELEVATED 1.5% halt zone:** latency arb took −29% on BTC in Dec 1–6.
- **No crash guard:** FTX SOL drops to 46% paused, and honest-flow worst becomes −9%, informed −20%.

### 4.5 What the user sees (fixes "Cover paused" UX as well as frequency)
1. **Per-asset chips** in the cover card and the banner: "SOL ● Open", "BTC ◐ Surge pricing: 60-min cover only, strikes ≥4%", "ETH ■ Paused · resumes ~7:52 AM CST if calm". Never a global "COVER PAUSED" when any asset is open.
2. **The SURGE card copy:** "Markets are fast, so cover is on surge terms: 1-hour windows, strikes at least 4% away, smaller size, price includes a fast-market premium." A one-tap "Why?" links `/guide#why-paused`.
3. **HARD** keeps FINAL_SWEEP J2's amber "Circuit breaker on — Airbag's safety system is working" banner, the J3 sandbox and the J4 indicative price. It is never red.
4. **Suggest the open asset:** if the visitor's position is BTC and BTC is paused but SOL is open, the card says so (no auto-switch).
5. `/safety` "Risk modes" row: today's % of minutes per mode per asset, plus a 30-day pause % with the target line.

---

## 5. Acceptance tests (must pass before deploy; keeper changes also need a green smoke)
1. **Unit (`tests/risk-modes.test.ts`):** mode transitions on synthetic paths:
   - a 1.6%/5m move → SURGE, not HARD;
   - 2.6%/5m → HARD;
   - a 4.5% move that stops: SURGE ends within 10 minutes of the move ageing out of "fresh", where today's rule waits 60+20;
   - 24h range 11% → strict triggers;
   - a stale feed → HARD.
2. **Replay tests on the committed fixtures:** Dec 6 06:00–08:00 CST must still enter at least SURGE on BTC (the 5.4%/60 min move). FTX 2022-11-08→10 and Aug 5 2024 00:00–12:00 UTC: HARD or SURGE covers ≥70% of the minutes inside the top 1% of 60-minute moves (FINAL_SWEEP §6 c).
3. **Engine gate (`scripts/pause-backtest.ts`, port of `pause-study/`):**
   - 12-month hard pause ≤2.5% per asset;
   - **0 underfunded, 0 loss beyond seed**;
   - honest-flow worst ≥ −10%;
   - worst any flow ≥ −40%.
   - CI fails otherwise.
4. **Pricing:** in SURGE, the seed price ≥ max(3% floor, 1.15 × 1.3 × p_model at σ_eff), and the model-floor check stays at 0.85 × that.
5. **E2E (desktop + phone):** fixtures for each mode.
   - SURGE shows only 60m strikes ≥4%, one-third size, and the surge chip.
   - HARD shows the amber banner plus the sandbox.
   - Per-asset chips render.
   - No red health in SURGE/HARD (`mode:"safety-pause"` from FINAL_SWEEP J1).
6. **Live, after deploy:** log 6 calm hours of `volLevel` medians per asset (BTC/ETH between 0.6× and 1.2×). Add a daily line to PROGRESS with the pause % per mode per asset through Dec 15.

---

## 6. Paste-ready Claude session block

```
SESSION P — Pause reduction (keeper + site). Spec: docs/PAUSE_REDUCTION_SPEC.md. Data/scripts: pause-study/ (Grok Bot).
Ground rules: one branch; merge only on green (typecheck, lint, vitest, playwright desktop+phone); keeper deploy only
after a green devnet smoke; never weaken pull-on-touch, the 1% halt-zone floor, last-minute freeze, min price,
stale-feed CRISIS or the kill switch. Do P1 first and ship it alone if P2 isn't green by ~1 PM Tue (flag RISK_MODES_V2).

P1. Calibration (approved by the owner): DEFAULT_VOL = {SOL 0.85, BTC 0.75, ETH 0.80} in src/lib/engine/barrier.ts with a
    source comment (Binance 1m BTC/ETH Dec 2025–Dec 6 2026; equal share of minutes over 2x base as SOL@0.85; 90-day
    shares BTC 2.00% / ETH 2.11% / SOL 2.08%; sha256 list in scripts/vol-calibration.data.txt). Pin with a unit test.
    Run FINAL_SWEEP §6 a–g. Expect 12-mo hard pause BTC 5.25%→2.15%, ETH 7.03%→4.18%.
P2. Risk modes behind RISK_MODES_V2 (default on for devnet once green):
    - src/lib/risk/config.ts: SURGE_5M_PCT 1.5, SURGE_60M_PCT 4, SURGE_VOL_X 2.0, HARD_5M_PCT 2.5, HARD_60M_PCT 7,
      HARD_VOL_X 3.0, CRASH_GUARD_24H_PCT 10 (strict: today's 1.5/4/2.0, 20-min clear), HARD_CLEAR_MIN 15,
      SURGE_CLEAR_MIN 10, ELEVATED_HALT_PCT 1.5, SURGE_HALT_PCT 2.5, SURGE_MIN_STRIKE_PCT 4, SURGE_PRICE_MULT 1.15,
      SURGE_SIZE_FRAC 0.33, SURGE_PRODUCTS ["60m"], STANDING_HARD_HOLD_SECS 2700.
    - keeper/halt.ts: modeFor(symbol) -> NORMAL|ELEVATED|SURGE|HARD with trigger + calmAt; "fresh" 60-min breach =
      the 60-min high or low set within the last 5 min; 24h rolling high/low for the crash guard (keep 24h of 1-min
      closes in a ring buffer, not the raw tick log).
    - keeper/core.ts: createPool/sale apply SURGE terms; pull.ts uses ELEVATED/SURGE halt distances; HARD = today's
      crisis pull. standing.ts: 45-min hold after a HARD pull; SURGE keeps standing pools unless inside 2.5%.
    - Messages: crisisRefusal/pauseReason per mode ("BTC: surge terms — 1-hour cover only, strikes ≥4%…").
    - /state + /api/health: per-asset mode, trigger, calmAt; health amber "safety-pause" (FINAL_SWEEP J1), never red.
P3. Site: per-asset chips in CoverCard + banner (spec §4.5); SURGE card copy; suggest an open asset; /safety
    "Risk modes" row (today's % per mode + 30-day hard-pause % vs the 3% target).
P4. Tests (spec §5 1–5) + scripts/pause-backtest.ts CI gate (port pause-study/modes.cjs + mksim.cjs): 12-mo hard
    pause ≤2.5%/asset, 0 underfunded, 0 loss beyond seed, honest worst ≥ −10%, any-flow worst ≥ −40%.
P5. After deploy: 6 calm hours of volLevel medians; daily pause-% line in PROGRESS to Dec 15.
```

## 7. Files
- **This spec:** `/workspace/airbag/PAUSE_REDUCTION_SPEC.md`, also in `airbag-docs-pkg/docs/` and the zip.
- **Study (re-runnable):** `/workspace/airbag/pause-study/`.
  - `README.md` explains how to re-run it.
  - Engine and rules: `modes.cjs`, `rules.cjs`, `sim_pause.cjs` (built by `mksim.cjs`), `lpgrid.cjs`.
  - Results: `results-modes-final.tsv` (pause %), `results-calib2.json` (calibration), and `results-final-lp.txt` plus `results-lp3.json` and `results-lp5.json` (LP grids).
  - The data CSVs are not committed; checksums are in `data/checks.txt`.
