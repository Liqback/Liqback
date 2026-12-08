> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag build review: main `02671a5` (keeper live on `5e84383`)

Written Sat 5 Dec 2026, ~11:55 PM CST, by Grok Bot for Nathan. This review is read-only. I sent no keeper-spending call, ran no load test and signed nothing with a keeper key.

**What I reviewed**
- **The diff 25a20e7 → 02671a5:** 89 commits, read through the GitHub API. Where the compare listing was capped at 300 files, I fetched the key files in full at `02671a5ee93c…`. The local copy is in `/workspace/airbag-review-02671a5/code/`.
- **The live site:** https://airbag-seven.vercel.app. I fetched `/`, `/earn`, `/stats`, `/safety`, `/replay`, `/embed`, `/embed/docs` and `/cover/:id`, plus every GET API.
- **Non-spending POST probes:**
  - a gas request for a random wallet (409, nothing sent);
  - a live sale with no quote, and one with a forged quote (both 409 before any network call);
  - a simulated wick on a live pool (403);
  - an oversized body (413);
  - an admin kill with no token (403);
  - a `findOnly` lookup (200, spends nothing).
- **The chain:** a read-only scan of all 290 keeper pools on devnet (46 live, 244 demo), plus the history of every outside wallet that signed on a live pool. The scripts are `/workspace/airbag-realmoney-review/devnet-probe/underwriter-trace.cjs` and `wallet-hist.cjs`.
- **What I couldn't do:** run the repo's test suite (no checkout or devnet SOL here), or check the phone layout in a real browser (no browser). Mobile notes come from the HTML and the dev's screenshots and logs.

---

## 0. Bottom line

- **Score: 8.0 / 10** (likely range 7.8–8.2). Cole had 7.3 on Saturday morning and I estimated 7.5 earlier tonight. The three money-losing bugs are fixed in code, with tests. The differentiators are live: Replay, Wick Tape, the Solvency ledger with its Crash Test, Guardian, Cash-Out, the cover link and embed, and the Safe/Boost house book.
- **Placing:** a real top-6 main-track contender and the favourite for the pm-AMM bounty, once the traction problem is handled.
- **What stops 8.5+ right now:** three things a judge sees live, and the money questions behind them.
  1. **`/api/health` is red and `/safety` says so.** `/safety` reads *"1 buy(s) landed on a pool after its touch."* (`src/app/safety/SafetyView.tsx:239`), and the health signal is `swapsAfterTouch: 1`. This is the exact failure our plan was about, and nobody has identified that buy yet.
  2. **The keeper may run out of SOL before judging ends.**
     - It holds 5.26 SOL now (Dec 5, 11:38 PM CST). It had 8.10 at 2:33 PM and 6.72 at 6:10 PM, so it is burning about 0.27–0.31 SOL an hour, mostly from tests run against the live keeper.
     - The floor is 1.0 SOL (`keeper/limits.ts:46`). At this pace the keeper stops opening pools and sending fee grants around **Sunday at about 2 PM CST**. Judging runs to Dec 15.
  3. **BTC cover is paused about half the time, and the cause is calibration.**
     - The keeper measures 15-minute volatility on 10-second samples (`keeper/halt.ts:44-47`, `VOL_STEP_SECS = 10`), while REGIME_BACKTEST set the 1.5×/2.0× lines on 1-minute bars. Sub-minute noise roughly doubles the measured volatility: live SOL read 1.02–1.35 tonight, while on 1-minute Binance bars over the last 30 days SOL's median is 0.57.
     - BTC's base of 0.55 is also low against its peers. On the same 1-minute data BTC sits above the 2× line 10.3% of the time, against SOL's 4.5%. See decision (f).
- **Real money is still a no for outside LPs.** The keeper's own capital is now protected against the critical bugs. The gaps that remain are mainnet blockers, not Dec 8 blockers:
  - one key does everything;
  - direct per-pool LPs are still exposed to post-touch sniping;
  - there is no on-chain vault.

---

## 1. Critical and high findings: status at `02671a5`

| # | Finding (REAL_MONEY_TEST_PLAN) | Status | Evidence (file:line at 02671a5, and live) |
|---|---|---|---|
| 1.1 | **Pull on touch in the same tick, before announcing** | **Fixed** (for keeper liquidity) | See below the table. |
| 1.2 | **1% halt zone + crisis pull + minimum price** | **Fixed** | See below the table. |
| 1.3 | **Resolver reads the exact window and retries; never NO on a failed fetch** | **Fixed** | See below the table. |
| 1.4 | **Demo pools isolated from real seed** | **Fixed for real money; partial on devnet** | See below the table. |
| 1.5 | **Pyth staleness / single-print touch** | **Fixed** (Pyth is off live) | See below the table. |
| 1.6 | **Key separation** | **Open** (mainnet blocker) | See below the table. |
| 1.7 | **Auto-claim** | **Open** (UI claim only) | See below the table. |
| — | **Open `/api/cover/market` and `/api/cover/gas`** | **Partial** | See below the table. |
| — | **CORS and headers** | **Mostly fixed** | See below the table. |

