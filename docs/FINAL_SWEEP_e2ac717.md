> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag final sweep: main `e2ac717` (live site and keeper `0.1.0+e2ac717`)

Written Sun 6 Dec 2026, 6:58–7:15 AM CST, by Grok Bot for Nathan. **Read-only.** I sent no keeper-spending call, ran no load test and signed nothing with a keeper key. The only POST my headless browser made was the site's own page-load quote lookup (`findOnly: true`, which spends nothing) and the burner faucet call Predict's kit makes on every visit.

**What I checked**
- **Code:** the diff `02671a5 → e2ac717` (24 commits, 199 files) through the GitHub API, plus full files at `e2ac717` for `keeper/health.ts`, `keeper/standing.ts`, `keeper/core.ts`, `keeper/limits.ts`, `src/app/safety/SafetyView.tsx`, `src/lib/safety/runway.ts` and `README.md`. Local copy: `/workspace/airbag-sweep/code/`, with patches in `/workspace/airbag-sweep/patches/` and `compare.json`.
- **`f9fa3f6` ("pulled" on /safety) is not pushed.** `main` is `e2ac717`, so it isn't reviewed here. The live /safety still says "unavailable" in Premiums in.
- **Live walk:** a headless Chrome on the box at 1280×800 and at 390×844 (iPhone UA, DPR 2). I covered `/`, `/earn`, `/stats`, `/safety`, `/replay` (with a sample trader clicked), `/embed/docs`, `/cover/<live pool>`, `/cover/xyz`, `/cover/<valid address, no pool>` and a random 404, plus every GET API. Screenshots are in `/workspace/airbag-sweep/shots/` (45 files) and page text in `/workspace/airbag-sweep/live/`.
- **Timing:** the whole walk ran **during this morning's CRISIS** (SOL, BTC and ETH all paused), so it is exactly what a judge sees in a crisis.
- **Hackathon page:** re-fetched at 7:05 AM CST, showing 1,653 registered and 247 submissions. I also re-read Tripwire's live `/stats`.

---

## 0. Bottom line

- **Score: 8.1 / 10 on a calm day. About 7.6 if a judge lands mid-crisis, as they would have at 7 AM today.** It was 8.0 at `02671a5`.
  - The review fixes landed cleanly:
    - the health split;
    - adoption with the real seed;
    - the store archive;
    - 1-minute σ;
    - separate sandbox caps;
    - security headers (verified live: `nosniff`, `Referrer-Policy`, report-only CSP);
    - the "Pool not found" page;
    - honest copy.
  - Tests are 1,218 of 1,218 unit and 146 of 146 browser, and the smoke is green.
- **The three things now holding the score down:**
  1. **A crisis makes the site look broken.**
     - Health goes RED with HTTP 503. Its reason is "No standing pool is open." (`keeper/health.ts:193`), and that is the keeper's own deliberate 2-hour standing hold (`keeper/standing.ts:75`), not a fault.
     - Even the sandbox demo is blocked (`keeper/core.ts:896, 1059-1063`), so "Try it now — no wallet needed" dead-ends at a disabled Activate button.
     - /safety shows a ledger of twelve $0.00 rows.
     - **Section 3 has the fix: the judge-proof path.**
  2. **The keeper's SOL runs out around submission time.**
     - /safety itself shows **"Runway 2.6 days · 5.313 SOL/day over 11.7 h"**: 13.79 SOL at 7:08 AM CST, against a 1.0 SOL floor.
     - At that pace new pools stop **around Tue Dec 8, 4–6 PM CST**, before judging even starts.
     - The dev's e2e burner `AetV…agW1` was still trading on the live keeper at 6:25–6:46 AM CST today.
  3. **Submission blockers, outside the code:**
     - the **repo is private** (GitHub API 404 when signed out; the bounty requires "a public repo and a short demo");
     - **no demo video** yet;
     - **0 outside users**. Tripwire shows 3 traders, $129 of premiums and a real $286.99 claimed payout, and traction is the biggest weight for the pm-AMM bounty.
- **If the section 3 judge-proof path, the runway fix, a public repo, the video and 10+ real outside wallets all land: about 8.6–8.8.** That is a podium contender on the main track and the favourite for the bounty.

---

## 1. Re-verification of every open item (BUILD_REVIEW_02671a5 §7 and the critical/high list)