**1.1 Pull on touch: fixed for keeper liquidity**
- **How it works:**
  - The tick samples, then calls `pullThenPublish` (`keeper/core.ts:308-321`).
  - `pullThenPublish` saves the pending pull to disk, withdraws, and publishes the receipt only once the pull has landed (`keeper/pull.ts:409-421`).
  - The withdraw is pre-built every tick with a cached blockhash, sent raw, and retried immediately if the first send fails (`pull.ts:155-181, 267-300, 305-354`).
  - `/state` withholds the touch and the reason for the pull while the pull is pending (`keeper/public.ts:57-79`).
- **Live:** both live standing pools that were touched (`ETH:UP:1400.7`, `SOL:UP:59.57`) show `pull: landed/halt-zone`. The keeper had already pulled them before the touch.
- **Open caveats:**
  1. Only the keeper's own shares are withdrawn (`pull.ts:18`). A direct per-pool LP's liquidity keeps selling at the stale price, and `/earn`'s copy admits it.
  2. `swapsAfterTouch = 1` on live health is still unexplained (§2.1).
  3. The two-sample touch rule adds about 2 s (`keeper/watcher.ts:6-8`). The halt zone covers that gap, except for a jump of more than 1% between two ticks.

**1.2 Halt zone, crisis pull and minimum price: fixed**
- **Halt zone:** `HALT_ZONE_PCT 1.0` (`src/lib/risk/config.ts:33-34`). The environment can only widen it (`keeper/halt.ts:53-60`), and the check itself is at `halt.ts:102-110`.
- **Pulls every tick** (`keeper/pull.ts:474-527`):
  - crisis by price move, 1.5% in 5 minutes or 4% in 60 minutes (`:498-503`);
  - volatility crisis (`:504-511`);
  - halt zone (`:512-519`).
- **Sales and new pools:** the sale is closed in the halt zone and in the last 60 s (`keeper/core.ts:775-781`). No pool opens during a crisis (`core.ts:852-854`).
- **Minimum price:**
  - The seed is priced at 1.3× p_model with a 3% floor (`config.ts:14-17`).
  - The buy page refuses a pool priced under 0.85 × 1.3 × p_model (`config.ts:22`).
  - Busy-side pricing is up to 3× (`config.ts:24-30`).
- **Caveats:**
  - Demo pools use min(1%, half the opening distance) (`halt.ts:74-77`).
  - The halt zone is checked every `KEEPER_POLL_MS` (2 s, `keeper/env.ts:110`).

**1.3 Resolver: fixed**
- The candle window is [createdAt−60, endTs+60] (`keeper/resolver.ts:158`).
- NO needs every minute present and final (`keeper/coverage.ts:80-120`).
- A failed read, missing minutes or an ambiguous edge minute holds the pool and retries every 60 s with an ALERT (`resolver.ts:147-171, 183-189, 198-220`).
- Evidence is saved to disk before the resolve is sent (`resolver.ts:232-235`).
- **Open item:** there is no operator override for pools held on an edge minute (about 1–3% of pools without a receipt, per PROGRESS). They will sit unresolved until someone acts.

**1.4 Demo pools: fixed for real money, partial on devnet**
- The wick only works on `:D` pools, and only when nobody but the requester holds YES. One `getMultipleAccounts` read checks this (`keeper/core.ts:1145-1182`, `keeper/wick-guard.ts:55-69`).
- `PROFILE=mainnet-beta` refuses to start with `DEMO_SIM_ENABLED` or burners on (`keeper/profile.ts:173, 196-197`).
- **Live probe:** a wick on a live pool returns 403 "Only sandbox pools…".
- On devnet, demo pools are still seeded from the same keeper wallet, by design.

**1.5 Pyth: fixed (Pyth is off live)**
- A touch needs the mark, or two feeds within 0.3%, over two samples at least 2 s apart. Pyth counts only with `publish_time` ≤ 10 s and conf ≤ 0.5%. Sources:
  - `keeper/watcher.ts:36-53` passes `pythMs` and the clock;
  - the rule itself is in `src/lib/engine/barrier.ts`, per PROGRESS.md:1224-1235. I did not line-read barrier.ts.
- **Live:** `pythEnabled: false`, so settlement runs on the Phoenix mark and oracle only.

**1.6 Key separation: open (mainnet blocker)**
- One `KEEPER_SECRET_KEY` (`keeper/env.ts:85-90`) is the market authority, the resolver, the seed LP, the fee payer and the gas sponsor.
- **Mitigations added:**
  - a program pin, re-checked every 2 minutes (`keeper/program-watch.ts`);
  - a kill switch (`keeper/kill.ts`);
  - the mainnet-beta caps (`keeper/profile.ts`).
- Mainnet still needs a separate resolver key, ideally a multisig or KMS.

**1.7 Auto-claim: open (UI claim only)**
- No auto-claim was added. `dd4ee35` makes the keeper never claim ahead of a buyer, which is good.
- Claiming needs the holder's signature, so the realistic fix is a reminder: a "claim now" banner and alert, plus a claim sweep in Guardian while the tab is open.

**`/api/cover/market` and `/api/cover/gas`: partial**
- **Live sales are locked down:**
  - A live sale needs a site-signed quote (`keeper/quote-check.ts:41-63`). The live probe got 409 "no signed quote", and a forged quote was rejected.
  - Pool limits are 5 a minute and 6 an hour per IP, and 5 a minute and 12 an hour globally (`keeper/limits.ts:37-42`).
  - The SOL floor is 1.0 (`limits.ts:46`).