| # | Item | Status at `e2ac717` | Evidence |
|---|---|---|---|
| C1.1 | Pull on touch | **Fixed** (unchanged) | `keeper/pull.ts`. Live: every touched pool shows "LP liquidity pulled" and `unpulledTouchedPools: 0`. |
| C1.2 | Halt zone, crisis pull, minimum price | **Fixed and proven live** | At 6:30 AM CST the keeper pulled all open pools within about 30 s (events: `lp-withdraw` from 6:31 to 6:32 AM CST). |
| C1.3 | Resolver exact window and retries | **Fixed** | `keeper/resolver.ts` (+8/−2 this diff). Live `overdueResolves: 0`; verifier checked 4 with 0 mismatches. |
| C1.4 | Demo pools isolated | **Fixed for real money; partial on devnet** | Unchanged. Sandbox caps are new (see FIX-7). |
| C1.5 | Pyth staleness | **Fixed** (Pyth is off) | `src/lib/engine/barrier.ts` +12/−1. Live `pyth:false`. |
| C1.6 | Key separation | **Open** (blocks mainnet, not Dec 8) | One `KEEPER_SECRET_KEY`. |
| C1.7 | Auto-claim / claim reminder | **Open** | No claim reminder or sweep in this diff. |
| H | `/api/cover/market` and `/api/cover/gas` | **Better** | Sandbox caps are separate: 3/min and 6/h per IP, 3/min and 10/h overall, 6 open at most (`keeper/limits.ts:60, 194-199`, README). Live caps are unchanged. |
| H | Headers | **Fixed** | `src/config/headers.ts`, `next.config.ts`. Verified live on `/`. |
| FIX-1 | Health red from `swapsAfterTouch=1` | **Fixed** | `classifySwapsAfterTouch` (`keeper/health.ts:299-330`). Live `swapsAfterTouch:0`, `swapsAfterTouchDemoOrTest:1`. /safety row: "0 by outside wallets on live pools · 1 on sandbox pools or by our test wallets (information)". **But health is red again for a new reason** (B1). |
| FIX-2 | Keeper SOL runway | **Partial and still the top ops risk** | Topped up to 15.07 at 12:09 AM CST; 2-hour standing hold after a crisis (`keeper/standing.ts:75`); early runway shown. **Burn is still 5.3 SOL/day.** `runwayDays` counts to 0, not to the 1.0 floor (`src/lib/safety/runway.ts:66-70`). See B2. |
| FIX-3 | Smoke as second writer, adopted-seed miscount | **Fixed** | `keeper/adopt.ts` (new), `keeper/scope.ts` (`keepToOwnPools`), a6476f5, c6095b3. Smoke green at 0107531. It deliberately keeps the production key, as Nathan chose. |
| FIX-4 | Vol calibration | **Step 1 done, step 2 pending data** | `VOL_STEP_SECS = 60` with whole-minute closes (`keeper/halt.ts`, b862cfb). Bases are unchanged: `DEFAULT_VOL = {SOL 0.85, BTC 0.55, ETH 0.65}` (`src/lib/engine/barrier.ts:18`). `scripts/vol-calibration.ts` is ready. **Nathan said yes to the download.** The acceptance check is in §6. |
| FIX-5 | Copy (token, Pyth, −6.3%, one deployed figure, pending deposits, Pool not found) | **Fixed** | faf4b92, d5d4b8c. Verified live: "Token boost: not live…", "Pyth (supported, off on this beta)", "(whole book, honest buyers)" linking `/earn#window-returns`, `pendingTopUpsUsdc`, "Pool not found" on both bad-id paths. |
| FIX-6 | Store cap of 400 | **Fixed** | Archived to `<store>.archive.json` (`keeper/store.ts` +97, `tests/store-archive.test.ts`). |
| FIX-7 | Demo-pool griefing | **Fixed for lockout; not for SOL burn** | Separate caps (e29bcdc). There is still no "reuse one open sandbox pool per side and window", so each visitor's demo opens a new pool at about 0.04 SOL (B2). |
| FIX-8 | Headers | **Fixed** | See H above. |
| FIX-9 | Mainnet-only items | **Open** (expected) | Separate resolver key, no direct-LP deposits under mainnet-beta, edge-minute override, claim reminders. |
| (a) | Guardian $60 devnet cap | **Done** | Live copy reads "≤ $60 of premium a day". `src/config/guardian.ts`. |
| (b) | P-W2 | **Spec only** (correct) | Y4 is off. |
| (c) | Strike nearest the liquidation price, both sides | **Done** | `tests/strikes.test.ts` +11. |
| (d) | Search indexing at submission | **Pending Tue** | `robots.txt` is `Disallow: /` and `/sitemap.xml` is 404 (P2-5). |
| (e) | Token text | **Done** | Live. |
| (f) | Vol | See FIX-4. | |
| (g) | /stats underwriter `GNnP…` | **Kept, with evidence** | /stats shows "UNDERWRITERS 1" next to "UNIQUE WALLETS 0" (P2-4 copy). |

---

## 2. Ranked bug and polish list

Severity: **P0** costs the prize or breaks the demo for a judge; **P1** is judge-visible and hurts the score; **P2** is polish.

### P0

**B1. A crisis turns health RED (HTTP 503) through the keeper's own standing hold.**
- **Evidence:**
  - At 6:59 and 7:08 AM CST, `/api/health` returned 503 `status:"red"` with `haltReason:"No standing pool is open."` and `standing:{wanted:6, filled:0}`.
  - That alert is `page()` at `keeper/health.ts:193`.
  - Standing slots stay empty during a CRISIS and for 2 h after the last crisis pull (`keeper/core.ts:470-472`, `keeper/standing.ts:75` `STANDING_CRISIS_HOLD_SECS = 2*3600`).
  - So after every crisis, health stays red for about 2 hours *after the market is calm*, and /safety prints it as "Halt reason: No standing pool is open." Judges and uptime checks read that as "down".