- **Gas is capped:** 1 grant per wallet per hour, 5 per wallet ever, 60 an hour, and 0.25 SOL a day (`keeper/gas.ts:17-27`). The live probe got 409 for an unfunded wallet. The route itself is unchanged from 25a20e7.
- **Gap:** a demo request with no quote is let through (`quote-check.ts:43`). Anyone can open up to 12 demo pools an hour from rotating IPs. That burns about 0.5 SOL an hour in rent and uses up the global hourly cap, which locks judges out for up to an hour.

**CORS and headers: mostly fixed**
- **In place:**
  - No `Access-Control-Allow-Origin` on the APIs (OPTIONS returns 204 with no allow-origin).
  - `X-Frame-Options: DENY` and `frame-ancestors 'none'`, except on `/embed` (`next.config.ts:52-60`).
  - HSTS (from Vercel) and `X-Robots-Tag`.
  - Bodies over the limit return 413.
- **Still missing:** `X-Content-Type-Options`, `Referrer-Policy`, and a report-only CSP. This is P1 from Cole's list.

### 1.8 New issues found in this build

| Sev | Issue | Evidence | Fix |
|---|---|---|---|
| **HIGH (judge-visible)** | Health is red: `swapsAfterTouch: 1`, shown on `/safety` | See below the table. | See below the table. |
| **HIGH (ops)** | The keeper SOL runway ends before judging does | See below the table. | See below the table. |
| **HIGH** | The smoke test is a second writer on the live keeper wallet | See below the table. | See below the table. |
| **MED** | Adopted pools are counted at the $5,000 fallback seed | See below the table. | See below the table. |
| **MED** | The volatility estimator doesn't match the calibration | See below the table. | See decision (f). |
| **MED** | The store keeps at most 400 pools; 290 exist now | See below the table. | See below the table. |
| **MED** | Direct per-pool LPs are still snipeable after a touch | See below the table. | See below the table. |
| **MED (judge-visible)** | Two figures disagree on deployed capital | See below the table. | See below the table. |
| **LOW** | The house book shows pending deposits while deposits are off | See below the table. | See below the table. |

**Health is red: `swapsAfterTouch: 1`, shown on `/safety` (HIGH, judge-visible)**
- **Evidence:**
  - `/api/health` returns 503 `status:"red"`, with `haltReason` "1 buy(s) landed on a pool after its touch".
  - The signal is computed in `keeper/health.ts:265-277` over all pools touched in the last 24 h, demo pools and test wallets included.
  - `SafetyView.tsx:239` prints the reason.
- **Fix:** find the event in the keeper store (its sig, pool and wallet).
  - If it is a demo pool or test wallet (most likely: the saved e2e burner `AetV…` was trading demo pools at 11:30 PM CST), split the signal into live and demo, and page only on live.
  - If it is a live pool, treat it as critical.
  - Don't hide the signal.

**The keeper SOL runway ends before judging does (HIGH, ops)**
- **Evidence:**
  - 5.26 SOL now, about 0.3 SOL an hour (PROGRESS: 8.10 at 2:33 PM, 6.72 at 6:10 PM, 5.26 at 11:38 PM CST).
  - The floor is 1.0 SOL. Pool rent of about 0.04 SOL can't be reclaimed.
  - `solBurn.perDay` is still null (4.3 h of samples).
- **Fix:**
  - Run e2e and smoke tests against a separate test keeper wallet.
  - Don't reopen standing pools on an asset in CRISIS.
  - Top the keeper up to 15 SOL or more (faucet.solana.com with GitHub, or ask the Predict team).

**The smoke test is a second writer on the live keeper wallet (HIGH)**
- **Evidence:**
  - `scripts/smoke-devnet.ts` runs `tick()` in-process with the live `KEEPER_SECRET_KEY`.
  - The lease is a file on the local volume (PROGRESS: "covers processes that share the disk"), so a smoke on another machine has no lease conflict.
  - It adopts and can pull, resolve and recycle the live keeper's pools.
- **Fix:** give the smoke its own devnet keeper key and funds, or limit its tick to pools it created itself.

**Adopted pools are counted at the $5,000 fallback seed (MED)**
- **Evidence:**
  - `discover()` adopts chain pools with no `seedUsdc` and no pull record (`keeper/core.ts:212-250`).
  - `deployedSeeds()` then counts them at `seedUsdc ?? fallback` (`core.ts:817-822`).
  - Standing pools are actually seeded with $1,000 (`/api/safety`). This is the smoke blocker.
- **Fix:** see §4.

**The volatility estimator doesn't match the calibration (MED)**
- **Evidence:** `realizedSigma` uses 10 s steps (`keeper/halt.ts:44-47, 139-162`). The thresholds were set on 1-minute bars.
- **Fix:** see decision (f).

**The store keeps at most 400 pools; 290 exist now (MED)**
- **Evidence:**
  - `MAX_MARKETS = 400` prunes the oldest resolved pools (`keeper/store.ts:107-151`).
  - `discover()` re-adopts any chain pool missing from the store (`core.ts:213-250`), so pruned pools get re-added and pruned again.
  - At today's pace the cap is reached during judging, and then old policy pages lose their touch record.
- **Fix:** archive resolved pools to a second file, or raise the cap to 5,000. Make `discover()` skip pools already archived.