- **Fix:**
  - `standingStatus()` (`keeper/standing.ts`) also returns `heldEmpty`, the empty wanted slots whose asset is `blocked`, and `heldUntil` (max `crisisHoldUntil`).
  - In `healthOf`, when `filled === 0` and every empty slot is held, raise `warn("standing", "Standing pools are closed on SOL, BTC, ETH by the crisis rule until ~HH:MM CST (by design).")` instead of `page`.
  - Keep `page` when slots are empty for any other reason.
  - Add a top-level `mode: "normal" | "safety-pause"`, set when the only non-info alerts are `regime` and held `standing`.
  - The site renders safety-pause as a calm amber "SAFETY PAUSE" badge, never red. `/api/health` returns 200 in that mode (503 only for red).
  - **Tests:** CRISIS on all three assets with 0 open standing pools gives amber and `mode:"safety-pause"`. Slots empty because SOL is low still pages (red). A held-slot timeout past `heldUntil` with still 0 filled pages.

**B2. The keeper's SOL runs out around submission.**
- **Evidence:**
  - /safety: "Runway 2.6 days · 5.313 SOL/day over 11.7 h". `solBurn.perDay 5.33` (12 h, 37 samples).
  - Keeper SOL was 13.834 at 6:59 AM and 13.786 at 7:08 AM CST.
  - The floor is 1.0, so (13.79 − 1.0) / 5.33 ≈ 2.4 days, putting new pools at a stop around **Tue Dec 8, 4–6 PM CST**. Judging runs to Tue Dec 15, 3 PM CST.
  - `keeper/state` events show test burner `AetV…agW1` buying, selling and LP-ing on keeper pools from 6:25 to 6:46 AM CST today: e2e runs are still on the live keeper wallet.
  - `runwayDays` divides the full balance, not the balance above the floor (`src/lib/safety/runway.ts:66-70`), so the page overstates runway by about 0.2 day.
  - 0.048 SOL also left the keeper between 6:59 and 7:08 AM CST with no event listed. Worth tracing (resolve and recycle fees are about 0.000005 each).
- **Fix (in order):**
  1. From Mon Dec 7, 6 PM CST through Dec 15, run no e2e or smoke against the live keeper except one final pre-submission smoke. Run e2e against a local validator or a second devnet keeper. I know Nathan chose production for the *smoke*; this asks only that the e2e suite stop.
  2. **Reuse sandbox pools:** a demo request first joins any open, untouched `:D` pool for the same asset, side and window with at least 70% of its time left and a strike within ±0.5% of the requested line; only otherwise does it create one. That cuts judge-traffic burn about 5–10×.
  3. Count runway to the floor: `(sol − KEEPER_MIN_SOL) / perDay`. Raise a health `warn` under 5 days and a `page` under 2.
  4. Top the keeper up to **≥ 30 devnet SOL** by Mon evening (faucet.solana.com with GitHub, or ask @mathis_btc / the Predict team, as `hackathon.md` §2 says). Target a burn of ≤ 1.5 SOL/day during judging.
  5. Add a daily keeper-SOL line to PROGRESS through Dec 15.

**B3. During a crisis even the sandbox demo dead-ends.**
- **Evidence:**
  - Clicking "Try it now — no wallet needed" scrolls to the card with **Activate Airbag `disabled`**, on desktop and phone.
  - The page-load quote returns `{"ok":false,"code":"uninsurable","error":"New SOL cover is paused (market volatility): SOL volatility is 2.1x…"}` for `demo:true`.
  - The code blocks demo creates (`keeper/core.ts:896`) and demo sales (`:1059-1063`).
  - **Fix:** section 3, J3 and J4.

**B4. The repo is private, and the bounty requires a public repo.**
- **Evidence:** `GET api.github.com/repos/nsbirkes/AirBag` returns 404 when signed out, and `git clone` asks for credentials. The hackathon page says: "Eligibility … Working code with a public repo and a short demo."
- **Fix:**
  1. Run a secret scan over the **full history**: `gitleaks detect --log-opts="--all"` and `trufflehog git file://. --only-verified`. Confirm no `KEEPER_SECRET_KEY`, `PROXY_SECRET`, Fly or Vercel tokens, burner keys or `.env*` was ever committed. Rotate anything found *before* flipping.
  2. Make the repo public Tue around 1 PM CST, together with SEARCH_INDEXING.
  3. Set `NEXT_PUBLIC_SOURCE_URL` so the footer shows "SOURCE ON GITHUB ↗" (README:424).
  - This is Nathan's call; it needs his OK.

**B5. No demo video, and no judge walkthrough.** The parent's video and tour work covers this. The README needs a "▶ Watch the 2-min demo" link at the top, and the submission needs the video link.

### P1

**B6. A faucet rate limit leaves judges with a 0-balance wallet.**
- **Evidence:**
  - After a few fresh browser contexts from one IP, the page's `POST pm-amm-devnet.vercel.app/api/faucet` returns **429**. The wallet pill shows a red dot and "0.00 mUSDC" (`shots/phone_try_it_now_crisis.png`), and the console logs a 429 error.
  - The README tells judges to use "a fresh private window", which mints a new burner each time.
  - Judges in one office share an IP.
- **Fix:**
  - On a 429, show "Test funds are rate-limited by Predict's faucet. [Get test funds from Airbag]".
  - That button calls a new keeper route that transfers 250 mUSDC from the keeper (it holds about $75k mUSDC) plus the existing gas grant. Cap it at 1 per wallet, 20 an hour and 0.1 SOL a day, enforced through `keeper/gas.ts` style buckets.
  - Retry Predict's faucet after the `retry-after` header.
  - Show no red dot for a wallet that is simply waiting.

**B7. /safety in a crisis is twelve rows of $0.00 under a green FULLY BACKED.**
- **Evidence:** live, all 12 open pools show "LP liquidity pulled", Backing $0.00, Owed $0.00, LP seed $0.00, Premiums in "unavailable" (`f9fa3f6` fixes the word but isn't pushed), and "touched · settles YES" in red on pools nobody holds.
- **Fix:**
  - When every open pool is pulled and owed is 0, show a one-line summary above the table: "All 12 open pools are paused: the keeper withdrew its liquidity in the 6:30 AM CST crisis pull. No cover is outstanding, so $0 owed is correct."
  - Render "touched · settles YES (no cover held)" in ink, not red, when owed is 0.
  - Push `f9fa3f6`.
  - Add the crisis log (J5).

**B8. "Pays minutes after the wick, not tomorrow" overstates the timing for 1-hour and 24-hour windows.**
- **Evidence:** the home Arm→Wick→Paid strip, with the subline "Cash is claimable at expiry, from 5 minutes." The README and the policy page both say "Payout locks in on touch, claimable at settlement." A 24-hour cover pays up to 24 h after the wick.
- **Fix:** change it to "Payout locks the second it's touched. Cash at expiry, from 5 minutes." It stays a differentiator against Tripwire's 16:00 UTC daily settle without overstating.
- *Optional, high-value:* Cash-Out already exists, so add "or cash out now at the pool price" after a touch.

**B9. Replay frames cover as costly.**
- **Evidence:** the sample trader `HUBy…T1WU` shows "LOST −$125.73 · AIRBAG PAYS UP TO $125.73 · MODELLED COST rolling 1h ≈ $38.84 · single 24h ≈ $113.39".
- **Fix:** add a net line, "Net with rolling 1h cover: +$86.89 vs no cover (modelled)". Lead with the 1-hour figure and put the 24-hour one second. That matches the earlier finding that 24-hour cover costs about 90% of the payout.

**B10. The /earn disclaimer date range contradicts its own chips.** The disclaimer says "Backtest estimate on real SOL prices (2023–2026)…" (`src/components/EarnYieldPanel.tsx`, EARN_COPY, also pinned in `e2e/earn-yield.spec.ts`). The chips include **FTX Nov 2022** and the calculator's worst case cites it. Change the copy to "(Nov 2022 – Dec 2026)".

**B11. Seed copy disagrees.** Risk Rules on `/` says "SEED PER POOL $5,000 mUSDC", but standing pools are $1,000 (PROGRESS, a6476f5). Change it to "$5,000 per visitor pool · $1,000 per standing pool", or read both from config.

**B12. The 404 page is Next's unbranded default.** `/nope`, `/proof` and `/guide` show black-on-white "404 | This page could not be found." (`shots/desk__nope.png`). Add `src/app/not-found.tsx` reusing `PoolNotFound` styling with links to Get Covered, Earn Yield, Safety and Replay.

### P2

1. **The policy page shows times without a zone or date.** "Will SOL touch $53.83 before 16:37:45?" Use "before 4:37 PM CST, Dec 6", matching /safety, which already says "ends 4:37 PM CST".
2. **Halt-reason wording on /safety.** "Halt reason: No standing pool is open." should come from J1's calm copy.
3. **The faucet call fires on every page**, including /replay, /stats and /safety. Fund lazily on the first tap of Try it now or Get Covered. That saves Predict's faucet and avoids 429s for readers who never trade.
4. **"UNDERWRITERS 1" next to "UNIQUE WALLETS (DEVNET) 0" reads as a contradiction.** Rename to "UNIQUE COVER BUYERS" and "UNDERWRITER WALLETS", or show "1 wallet (underwriting)" in the header.
5. **At indexing flip (Tue around 1:30 PM CST):** add `src/app/sitemap.ts` (`/sitemap.xml` is 404 today). Optionally allow `Twitterbot` in `robots.ts` now so X cards render for private shares.
6. **The phone header has no Solflare connect.** The wallet pill only, which is fine. Make sure the pill's menu offers "Connect Solflare" (judges are Solflare).
7. **The home page is long** (4,812 px desktop, 8,991 px phone). Add a sticky "Jump to: Cover · Replay · Safety · Earn" chip row on phone.
8. **Keeper JSON endpoints** (`airbag-keeper.fly.dev/health`) are linked in the README. Fine, but they will show the same red until B1 lands.

No console errors on any main page at either size, no horizontal overflow at 390 px, and every internal link resolved: `/earn#window-returns` exists, and all `/cover/<pda>` and Solscan links are well-formed.

---

## 3. Judge-proof path for a crisis (paste-ready spec)

**Principle:** a crisis pause is the product working. Show it as the safety system doing its job, keep the full demo available in a clearly labelled sandbox, and never hide or fake the live state. No "demo calm" switch, no suppressed alerts.

**J1. Health semantics (keeper).** Do B1 exactly. The new `mode:"safety-pause"` gives amber and HTTP 200, and `haltReason` becomes:
> "Safety pause: new cover is paused on SOL, BTC, ETH because the market moved too fast. Open covers keep tracking and settle as usual. Standing pools reopen after a 2-hour cool-down (~HH:MM CST)."

Red stays for real faults: heartbeat, SOL floor, overdue resolve, an unpulled touch, a live post-touch buy, a verifier mismatch, a program change, the kill switch.

**J2. One calm banner on every page (site).** It replaces "COVER PAUSED — MARKET VOLATILITY" and the three raw lines.
- **Title:** "Circuit breaker on — Airbag's safety system is working"
- **Body:**
  > "{Asset} moved {5.4% in 60 min | volatility hit {2.1}× normal} at {6:30 AM CST}. Within {28} s the keeper withdrew its liquidity from {12} pools and paused new cover on {SOL, BTC, ETH}, so nobody can buy cover at a stale price. Covers already bought keep tracking and settle as usual. New cover resumes after 20 calm minutes{; earliest ~7:52 AM CST if it stays calm}."
- **Chips:** per asset, "SOL 1.7× · cooling", "BTC price move · cooling", "ETH 1.6× · cooling".
- **Buttons:** **[Try the full flow in the sandbox]** (J3), **[See what happened →]** (`/safety#crisis-log`, J5), **[Watch the 2-min demo]**.
- **Data:** keeper `/state` adds `crisis: { since, trigger, poolsPulled, pullLatencySecs, earliestResumeTs|null }` per asset. The pull timestamps are already in the store.
- **Style:** amber or neutral ink with a shield icon, never red.

**J3. The sandbox runs during a circuit breaker (devnet profile only).**
- **Keeper:** under `PROFILE=devnet` and `DEMO_IN_CRISIS=true`, `createPool` and the sale path skip `crisisBlock`/`regimeBlock` **only when `demo === true`**. The crisis pull (`keeper/pull.ts` crisis and volatility branches) skips `:D` pools.
- **Halt zone and last-minute rules stay.** The wick guard stays: only the requester holds YES (`keeper/wick-guard.ts`). The sandbox caps stay (6 open, 10/h).
- `PROFILE=mainnet-beta` already refuses `DEMO_SIM_ENABLED` (`keeper/profile.ts`), so this can never reach real money. Add a test that mainnet-beta still refuses it.
- **Card UI in a crisis:**
  - the demo side is enabled, badged "SANDBOX · runs during the circuit breaker · test mUSDC · simulated wick";
  - the quote line reads "Sandbox price (model, no live liquidity)";
  - live-position modes ("Try a real trader", "Paste Phoenix wallet") stay paused with the J2 message.
- **Traction:** none of this counts. Demo pools are already excluded, and the /stats rule text needs no change.
- **Fallback when sandbox caps are hit or keeper SOL is under the floor:** **Preview mode** with no transaction. It plays a recorded real cycle (the "Check one pool end to end" pool on /stats: create tx → touch memo → resolve tx → claim tx, all Solscan links) as a 4-step animation labelled "Recorded devnet cycle · not a live trade".

**J4. "What you'd pay" while paused (live positions).**
- In place of the empty quote, a greyed row: "Indicative when cover resumes: ~$X for $Y of cover ({window}) · model at today's volatility × 1.3 · not for sale".
- It is computed client-side from the same `seedPriceBps` / σ_eff the keeper publishes.
- The Activate button reads "Paused by circuit breaker", with a link to the sandbox.
- **Never show a number when σ_eff or the price is stale.** In that case show "Indicative price unavailable: the price feed is stale."

**J5. /safety turns the crisis into proof.**
- **A "Crisis log" section:** the last 5 crisis events, each with the time (CST), the trigger (move or volatility, with value), pools pulled, pull latency (first `lp-withdraw` minus detection), $ seed withdrawn, tx links for every pull, "new cover paused for N min", and "0 buys after touch on live pools".
- **Today's** 6:30 AM CST event is the first entry. Add the B7 summary line.
- **Headline badge in safety-pause:** "FULLY BACKED · SAFETY PAUSE".

**J6. Copy for judges** (README "Test it in 30 seconds", the submission text, and a small "Judging?" link in the footer):
> "If you see *Circuit breaker on*, the market is moving fast and Airbag has paused new cover on purpose: that's the safety system. Tap **Try the full flow in the sandbox** to run buy → wick → payout → claim on test funds, or open **/safety#crisis-log** to see the keeper pull its liquidity in seconds."

**J7. Video:** include a 6–8 s beat of today's pull ("BTC +5.4% in an hour: liquidity pulled from 12 pools in 30 s"). It is a feature, and no competitor can show it.

**Acceptance for J1–J6:**
- Replay today's CRISIS state in a fixture (all three assets CRISIS, 12 pulled pools, standing 0/6). Expect:
  - `/api/health` 200 amber, `mode:"safety-pause"`;
  - the banner shows the trigger and time;
  - the sandbox buy → sim wick → claim e2e passes on phone and desktop;
  - live Activate is disabled with the indicative row;
  - the /safety crisis log lists the pull with latency.
- The phone e2e that "waits for a price" gets a crisis variant that asserts the sandbox path instead, so CI no longer depends on the market (this is what blocked `f9fa3f6` this morning).

---

## 4. Hackathon completeness: main track and PREDICT pm-AMM bounty

Rules come from the live page (Dec 6, 7:05 AM CST).
- **Main track:** "could this be a real product… real user and problem, a working end-to-end demo, a reason it belongs on Solana, quality of execution".
- **Bounty:** "Working code with a public repo and a short demo". Criteria: **Traction (biggest weight)**, Why pm-AMM, Narrative, Depth of integration, Product today, Standalone potential.
- **Submit:** at least one link (GitHub, live demo or video); state what was built during the hackathon. Closes **Tue Dec 8, 3:00 PM CST**.

| Item | Status | Action |
|---|---|---|
| Live devnet URL with burner wallets | ✅ | Add the faucet fallback (B6). |
| Works end to end | ✅ calm / ❌ in a crisis | J1–J5. |
| **Public repo** | ❌ **private** | B4: secret scan, then flip public Tue around 1 PM CST. |
| **Short demo video** | ❌ | Parent's video task. Link it in the README top and the submission. |
| README: what it is, test in 30 s, why pm-AMM, safety, honest limits, run, license | ✅ | Add "▶ Demo video", the J6 judge note, and "Built from scratch during the hackathon (first commit Dec X)". |
| Why pm-AMM (vs order book, LMSR, CPMM, parimutuel) | ✅ README §"Why a pm-AMM", home "For nerds" | Add LMSR and parimutuel explicitly; the bounty names both. |
| Depth of integration | ✅ every cover is its own pm-AMM market (339 created, 327 settled) | Say "339 pm-AMM markets created, 327 resolved on-chain" in the submission. |
| **Traction** | ❌ **0 outside wallets, 0 swaps, $0 fees** (/stats) | See below. This is the single biggest bounty lever. |
| Narrative | ✅ "One tap and your liquidation pays you." | Add one line on why now: Phoenix liquidations in the last 24 h, 283 fills and $520K, live on the Wick Tape. |
| Standalone potential | ✅ yield tranches, mainnet profile, caps, kill switch | Mention MAINNET_READINESS tiers in the submission. |
| SEARCH_INDEXING, sitemap, OG | OG ✅ / indexing off / sitemap 404 | Flip at submission; add a sitemap. |
| Name collision (oxelmour "Airbag") | Mitigated by "Airbag for Phoenix" | Keep the full title everywhere. |

**Traction plan.** These need Nathan's approval; I sent and posted nothing.
- **Aim:** 10–25 real outside wallets each buying at least one live cover, ideally one real touch and claim, before Dec 8, 3 PM CST, and growing through Dec 15.
- **Route:** private invites (friends, Phoenix and Solana trader chats) with a short ask: "open the link, tap Try it now, then Get Covered on a real Phoenix position or the demo".
- **What counts:** live-pool buys by outside wallets. Sandbox buys don't count, by our own honest rule, so testers must use a live pool: "Try a real trader" or "Paste Phoenix wallet". Sandbox runs will not move /stats.
- **For comparison,** Tripwire's /stats shows 3 traders, $129.13 paid for cover, $286.99 claimed and a $1.70 fee. Even 5 real buyers puts Airbag level with them.
- **Before inviting,** fix B6 so testers don't hit the faucet 429.

**Competitor delta since Dec 5.**
- Tripwire added a "STRESS TEST · NOT DEMAND" section (2 testers, 11 buys, $834) and labels it honestly. It is still SOL-only on a daily 16:00 UTC ladder with no LP product.
- GapGuard was noted Dec 5. No new near-identical entrant was found in this pass. I did not re-run the full GitHub/X scan; submissions now stand at 247.

---

## 5. Judge-style re-score (Cole's six criteria, MOCK_JUDGING_REVIEW)

| Criterion | Sat AM | 02671a5 | **e2ac717 (calm)** | In a crisis today | Why |
|---|---|---|---|---|---|
| Real product / usability | 7.0 | 7.5 | **7.5** | 6.5 | Fixes are solid, but sandbox dead-ends in a crisis, the faucet 429 gives a 0 wallet, and traction is 0. |
| Innovation | 8.5 | 9.0 | **9.0** | 9.0 | Replay, tranches, pull-on-touch and the embed are unchanged and unmatched. |
| Technical execution | 7.0 | 8.0 | **8.5** | 8.0 | Health split, adoption from chain, archive, 1-minute σ, headers, smoke green, 1,218 unit and 146 e2e tests, and an automatic 30 s crisis pull proven live. Down: health semantics in a crisis, SOL burn. |
| Sponsor / theme fit | 8.5 | 8.5 | **8.5** | 8.5 | Phoenix and pm-AMM deep; Solflare present; Pyth honestly "off". |
| UX / demo | 7.0 | 7.5 | **7.5** | 6.5 | Clean at both sizes with no console errors. Down: red health, a $0 ledger, a disabled CTA in a crisis, an unbranded 404, long pages. |
| Business viability | 6.5 | 7.5 | **7.5** | 7.5 | Unchanged. Traction is still 0. |
| **Average** | **7.3** | **8.0** | **8.1** | **7.7** | |

**What moves it up:**
- J1–J5 brings crisis-state UX and usability to about 7.5–8.0.
- B2 removes the risk of dying mid-judging.
- A public repo plus the video is eligibility, so a precondition.
- 10+ real outside wallets brings usability and viability to about 8.0–8.5.
- **Target: 8.6–8.8.**

**Odds, my estimate:**
- **Now:** top 6 about 55%, podium about 25%, 1st about 10%, pm-AMM bounty about 30–35%. Tripwire's 3 real traders beat our 0 on the biggest-weight criterion.
- **With the above:** top 6 about 70%, podium about 35–40%, bounty about 50–55%.

---

## 6. Volatility calibration acceptance check (BTC/ETH 1-minute data, Nathan approved)

1. **Data:** `data.binance.vision` spot monthly klines, 1m: BTCUSDT and ETHUSDT for 2022-11, 2024-08, 2025-01, 2025-02, 2025-06 and 2026-09 to 2026-11, plus SOLUSDT for the same months as the control.
   - Verify each zip against its `.CHECKSUM`. Record the sha256 in `scripts/vol-calibration.data.txt`.
   - Commit no CSVs (keep them in `.gitignore`d `data/`).
2. **Run:** `npx tsx scripts/vol-calibration.ts --asset BTC --base 0.55,0.65,0.75,0.85,0.95 --target-p90 1.494 <files>`, the same for ETH, and SOL at 0.85 as the control.
3. **Accept the new base only if all of these hold:**
   - **a.** Last 90 days: the share of minutes in **volatility-only CRISIS** for BTC and ETH is ≤ SOL's share + 2 pp, and ≤ 6% absolute. ELEVATED (no live 24h) ≤ 15%.
   - **b.** Today, **Dec 6, 6:00–8:00 AM CST** (BTC moved 5.4% in 60 min): **the move-based CRISIS must still fire**. A base change must not suppress the 1.5%/5 min or 4%/60 min rule. Base σ only affects the volatility branch.
   - **c.** FTX (2022-11-08 to 11-10) and Aug 5 2024 (00:00–12:00 UTC): CRISIS or a pause covers at least 70% of the minutes inside the top 1% of absolute 60-minute moves for each asset.
   - **d.** REGIME_BACKTEST engine on BTC and ETH Nov-2022 and Aug-2024 files at the new bases: **0 underfunded pools, 0 honest-buyer Boost wipes, worst whole-book ≥ −10%**.
   - **e.** σ_eff = max(base, 1.25 × realized) still keeps every seed price ≥ the 3% floor and ≥ 0.85 × 1.3 × p_model (`src/lib/risk/config.ts`). `p6-replay` totals are unchanged or more conservative.
   - **f.** A unit test pins `DEFAULT_VOL` with a source comment naming the months, the target p90 and the data hashes.
   - **g.** **Live, after deploy:** over the next 6 calm hours, BTC and ETH `volLevel` medians sit between 0.6× and 1.2× and no volatility-only CRISIS fires without a matching move of ≥ 1% in 5 min. Log it in PROGRESS.
4. **Expected outcome:** BTC base about 0.75 and ETH about 0.80. That raises their σ_eff floor, so BTC and ETH premiums get slightly *more* conservative and BTC volatility pauses fall from about half the evening to roughly SOL's rate. **It will not remove pauses from real 4%+ hourly moves like today's.** That is what section 3 is for.

---

## 7. Paste-ready block for parallel Claude sessions

```
FINAL SWEEP e2ac717 — Grok Bot for Nathan. Full report: docs/FINAL_SWEEP_e2ac717.md.
Ground rules: one branch per session; merge only on green (typecheck, lint, vitest, playwright desktop+phone);
no e2e/smoke against the LIVE keeper wallet except one final pre-submission smoke; keeper changes need a green
smoke; nothing hides or fakes live state. Submission closes Tue Dec 8, 3:00 PM CST: anything not green by
~1 PM Tue ships behind its flag, off.

SESSION A — Judge-proof crisis (keeper + site)   [P0: B1, B3, B7, J1–J6]
1. keeper/standing.ts standingStatus(): add heldEmpty + heldUntil. keeper/health.ts:193 → when every empty
   standing slot is held (crisis/regime/2h hold), warn("standing", "…closed by the crisis rule until ~HH:MM CST
   (by design)") not page. Add mode:"normal"|"safety-pause" (only regime + held-standing alerts). /api/health
   returns 200 in safety-pause, 503 only for red. Tests: all-CRISIS + 0/6 standing → amber safety-pause;
   low-SOL empty slots → red; past heldUntil and still empty → red.
2. keeper /state: per-asset crisis {since, trigger, poolsPulled, pullLatencySecs, earliestResumeTs|null} from the store.
3. Site: one calm amber banner on every page (title "Circuit breaker on — Airbag's safety system is working",
   body/chips/buttons exactly as report §3 J2). Replace the three raw pause lines on / and Risk Rules.
4. /safety: "Crisis log" (last 5 events: time CST, trigger, pools pulled, latency, $ withdrawn, pull tx links,
   minutes paused, live buys after touch). Summary line when all open pools are pulled and owed=0 (report B7);
   "touched · settles YES (no cover held)" in ink when owed=0. Badge "FULLY BACKED · SAFETY PAUSE".
   Merge f9fa3f6 ("pulled").
5. J3 sandbox in a crisis: PROFILE=devnet && DEMO_IN_CRISIS=true → createPool and the sale path skip
   crisisBlock/regimeBlock ONLY for demo; crisis/vol pulls skip :D pools; halt zone, last-minute, wick-guard
   and sandbox caps unchanged. Test that mainnet-beta still refuses. Card: demo side enabled, badge "SANDBOX ·
   runs during the circuit breaker · test mUSDC · simulated wick", quote "Sandbox price (model, no live
   liquidity)". Live modes stay paused.
6. J3 fallback "Preview mode" (no tx): animate the recorded create→touch→resolve→claim of the /stats
   "check one pool" pool, labelled "Recorded devnet cycle · not a live trade".
7. J4: while paused, live quote row = "Indicative when cover resumes: ~$X for $Y · model at today's volatility ×
   1.3 · not for sale" (hidden if price/σ stale); Activate reads "Paused by circuit breaker" + sandbox link.
8. e2e: a CRISIS fixture variant of the phone/desktop cover tests that asserts the sandbox path, so CI never
   waits on the market again.

SESSION B — SOL runway + ops   [P0: B2]
1. Stop e2e on the live keeper (local validator or second devnet keeper); keep the production-key smoke for
   the single final pre-submission run only.
2. Sandbox pool reuse: a demo request joins an open, untouched :D pool (same asset/side/window, ≥70% time left,
   strike within ±0.5%) before creating one. Tests.
3. runway.ts: runwayDays = (sol − KEEPER_MIN_SOL)/perDay; health warn < 5 days, page < 2 days.
4. Trace the 0.048 SOL spent 06:59→07:08 CST Dec 6 with no event (resolve/recycle should be ~0.000005 each).
5. Nathan: top up to ≥30 devnet SOL by Mon evening. Target ≤1.5 SOL/day. A daily keeper-SOL line in PROGRESS to Dec 15.

SESSION C — Vol calibration (Nathan approved the ~25 MB download)   [FIX-4]
Run report §6 exactly: binance.vision 1m BTCUSDT/ETHUSDT (+SOL control), checksums, scripts/vol-calibration.ts,
acceptance a–g (move-based CRISIS must still fire on Dec 6 06:00–08:00 CST; REGIME_BACKTEST BTC/ETH Nov-2022 and
Aug-2024: 0 underfunded, 0 honest Boost wipes, worst book ≥ −10%). Pin DEFAULT_VOL with sources and hashes.
Deploy the keeper only after a green smoke; log 6 h of live volLevel medians.

SESSION D — Copy and polish   [P1/P2: B6, B8–B12, P2-1..7]
1. B6 faucet 429: message + "Get test funds from Airbag" keeper route (250 mUSDC + existing gas grant; 1/wallet,
   20/h, 0.1 SOL/day), retry after retry-after, no red dot while waiting. Fund lazily on first trade tap, not on
   every page load.
2. Home strip: "Payout locks the second it's touched. Cash at expiry, from 5 minutes." (drop "not tomorrow").
3. Replay: net line "Net with rolling 1h cover: +$X vs no cover (modelled)"; lead with 1h, 24h second.
4. /earn disclaimer "(Nov 2022 – Dec 2026)" (EARN_COPY + e2e pin).
5. Risk Rules seed: "$5,000 per visitor pool · $1,000 per standing pool" from config.
6. src/app/not-found.tsx branded 404 with links to Get Covered / Earn Yield / Safety / Replay.
7. Policy page: "before 4:37 PM CST, Dec 6" (zone + date).
8. /stats labels: "UNIQUE COVER BUYERS" vs "UNDERWRITER WALLETS".
9. Phone: sticky jump chips (Cover · Replay · Safety · Earn); wallet pill menu offers "Connect Solflare".
10. At submission: src/app/sitemap.ts; SEARCH_INDEXING=true (~1:30 PM CST Tue), before any public post.

SESSION E — Submission package (Nathan approves each outside-facing step)   [P0: B4, B5]
1. Secret scan of full history (gitleaks --log-opts="--all"; trufflehog --only-verified). Rotate anything found.
   Then Nathan flips the repo public Tue ~1 PM CST; set NEXT_PUBLIC_SOURCE_URL.
2. README top: "▶ Watch the 2-min demo", the judge note (report §3 J6), "Built from scratch during the
   hackathon (first commit Dec X)", LMSR + parimutuel named in "Why a pm-AMM".
3. Submission text draft: title "Airbag for Phoenix — liquidation cover priced by Predict's pm-AMM"; links
   (live, repo, video); 339 pm-AMM markets created / 327 resolved on-chain; crisis-pull proof from Dec 6;
   honest traction numbers from /stats at submit time.
```

---

## 8. Files
- **This report:** `/workspace/airbag/FINAL_SWEEP_e2ac717.md`. A copy is in `/workspace/airbag-docs-pkg/docs/` and in `/workspace/airbag-docs-pkg/airbag-docs.zip`.
- **Code and diff at e2ac717:** `/workspace/airbag-sweep/code/`, `/workspace/airbag-sweep/patches/` and `/workspace/airbag-sweep/compare.json`.
- **Live captures:** `/workspace/airbag-sweep/live/`, containing the API bodies and headers, page text per viewport, and `walk.json`, which holds console errors, failed requests, links and overflow per page.
- **Screenshots:** `/workspace/airbag-sweep/shots/`, each page at desktop and phone in full-page and first-screen versions, plus the "Try it now" click in a crisis, the Replay result and Tripwire's /stats.
- **Scripts (re-runnable, read-only):** `walk.mjs`, `replay.mjs`, `try.mjs` and `body.mjs` in `/workspace/airbag-sweep/`.