**Direct per-pool LPs are still snipeable after a touch (MED)**
- **Evidence:** `pull.ts:18` says other LPs' liquidity stays in the pool. The `/earn` "Advanced" copy says the same.
- **Fix:** before mainnet, refuse direct deposits under `PROFILE=mainnet-beta`. Before Dec 8, keep it collapsed (it is) and devnet-only.

**Two figures disagree on deployed capital (MED, judge-visible)**
- **Evidence:**
  - `/api/yield/state` capacity has `deployedUsdc` 27,000 (41.6%), shown on `/earn` (`EarnYieldPanel.tsx:477-478`).
  - `/api/health` and `/api/safety` report deployed 8,000 (20.8% of cap, 12.5% of capital).
- **Fix:** use one definition (pulled pools hold no seed), or label the book figure "at cost until settled".

**The house book shows pending deposits while deposits are off (LOW)**
- **Evidence:** `/api/yield/state` has `pendingDepositsUsdc: 5575.16` and `reconciliation: null`, while the page says deposits are switched off.
- **Fix:** if this is the keeper's faucet top-ups, call it "keeper top-up (pending)". Show T-I3 reconciliation once the first epoch closes, Sun Dec 6 at 6 PM CST.

---

## 2. Live site walk (Sat Dec 5, 11:38 PM CST)

### 2.1 The dev's claims

| Claim | Live result |
|---|---|
| Wick Tape: 366 Phoenix liquidations, $868K in 24 h | **Confirmed**: health `tape` shows 363 fills, $867,692.67, `complete: true`, fresh (300 s old). The count moves with the 24 h window. |
| House book: Safe $43,237.52, Boost $21,618.76 | **Confirmed to the cent** (`/api/yield/state`). The split is exactly ⅔ / ⅓ of $64,856.28. The first epoch closes Sun Dec 6 at 6:00 PM CST, and there are no epochs yet. |
| `/stats`: user traction is an honest 0, with 474 test and demo trades left out | **Confirmed**: wallets 0, policies 0, and 479 trades left out (476 not-user, 3 demo). **But `underwriters: 1`**: see (g). |
| `/safety`: "Fully backed" across 13 open pools | **Confirmed, now 15 open pools** (12 live, 3 demo). Backing $8,514.49 against $900.25 owed. **But the same page shows the red health reason.** |
| Home: hero, proof strip, quote card, Guardian, Risk Rules | Present in the HTML. The figures load on the client, and the server render shows "reading…". |
| `/replay` | Present, with three example traders. `/api/replay` answers for a real wallet. |

### 2.2 Copy problems
1. **Token row on `/earn`.** *"Token boost: coming with token launch. Paid in $AIRBAG…"* (`src/components/EarnYieldPanel.tsx:41`) sits next to the footer's "NO TOKEN · 100% TYPESCRIPT". The line came word for word from our own YIELD_SPEC §4.3, so this is our fix to make. See decision (e).
2. **Stale nav label on the policy page.** It says *"Arm one on Protect"*, but the tab is now "Get Covered" (`src/app/cover/[market]/policy-page.tsx`).
3. **"Powered by … Pyth (optional price-feed verification)"** on every page, while the live keeper runs with Pyth off. Either turn Pyth on or say "Pyth (supported, off on this beta)". Also check that Helius and OrbitFlare are actually used, or mark them as credits.
4. **Backtest numbers that look contradictory across pages.**
   - `/safety` says "the underwriting pool's worst result in any regime was −6.3%".
   - `/earn` shows Boost at −50.8% in its worst honest window and −100% under fast bots.
   - Both are true, because they measure different things (the whole book versus the junior tranche). Add "(whole book, honest buyers)" to `/safety` and link to `/earn`'s chips.
5. **An invalid `/cover/<anything>` returns 200** with "Cover pool xyz … Loading…" and a Solscan link to `account/xyz`. It should say "Pool not found" (and return 404).
6. **Home header strip.** "UNIQUE WALLETS (DEVNET) 0 · POLICIES 0" is honest. It would help to add a word on what is excluded (e.g. "our tests excluded") so a judge doesn't read it as broken.
7. **`/earn` hero.** "Earn estimated yield insuring degens" is your line. It's fine for a crypto audience, but a "Safe ~39%/yr" headline will draw scepticism. The Stress figure, $34 – $375, should sit next to it (it's one click away now).

### 2.3 Links, SEO and mobile
- **Links:** every internal link on all pages returns 200 (`/`, `/earn`, `/stats`, `/safety`, `/replay`, `/embed`, `/embed/docs`, `/yield/backtest.json`, `/icon`, `/manifest.webmanifest`, `/opengraph-image`, `/api/og/payout`). `phoenix.trade` returns 308, a normal redirect. `/proof` returns 404, but nothing links to it any more.
- **Robots:** `robots.txt` is `Disallow: /`, with noindex on every response. This is intended until launch. Note that it also stops X's card bot from fetching link previews (see decision d).
- **Mobile:**
  - `viewport` meta is correct.
  - The dev's audit puts the phone header at 184 px (21.8%) and the chart at 316 px on a 390 px phone.
  - I can't render pages here. The server-rendered pages show many "reading…" and "Loading…" placeholders, so a slow phone sees a skeleton-heavy first screen.
  - Nothing I could detect is broken on mobile.

---

## 3. Judge-style re-score (Cole's six criteria)

| Criterion | Sat 8 AM (Cole) | Now | Why it moved |
|---|---|---|---|
| Real product / usability | 7.0 | **7.5** | See below the table. |
| Innovation | 8.5 | **9.0** | See below the table. |
| Technical execution | 7.0 | **8.0** | See below the table. |
| Sponsor / theme fit | 8.5 | **8.5** | See below the table. |
| UX / demo | 7.0 | **7.5** | See below the table. |
| Business viability | 6.5 | **7.5** | See below the table. |
| **Average** | **7.3** | **8.0** | |

**Real product / usability: 7.0 → 7.5**
- **Up:** "Try a real trader", Replay on real Phoenix liquidations, Guardian, Cash-Out, the cover link, the embed card and calm states.
- **Down:**
  - BTC paused about half the evening.
  - Guardian's demo depends on a calm market.
  - Traction is 0.

**Innovation: 8.5 → 9.0**
- Real-liquidation Replay.
- Safe/Boost tranches with on-chain epoch memos.
- Pull-on-touch, done on a pm-AMM.
- An embeddable cover card.
- Nobody in the scan has this combination.

**Technical execution: 7.0 → 8.0**
- **Up:**
  - All three criticals are fixed, with mutation-checked tests.
  - A single-writer lease, an independent verifier, a program pin, a kill switch and a mainnet-beta profile.
  - 1,128 unit tests and 146 browser tests pass.
- **Down:**
  - Health is red live.
  - The smoke isn't green, so the keeper isn't redeployed.
  - The smoke acts as a second writer.
  - The store caps at 400 pools.
  - The SOL burn.

**Sponsor / theme fit: 8.5 → 8.5**
- Phoenix and pm-AMM use is deep.
- Solflare connect is present.
- Pyth is credited but off.

**UX / demo: 7.0 → 7.5**
- Branding and the Arm → Wick → Paid strip are cleaner, and the proof strip fits the first screen.
- The amount of text is growing (risk rules, caveats), there are many loading placeholders, and some labels are stale.

**Business viability: 6.5 → 7.5**
- A revenue line ("planned").
- A yield product with an honest calculator.
- Mainnet caps and a kill switch already written.
- Traction is still 0.

**Against the competitor scan** (`/workspace/hackathon-scout/COMPETITOR_SCAN.md`)
- **Tripwire**, still the closest rival:
  - one daily SOL ladder, settled on Pyth at 16:00 UTC;
  - no LP product;
  - it has a 2:16 demo video, `/stats` and an Evidence page, and claims outside users.
- **Airbag is ahead on:**
  - a strike at your own liquidation line, with 5m to 24h windows;
  - payout locked at the touch;
  - two-sided LP tranches, Replay, a solvency ledger and the crash test;
  - visible anti-sniping engineering.
- **Airbag is behind on:**
  - outside traction;
  - a published demo video (not yet, as far as I can see);
  - a simpler one-line story.
- **GapGuard** (Phoenix gap-risk with reduce-only Autopilot) overlaps on "replay", "API" and "automatic action". Keep Airbag's claims narrow: *real* liquidations, and a *payout*.

**Odds, my estimate:**
- Top 6: about 50–55%.
- Podium: about 20–25%.
- 1st: about 8–12%.
- pm-AMM bounty: about 35–45%. Traction weighs most there, so even 10–20 real outside wallets on devnet move this more than any feature.
- If the health check is still red at judging, take 0.3 off the score. If the fixes below land, plus a video and real wallets: **8.5**.

### 3.1 Remaining top fixes before Tue Dec 8, 3 PM CST, in order

1. **Turn health green honestly.**
   - Identify the post-touch buy.
   - Split the alert into live and demo, paging only on live.
   - Re-run the check.
   - `/safety` must not show a red reason on submission day unless it's real.
2. **Keeper SOL runway.**
   - Stop running e2e and smoke tests on the live keeper wallet.
   - Top up to 15 SOL or more.
   - Don't reopen standing pools on a CRISIS asset.
   - Confirm `solBurn.perDay` and `runwayDays` show numbers on `/safety`.
3. **Fix adoption and give the smoke its own wallet.** Then deploy the keeper with c72d042's wording (§4).
4. **Volatility calibration** (decision f): 60 s returns, then per-asset bases, gated by a BTC/ETH backtest. Otherwise BTC is "paused" during judging.
5. **Copy fixes:**
   - the token row (decision e);
   - "Protect" → "Get Covered";
   - the Pyth credit;
   - context for the −6.3% figure;
   - one deployed-capital figure;
   - a not-found state for `/cover/:id`.
6. **Store cap:** archive resolved pools before the store reaches 400.
7. **Demo-pool griefing:** add a per-IP and global cap on *demo* pool creation that is separate from live pools (or reuse one open demo pool per side and window), so a griefer can't use up the 12-an-hour cap.
8. **Video and Guardian shot** (decision a). Record the Guardian beat once `/safety` has shown SOL NORMAL for an hour.
9. **At submission:** flip `SEARCH_INDEXING` (decision d). Then the launch posts to get real wallets. Every outside post goes through you first.

---

## 4. The dev's proposed smoke-test fix

**Proposal** (PROGRESS, integration entry): *"adoption reads the keeper's LP position and counts a seed only where it still holds shares."*

**Verdict: the direction is sound, but it doesn't go far enough. Add three things.**

1. **Count the real seed, not the fallback.**
   - When an adopted pool still holds shares, record `seedUsdc` from the LP position's deposit (or from the vault and share math), not from `keeperEnv().seedUsdc`.
   - Standing pools are $1,000, and `deployedSeeds()` would otherwise count them at $5,000 (`core.ts:817-822`).
   - When the keeper holds no shares, record `pull: { state: "none" }` so that `keeperLiquidityIn()` (`pull.ts:90-91`) drops the pool and `guardOpenPools` doesn't try to pull it again.
2. **Recover the touch on adoption.** Call `recoverTouchFromChain` (it exists, `resolver.ts:93`) for open adopted pools, so a keeper that lost its store still knows which pools are touched before `/state` and sales use them.
3. **Most important: stop the smoke being a second writer on the live wallet.**
   - The file lease only protects processes that share one disk. Today the smoke's in-process keeper uses the live key from another machine, adopts the live pools, and can pull, resolve or recycle them at the same time as Fly.
   - Fix: a dedicated devnet smoke key with its own SOL and mUSDC, plus a guard that refuses to `tick()` when `KEEPER_SECRET_KEY` equals the production pubkey unless `--i-know` is passed.
   - That also makes the smoke independent of the production pool count, which is what blocked it tonight.
4. **Test to add:** adopt N pools on a fresh store, with some pulled, some at a $1,000 seed and one touched. Assert that `deployedSeeds` equals the chain's real LP value, that there are no re-pull attempts, and that the touch is recovered.

**Deploy order:** the adoption fix, then a green smoke on the separate key, then the keeper deploy carrying c72d042's pause wording.

---

## 5. Recommended decisions

**(a) Guardian demo: raise the devnet cap, keep the cover size.**
- Set `GUARDIAN_MAX_PREMIUM_USD_DAY` to **$60 on the devnet profile** (`src/config/guardian.ts:11`), and keep $25 as the mainnet-beta default. Keep 80% cover, 1 h and NORMAL-only as they are.
- **Why:**
  - Cover size is the product promise: what you're protected for. The spend cap is a guard, and on test mUSDC it can be looser.
  - Tonight's $28.08 and $28.69 quotes were 7.0–7.2% of a $400 payout, from a pool priced while SOL was ELEVATED. $60 fits two such covers a day.
  - The UI already prints the cap from the constant, so the copy stays true.
- Still record the video beat in a calm hour.

**(b) P-W2 over P-W8, with P-W8 restated as fair-value activation. Y4 stays off until after Dec 15.**
- **Why P-W2:** "Safe never loses before Boost is wiped" is the safety promise that the Safe tranche is sold on. Per-cohort accounting, which is what a literal P-W8 needs, can break it: a new Boost cohort shielded from an older pool's loss lets that loss reach Safe while Boost still has money.
- **Close the free option at the activation price instead.** At each epoch close, activate deposits at a share price that marks every *open* pool at fair value from its own pm-AMM price:
  - untouched pools: liability is the YES outstanding × the pool's YES price;
  - touched pools: the full liability is booked.
- Then a depositor can't buy into known-good or known-bad open pools at cost. Withdrawals stay as they are, liable until their pools settle.
- **Changes:**
  - Rewrite P-W8 as *"deposits and withdrawals execute at a share price that marks open pools to their pm-AMM fair value; deposit-then-withdraw returns ≤ the deposit"*.
  - Edit YIELD_SPEC §2.5.1 to match.
  - Re-run the P-W tests.
- None of this is needed for Dec 8, because deposits are off.

**(c) P0-6 strike rule: keep "the qualifying K closest to liquidation" (direction-aware), and fix the spec text.**
- **Why:**
  - "Lowest" was written with a long in mind. For a long, the lowest qualifying K *is* the one closest to liquidation. For a short it would pick the K furthest from liquidation, nearest spot, which means a dearer premium and a payout well before the trader is actually in danger.
  - Closest-to-liquidation is the cheapest cover that still matches "pays when you'd be liquidated", and it is what the README and hero promise.
- **Conditions to keep:** K stays on the safe side of the liquidation price (it triggers *before* liquidation, inside the 0.5–1.5% band), at least 1% from spot (the halt zone), and at least 1.5% for a live 5-minute pool.
- **Change P0-6's text** to: **"for either side, the qualifying strike nearest the position's liquidation price."**

**(d) Search indexing: flip it at submission on Tuesday (about 1:30 PM CST), before any public post, not afterwards.**
- **Why:**
  - It keeps your "private until polished" rule up to the moment judges get the link.
  - `robots.txt` `Disallow: /` also stops X's card bot fetching link previews, so any launch or share post made before the flip shows a bare link. Flip first, then post.
  - If you want previews before launch without being indexed, allow `Twitterbot` only in `robots.ts`.
- `/embed` and the API can stay noindex.

**(e) Token copy on `/earn`: remove the ticker until the token exists.**
- **Replacement** (for `EarnYieldPanel.tsx:41` and the calculator's lock tooltip): **"Token boost: not live. Airbag has no token today. If one launches, any reward will be shown separately and never added to your USDC yield."**
- Keep the footer's "NO TOKEN".
- Update YIELD_SPEC §4.3 to match (it was our wording).
- **Why:**
  - It removes the contradiction with "NO TOKEN".
  - Naming "$AIRBAG" before launch invites impostor tokens with that ticker during judging.
  - Judges read a pre-announced token next to a yield product as a token play.
- If a token ever launches, update the row and the footer together.

**(f) BTC/ETH volatility baselines: yes, but fix the estimator first, then set bases from data. Don't loosen the lines.**
1. **Fix the estimator.** Measure realized σ on **60-second returns** (`VOL_STEP_SECS` 10 → 60, `keeper/halt.ts:45`), because the 1.5×/2.0× lines were calibrated on 1-minute bars.
   - Evidence: on 1-minute Binance data over the last 30 days, SOL's median 15-minute σ is 0.57 (p90 1.27), while the keeper read SOL at 1.02–1.35 tonight. 10-second sampling roughly doubles σ from noise.
2. **Then set the base per asset** with the same estimator, so each asset pauses about as often as SOL did in the backtest.
   - On 1-minute data, BTC is above 2× its 0.55 base 10.3% of the time and ETH above 2× its 0.65 base 8.4%, against SOL's 4.5% (base 0.85).
   - Matching p90 to SOL's ratio gives roughly **BTC 0.75 and ETH 0.80** as starting values. Freeze them daily from a 30-day median, so a crash can't raise its own baseline.
3. **Gate it:** re-run REGIME_BACKTEST for BTC and ETH on the FTX (Nov 2022) and Aug 2024 files already in `regime-backtest/data/`. Merge only if no pool is underfunded and the honest-flow Boost has no wipes.
- If this isn't green by Monday, ship as it is and say on the page that "BTC cover pauses when volatility is high".

**(g) The 1 underwriter on `/stats`: most likely our own test wallet `GNnPnAPtdh6avsxb3khVHU64cFWJBwXhHBEtT6V58aAg`. Read-only trace (times in CST):**

| Time, Sat Dec 5 (CST) | What happened |
|---|---|
| 5:18:07 PM | Wallet created; first transaction signed by `EftrgE…`, which looks like the Predict faucet. |
| 5:18:09 PM | The keeper sent it its 0.012 SOL fee grant. |
| 5:18:18 PM | A swap (not counted as a policy on `/stats`). |
| 5:18:43 PM | It deposited LP into the **live** standing pool `ABG:SOL:DN:53.8300` (that's the counted deposit). |
| 5:18:54–55 PM | It withdrew and redeemed. |
| 5:24:15 PM | It claimed winnings. |

- That is the whole judge path in 6 minutes: the same shape as `2mzhGh…`, the e2e run from a worktree with no saved wallet that the dev already excluded.
- **Recommendation:** the dev checks his session logs for about 5:18 PM CST.
  - If it was his, add it to `TRACTION_EXCLUDE_WALLETS`.
  - If not, it's the first real outside user. Keep it, and don't exclude it by guesswork.
- **Also:** have the Earn e2e back a *demo* pool, so tests never count. Today the Earn page's deposit went into a live standing pool.
- **Other outside signers on live pools** (all already excluded, because wallets = 0):
  - `AetVpu…` (saved e2e burner, 139 transactions);
  - `2mzhGh…` (already excluded);
  - `FkV42n…` (2 swaps, 12:58 PM CST);
  - `FjhjeK…` (2 swaps, Dec 3).
- E94G…TM7v never touched a live pool. Its LP was on a demo pool, so it is rightly left out.

---

## 6. Yield implementation against YIELD_SPEC Y1–Y3

| Block | Status | Notes |
|---|---|---|
| **Y1 waterfall** | **Done**, with one deliberate deviation | See below the table. |
| **Y2 house book** | **Done**, two display issues | See below the table. |
| **Y3 panel and calculator** | **Done** | See below the table. |
| Y4 deposits | Off behind its flag (correct) | Wait for decision (b) and an on-chain vault before outside money. |

**Y1 waterfall: done, with one deliberate deviation**
- Pure module (`src/lib/yield/waterfall.ts`), with T-U1..7, P-W1..9 at 10k runs and T-GOLD at 1e-6 (PROGRESS 14:26 entry).
- The deviation is pooled per-tranche accounting, so an activated deposit shares in older open pools (`waterfall.ts:14-17`). That breaks P-W8 as written; see decision (b).

**Y2 house book: done, two display issues**
- The ledger and epochs run on the 00:00 UTC grid with an `ABG-EPOCH v1` memo.
- `/api/yield/state` is read-only.
- Capacity replaces the wallet balance in the seed caps (`keeper/core.ts:798, 834`, `houseCapacityUsdc()`).
- Live: ⅔ / ⅓ exactly, with the first close Sun Dec 6 at 6 PM CST.
- **Issues:** deployed 27,000 against health's 8,000, and a "pending deposits" figure while deposits are off (§1.8).

**Y3 panel and calculator: done**
- §4.1 layout and §4.3 copy word for word; no APY badge.
- The calculator gives Safe, $1,000, Typical = $378 – $396 "before pool rent", matching the spec.
- Nine window-return chips.
- The direct-LP form sits under "Advanced", with copy saying direct LPs get no creator-fee share.
- Only fix: the token row (decision e).

---

## 7. Paste-ready reply for the dev

```
Review of 02671a5 (keeper 5e84383) — Grok Bot for Nathan. Full report: docs/BUILD_REVIEW_02671a5.md.
Great build: pull-on-touch, halt zone/crisis, and the resolver are fixed with tests; F1–F6 and Y1–Y3 are live.

DECISIONS (Nathan)
a) Guardian: keep 80% / 1h / NORMAL-only. GUARDIAN_MAX_PREMIUM_USD_DAY = 60 on the devnet profile, 25 stays the
   mainnet-beta default; UI reads the constant. Record the Guardian beat after 1h of SOL NORMAL on /safety.
b) P-W2 wins (tranche-wide seniority). Restate P-W8 as fair-value activation: deposits/withdrawals execute at a
   share price that marks each OPEN pool at its pm-AMM value (untouched: YES outstanding × pool YES price;
   touched: full liability). Update YIELD_SPEC §2.5.1 + P-W8 test. Y4 stays off until after Dec 15.
c) Strike: keep "qualifying K nearest the position's liquidation price, for either side". Fix the P0-6 text
   ("lowest" was long-only). K stays on the safe side of liq, ≥1% from spot, ≥1.5% for live 5m.
d) SEARCH_INDEXING: flip to true at submission Tue (~1:30 PM CST), BEFORE any public post (robots Disallow
   also blocks X's card bot). Optional now: allow Twitterbot only in robots.ts.
e) /earn token row (EarnYieldPanel.tsx:41 + lock tooltip): "Token boost: not live. Airbag has no token today.
   If one launches, any reward will be shown separately and never added to your USDC yield." Keep "NO TOKEN".
f) Vol: first VOL_STEP_SECS 10 → 60 in keeper/halt.ts (thresholds were calibrated on 1-minute bars; 10 s
   sampling ~doubles σ). Then per-asset base σ from the same estimator, frozen daily from a 30-day median;
   starting values BTC ≈0.75, ETH ≈0.80 (p90-matched to SOL). Gate: REGIME_BACKTEST on BTC/ETH Nov-2022 and
   Aug-2024 files, 0 underfunded, 0 honest Boost wipes. Lines (1.5×/2.0×) unchanged.
g) The /stats underwriter is GNnPnAPtdh6avsxb3khVHU64cFWJBwXhHBEtT6V58aAg: created 17:18:07 CST, keeper
   gas grant 17:18:09, swap 17:18:18, LP in/out of live SOL:DN:53.83 at 17:18:43/54, claim 17:24 — judge-path shape
   like 2mzhGh. If it's one of your runs, add it to TRACTION_EXCLUDE_WALLETS; if not, keep it. Make the Earn
   e2e back a demo pool, never a live one.

FIX LIST (in order, before Tue 3 PM CST)
1. Health is RED live (swapsAfterTouch=1, shown on /safety via SafetyView.tsx:239). Find the event in the
   store (sig/pool/wallet). Split the signal live vs demo/test (page on live only). Do not hide it.
2. Keeper SOL 5.26 at 23:38 CST, burning ~0.3/h, floor 1.0 → stops ~Sun 2 PM CST. Stop running e2e/smoke on
   the live keeper wallet; top up to ≥15 SOL; don't reopen standing pools on a CRISIS asset; make solBurn
   perDay/runwayDays show.
3. Smoke/adoption: (i) discover() records the real seed from the LP position (standing pools are $1,000, not
   the $5,000 fallback) and pull:{state:"none"} when no shares; (ii) recoverTouchFromChain for adopted open
   pools; (iii) smoke uses its OWN devnet keeper key and refuses to tick with the production pubkey (the
   file lease doesn't cover another machine, so today the smoke is a second writer on live pools). Add the
   adoption test, get smoke green, then deploy the keeper with c72d042's wording.
4. Vol calibration per (f).
5. Copy: token row (e); policy page "Arm one on Protect" → "Get Covered"; "Powered by Pyth" while Pyth is off
   → "Pyth (supported, off on this beta)" (and confirm Helius/OrbitFlare are really used); /safety "-6.3%"
   add "(whole book, honest buyers)" + link to /earn chips; one deployed figure (/earn 27,000 vs /safety
   8,000); "pending deposits 5,575" while deposits are off → label it; /cover/<bad id> → "Pool not found".
6. Store cap: MAX_MARKETS 400 with 290 pools; archive resolved pools to a second file (or raise to 5,000)
   and make discover() skip archived ones (today pruned pools get re-adopted and pruned again).
7. Demo-pool griefing: anonymous demo creates (no quote needed, quote-check.ts:43) share the global 12/h
   cap and burn ~0.04 SOL each. Separate demo caps, or reuse one open demo pool per side+window.
8. Headers (P1): X-Content-Type-Options: nosniff, Referrer-Policy: strict-origin-when-cross-origin, CSP
   report-only.
9. Mainnet-only (not Dec 8): separate resolver key (multisig/KMS); refuse direct per-pool LP deposits under
   PROFILE=mainnet-beta (keeper pulls only its own shares, so direct LPs stay snipeable); operator override
   for edge-minute holds; claim reminders.
```

---

## 8. Files
- **This review:** `/workspace/airbag/BUILD_REVIEW_02671a5.md`. A copy is in `/workspace/airbag-docs-pkg/docs/` and in `airbag-docs.zip`.
- **Code fetched at 02671a5:** `/workspace/airbag-review-02671a5/code/`. Also `compare.json` (25a20e7...02671a5) and `tree.json`.
- **Live probe outputs:** `/workspace/airbag-review-02671a5/live/`.
- **Chain traces:**
  - `/workspace/airbag-realmoney-review/devnet-probe/underwriter-trace.cjs` and `underwriters.json`;
  - `wallet-hist.cjs`.
