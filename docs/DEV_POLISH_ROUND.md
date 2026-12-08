> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# AIRBAG — Final Polish / Hardening / Test Round (paste to Claude dev)

Paste this whole file into your Claude session next to `CLAUDE_SPEC.md`, `CLAUDE_CONTINUOUS_PROMPT.md` and `SOLVENCY_ANTIGAMING_SPEC.md`. Start immediately. Do not wait for Nathan unless a rule below says to ask.

**Written Sat Dec 5, 2026, ~11 AM CST.**

| Milestone | Time (CST) |
|---|---|
| **Feature freeze** | **Mon Dec 7, 6:00 PM** |
| **Tue 8:00 AM** | devnet smoke test |
| **Tue 10:00 AM** | code freeze |
| **Tue 11:00 AM** | keeper health check |
| **Submit target** | Tue 1:30 PM |
| **Hard cutoff** | Tue 3:00 PM |

**Decision (Nathan, Dec 5): Dec 8 is a PUBLIC DEVNET BETA at submission.** There is no mainnet work, because there is no capital. Do not touch `MAINNET_READINESS.md`. Everything stays private until Tuesday, so nothing is announced and the repo stays private until after the Tue 10 AM freeze.

---

## 0. How this round fits the existing prompt

- This round **builds on** `CLAUDE_CONTINUOUS_PROMPT.md` (phases, guardrails, `PROGRESS.md`, no skipped tests, no mocks in smoke tests, small atomic commits). It does not replace it.
- **Precedence:** `CLAUDE_SPEC.md` wins on product, brand, SDK and copy. `SOLVENCY_ANTIGAMING_SPEC.md` §9 overrides only what it lists. This file overrides **only** these three things:
  1. Header navigation, which replaces the Protect/Underwrite tabs (P0-4).
  2. Title/OG/README branding becomes "Airbag for Phoenix" (P0-7).
  3. Priority order and time boxes for the next 3 days.
- **Locked, don't touch:**
  - Brand: Swiss Safety Manual. Colors are `#F4F1EA` bone, `#111111` ink, `#FF4D00` orange, `#059669` green and `#DC2626` red. Logo #4.
  - H1: `One tap and your liquidation pays you.`
  - 100% TypeScript, zero custom Rust, no token, devnet cover only, cluster guard.
  - The floor: deployed URL, auto-funded burner, 25x Long SOL, live `quoteSwap`, Activate Airbag, keeper, real `claimWinnings`, honest traction.
- **Honesty rule (applies to every item):** if zero real users exist, show zero. Never fake numbers. Any rule from the solvency spec that is **not shipped and tested by freeze must be removed from the UI and README copy**. Say only what is true and tested.
- Log every item in `PROGRESS.md` with a CST timestamp, test counts, signatures and screenshot paths. Artifacts go in `artifacts/` (not `dist/ build/ out/ coverage/ target/`).

## 1. Starting point (read-only look at production, Sat Dec 5 ~11 AM CST)

Don't trust this. Re-check each line yourself first.

| Observation | Why it matters |
|---|---|
| `/api/keeper/state` shows 171 pools created, **0 open**, and the newest pool is ~12 min old. `traction` = `{wallets:0, policies:0, coverUsd:0, volumeUsd:0, pools:171}`. | The feed is empty and the traction bar shows "—" or 0. Standing pools are needed. |
| `lastTickTs` was 2 s old when read. | It may be tick-on-read (my GET might have triggered it). Prove a real scheduler (P0-2). |
| `keeperSol` went 9.55 → 8.99 in about a day. | The keeper is burning SOL. Budget this and gate on it (P0-1/P0-2). |
| `/api/health`, `/stats` and `/proof` all return **404**. | They don't exist yet. |
| `<title>` is "Airbag — One tap and your liquidation pays you." Header shows `Protect` / `Underwrite` tabs. Stat bar shows `WALLETS — POLICIES — COVERED — VOLUME — KEEPER —`. | Targets of P0-4, P0-5, P0-7. |
| Live pools show 61 of 80 as demo (`:D`), with a 5,000 mUSDC seed and a 500 max payout. | The seed is fine against the cap. Confirm the keeper's mUSDC balance and the global seed cap (P0-3). |

**Competitive reality** (full detail in `hackathon-scout/COMPETITOR_SCAN.md`):

- **Tripwire** (tripwire.baronal.xyz) is the nearest rival. It uses a shared daily ladder, so it pays the next day at 16:00 UTC. It has a SOL-only fixed barrier set, no LP/underwrite side, and a keeper that ran dry on Dec 3. It has a /stats page, an evidence page and real outside wallets.
- **"Airbag" by oxelmour** has the same name and pitch. It uses a custom Pinocchio program, no pm-AMM, and an LP vault.
- **Also medium overlap:** Halley, ShieldPerp, STRIKE, Liqline, Abhaya.
- **The PREDICT pm-AMM bounty:** judged on **real on-chain traction first** (users, trades, volume and fees on the pm-AMM), then pm-AMM being core.

**Our edge to make visible in the product:**
1. Cover is struck at **your own** liquidation price (per-position), not a shared ladder.
2. **Pays minutes after the wick, not tomorrow.** The payout locks the instant price touches. Cash is claimable at expiry, which is as short as 5 minutes.
3. **Both sides of the market:** Get Covered and Earn Yield are shipped.
4. Isolated per-cover pools plus pause rules, which is a solvency story Tripwire admits it lacks.
5. Every cover is a real pm-AMM market, with proofs on-chain.

---

## 2. P0 — must ship, in this order (target all green by Mon Dec 7, 1 PM CST)

Each item has a time box, what to build and **acceptance criteria (AC)**. An item is done only when every AC is checked off in `PROGRESS.md`.

### P0-1 — Protect keeper SOL/mUSDC: lock down open endpoints (Sat, 2 h)

Routes: `/api/cover/market`, `/api/cover/gas`, `/api/sim/wick`, `/api/keeper/tick`, and any other POST.

Build:
- Strict schema validation (zod or equivalent). Reject NaN, 0, negatives, unknown `symbol`, `side` or `duration`, and a body larger than 4 KB.
- **Server recomputes everything** from Phoenix and ignores client `liqPrice`, `collateral` and quote fields on the live path (R-API-1). The strike must be on the whitelist and within the sane band of the live mark.
- Rate limits via Vercel KV/Upstash (or SQLite on the worker), not in-memory:
  - `/api/cover/market`: 5/min per IP, 6/hr per IP, **12/hr global**, **40 open pools max**.
  - `/api/cover/gas`: 1 per wallet per hour, a lifetime cap per wallet, and a global SOL-per-day budget (set `GAS_DAILY_BUDGET_SOL`).
  - `/api/keeper/tick`: coalesce to ≥ `TICK_COALESCE_SECS=2` and require the secret header for scheduled calls. Public GET is read-only/idempotent.
  - `/api/sim/wick`: only for `:D` markets, only with `DEMO_SIM_ENABLED=true`, rate-limited, never resolves.
- Return friendly **429/503** JSON with `retryAfter` that the UI already understands.
- Refuse to create pools or sponsor gas when `keeperSol < KEEPER_MIN_SOL (1.0)` or the keeper mUSDC balance is below the global seed cap.
- Stop auto-creating pools that nobody uses. Demo pools are pre-seeded by the standing-pool job (P0-2), not created per click.

AC:
- [ ] A burst test (§6) with 100 calls to `/api/cover/market` from one IP creates **≤ 5 pools in a minute and ≤ 12 per hour globally**. Keeper SOL and mUSDC delta stays inside the budget.
- [ ] Forged bodies (`liqPrice`, strike, collateral) are ignored or rejected. A non-`:D` market on `/api/sim/wick` is rejected.
- [ ] One Vitest/API test per limit and per validation rule. No secrets in error bodies.

### P0-2 — Autonomous keeper, `/api/health`, standing pools (Sat–Sun, 3 h)

Build:
- **The keeper must run with every browser closed.**
  - Primary: run the existing `keeper/index.ts` worker as an always-on process on a free host (Fly.io, Railway, Render or similar). Use a loop of ≤ 5 s, so a 5-minute pool settles within seconds of `endTs`.
  - Backup: an external 1-minute pinger (for example cron-job.org) on `/api/keeper/tick` with a secret header.
  - **Vercel Hobby cron is daily only. Don't rely on it** unless the account's plan allows a 1-minute schedule.
  - Keep `tick()` shared and idempotent, with an atomic lock and the on-chain `resolved` check.
  - Persist min/max and first-touch proof in a durable store (KV/SQLite), so a restart cannot lose a touch.
- **Standing pools** (so the feed is never empty and no judge waits on `createMarket`):
  - Always keep at least one open **SOL 5m demo** pool, plus one live pool each for SOL, BTC and ETH, on both sides (DN and UP) where capital allows.
  - Respect the pool budget. Estimate SOL cost per pool from the recent burn, document the daily burn in `PROGRESS.md`, and size the standing set so SOL lasts **through Dec 15 (end of judging)**. If it can't, reduce the standing set and say so.
  - Top up pools after they resolve. Never exceed `MAX_OPEN_POOLS` or the solvency caps.
- **`GET /api/health`** returns JSON: `{status: "green"|"amber"|"red", keeperPubkey, lastTickAgeSecs, keeperSol, keeperUsdc, openPools, standingPoolsOk, regime, haltReason?, version}`.
  - Red when the last tick is older than 30 s, SOL is below 1, or no standing pool exists.
  - Never include keys.
- Trim and cache `/api/keeper/state` (`s-maxage=2`, open + recent only). It is currently large and polled every 3 s.

AC:
- [ ] Close every tab and wait 15 minutes. All pools that expired in that window are resolved, standing pools were replaced, and `lastTickAgeSecs < 15`. Log signatures.
- [ ] Kill and restart the worker mid-window. The min/max and touch persist, and the result is still correct.
- [ ] 50 parallel `/api/keeper/tick` calls around `endTs+2s` produce exactly one `resolveMarket` signature (adversarial A5).
- [ ] Production `/api/health` is green. The live feed is never empty. Cold load shows at least one open pool at any hour.
- [ ] Alert path: write a clear red-state line to logs. Optional: a webhook to a free uptime monitor.

### P0-3 — Solvency & anti-gaming must-haves (Sat–Sun, 6 h; cut order below)

Implement from `SOLVENCY_ANTIGAMING_SPEC.md` (`src/lib/risk/config.ts` holds all numbers). **Minimum slice, in this order:**

1. **Server-side margin check** (R-GAME-1/2): new `/api/cover/quote` fetches Phoenix `trader/state` itself, requires a non-zero position, side matching direction, a valid liq price (not `-1`), and collateral ≥ `MIN_COLLATERAL_USD`. Cover is **≤ 100% of verified margin and ≤ $500**. Refuse if the position's liq is closer than 1% to the mark on the live path. Quotes are HMAC-signed with a 20 s TTL, bound to owner, pool and payout (R-API-3). Demo `:D` pools and the simulated 25x preset are exempt and badged.
2. **Halt near strike / after touch / last minute** (R-HALT-1/2/3): no sales within 0.5% of the strike, none after a touch, and none in the last 60 s before expiry. The UI shows the reason.
3. **Utilization stop** (R-SOLV): at 60% show a warning, at **80% of vault stop sales**. Also add the global seed cap (80% of keeper capital), the per asset-direction cap (50%), the keeper SOL floor and `MAX_OPEN_POOLS`.
4. **Volatility regimes and stale-feed pause** (R-VOL, R-DATA): NORMAL / ELEVATED / CRISIS. Data older than 10 s means no sales. Older than 30 s means CRISIS. A CRISIS regime shows the banner **COVER PAUSED — MARKET VOLATILITY** (orange hatch, Option D). Existing covers keep tracking and settling.
5. **Idempotent resolve and claim** (R-IDEM): the on-chain `resolved` check, the atomic lock, policy ids `marketPda:endTs`, and a double-claim no-op.

**If time remains**, in this order: touch hardening (divergence 1.5%, jump quarantine 10%, extended proof object), model-price floor (R-PRICE-1), the Price Guardian, the over-insured flag in traction, and Underwrite timing locks plus disclosure.

Surface it: a small **"Risk rules"** panel (max payout, seed per pool, utilization %, regime, pause state). Add `regime`, `utilization` and `haltReason` to `/api/keeper/state` and `/api/health`.
Always show the honest parametric line: **"Airbag pays on a price touch (parametric), not on your account's liquidation event."**

**Cut rule:** if the clock forces a cut, cut from the bottom of the "if time remains" list. Never cut items 1–5. Remove any UI or README claim for a rule that is not shipped.

AC:
- [ ] The 16 unit tests (U1–U16), the adversarial tests A1–A5, A9 and A11–A13, and the invariant checks I1–I6 from the spec are all green.
- [ ] The crash simulation (`scripts/stress-sim.ts`, −30% in 1 h) is run and the output is logged. The deployed capital stays within caps, and no payout exceeds its vault.
- [ ] Probes V1 (complete-set backing), V3/V4 (resolve once, claim per token) and V6 (seed size) are run and recorded in `PROGRESS.md`. If V1 fails, **stop and tell Nathan**.
- [ ] A forged-margin request and a request near the strike are both refused with a friendly reason.

### P0-4 — Replace the Protect/Underwrite tabs with real navigation (Sun AM, 1.5 h)

Nathan: the two tabs look odd and random. Do exactly this:

- **No tab bar and no pill tabs.** The main page `/` is the trader flow by default.
- Header nav with two links. **Get Covered** (active on `/`) and **Earn Yield** (the underwriting view, own route such as `/earn`).
  - Active item has a 2 px underline in `#FF4D00`. Inactive items are ink text with no underline.
  - Under each page title put a one-line subtitle:
    - Get Covered: **"Pay a small premium. If you get liquidated, Airbag pays you."**
    - Earn Yield: **"Back the payouts and earn the premiums traders pay (estimated yield)."**
- On Get Covered, below the main flow, add a small card: **"Want the other side? Earn the premiums → Earn Yield"** linking to `/earn`.
- Add the final nav items **Stats** (`/stats`) and **Proof** (anchor or route) only if they fit on 390 px. Otherwise put them in the footer.
- Keep the LP yield copy rules: "estimate" only, never "fee APR" or "you keep the premiums."
- Update any e2e selectors and `DEMO_VIDEO_SCRIPT.md` references (they click "Underwrite" / "Protect"). Tell Nathan the final labels so he records against them.

AC:
- [ ] No element with role `tab` remains in the header. Playwright asserts the nav labels, the `#FF4D00` underline on the active item and the two subtitles at 390×844 and 1440×900.
- [ ] Earn Yield still has full deposit/withdraw. Deep links to `/earn` work on a cold load.

### P0-5 — Proof on the first screen, public `/stats`, traction bar fix (Sun, 3 h)

- **Devnet proof strip** above the fold. Pull values live from state, never hard-code them: pools created, settled on-chain, average settle lag, keeper SOL. Plus **four Solscan (devnet) links** taken from a real recent pool: **create tx, touch memo, resolve tx, claim tx**. Show skeletons instead of a bare "—" for no longer than ~1 s.
- **Live feed** shows recent settled pools with Solscan links even when no user policy exists. Label demo pools `SIMULATED · DEMO`.
- **Traction bar:** replace the all-"—" bar. Show real counts and keep demo/self/test wallets excluded, labelled honestly, for example "unique wallets (devnet)". Use the R-TRACT-1 rule: demo pools, keeper wallet, test wallets and over-insured wallets are excluded. If a count is 0, it shows 0, with the proof strip right next to it so the page still looks alive.
- **`/stats` page (public, no login):** real on-chain counts of unique wallets, covers bought, cover volume, premiums/fees paid, payouts locked and claimed, settled pools, and average settle lag, from `ABG:` markets only. Each number links to its on-chain source or a list of Solscan links. State the exclusion rule on the page. Add a "Verify it yourself" link to `scripts/verify-resolution.ts` if shipped.
- **pm-AMM story (bounty):** on `/stats`, show "pm-AMM markets created / swaps / fees routed" from the same data. This is the bounty's core criterion.

AC:
- [ ] A real covered purchase from a fresh burner shows up in `/stats` and the traction bar within one refresh. A demo-only purchase doesn't.
- [ ] A cold load never shows a bare "—" for longer than ~1 s. All four proof links open the right tx on devnet Solscan.
- [ ] Playwright covers `/stats` at both viewports.

### P0-6 — Instant judge path + SHORT side verified (Sun–Mon AM, 3 h)

- **"Try a real trader"** button next to the demo and paste options.
  - Pre-fill a **known Phoenix authority with an open SOL/BTC/ETH position**. Find one with the Phoenix `trader/state` API. Store a short list and pick the first with a live non-`-1` liq price.
  - If none is open, fall back to the demo preset with a calm message. Don't invent a position.
  - Badge `ON-CHAIN · MAINNET READ`. Verify entry, liq price and margin render.
- **Payout-locked state is immediate:** Activate → `AIRBAG ARMED` + tx link → wick → **`AIRBAG DEPLOYED — PAYOUT LOCKED +$X`** instantly. "Claim opens at expiry" appears in smaller type. Keep `SIMULATED · DEMO` / `DEMO TOOL` badges.
- **Cold-start timing:** in an incognito window, with no pool pre-opened, record the time from page load to PAYOUT LOCKED. **Target < 45 s.** Do it at 390×844 and 1440×900, on Chrome and (if you can) Safari iOS. Log the times.
- **Verify SHORT end to end:**
  - Add a **25x Short SOL** demo preset (toggle beside Long).
  - The wick button reads **Simulate +4% Scam Wick**. The wick goes up.
  - The hatch sits **above** the liq line. Strike selection is the lowest active K ≤ 0.995·P_liq.
  - The payout locks, the share card says "short", and `claimWinnings` works at expiry.
  - Long stays the default and the demo-video path.
- Error/empty/loading states: faucet 429, RPC 429, Phoenix down, keeper down. Each shows a calm, branded message with a retry action.

AC:
- [ ] Playwright runs the judge path green for **long and short**, at both viewports, from a cold incognito context.
- [ ] Measured cold-start times are in `PROGRESS.md` and are < 45 s. If not, fix the slowest step.
- [ ] A short covered purchase on devnet resolves YES on an up-wick. Log the signatures.

### P0-7 — Branding, beta labels, differentiator copy (Sun, 1.5 h)

- **"Airbag for Phoenix"** in `<title>`, OG title/description, Twitter card, README H1, manifest name and footer. Example title: `Airbag for Phoenix — liquidation cover priced by pm-AMM`. The on-page H1 stays the locked tagline. This avoids confusion with the other "Airbag" project.
- **Persistent badge:** `Public beta · devnet · test funds`. It sits in the header or the cluster strip next to the existing `Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)` line.
- **Differentiator copy** (short, in the hero/How it works, not a wall of text):
  - **"Pays minutes after the wick, not tomorrow."** Keep it honest: *payout locks the moment price touches; cash is claimable at expiry, from 5 minutes.*
  - **"Cover at your exact liquidation price."**
  - **"Both sides of the market: get covered or earn yield."**
- Hero: one plain sentence under the tagline, for example "Pay a few dollars. If your perp gets liquidated, you get paid." Then a three-step **Arm → Wick → Paid** strip. Move the L·√(T−t) math below the fold (a "For nerds" disclosure). Reword "NO CUSTOM PROGRAM" to "Built on Predict's pm-AMM — no new on-chain trust". Remove duplicate sponsor strips and duplicate sections.
- Add a visible "Powered by Phoenix" link, and one revenue line marked "planned" if it isn't live (for example "Protocol fee on cover; LPs earn the premium").
- Add `robots` noindex and a "private" posture until launch. **Flip it on Tue after submission** (see §8).

AC:
- [ ] `rg` shows "Airbag for Phoenix" in title, OG, Twitter, README and manifest. The OG image still renders on brand.
- [ ] The beta badge is visible at 390 px. The differentiator lines appear once each.

### P0-8 — Submission hygiene (Mon, 3 h; the public step waits for Tue 10 AM freeze)

- **README** (judge-readable, in this order): what and why in 3 lines; a screenshot or GIF; "Test it in 30 seconds"; how it works plus an **architecture diagram** (Phoenix → keeper → pm-AMM pools → Solana); **why a pm-AMM vs CPMM vs order book** (liquidity decays as L·√(T−t), so no LP wipe at the bell, and no book is needed for short-dated cover); the **Solvency & Safety** section from spec §5.5 (only statements the probes confirmed); a "What is real / simulated" table; **devnet proof links** (create, touch, resolve, claim); pm-AMM usage summary for the PREDICT bounty; honest limits (parametric, keeper-resolved, permissionless pools, devnet play money, unaudited); what's next, including the mainnet plan (audit first, tiny caps, outside LPs) with no dates.
- **Secret scan:** run `gitleaks` over the working tree **and full history**. No keeper key, RPC key or `.env` in git, README, screenshots or share cards. Fix anything found.
- **LICENSE** (MIT, copyright "Airbag contributors"). Footer "Source on GitHub" link points to the final repo URL, which Nathan gives you.
- **Commit email:** check `git log --format='%ae' | sort -u`. Rewrite authors to `airbagtrade@proton.me` or the GitHub noreply address. **Ask Nathan before you rewrite history or force-push**, and do it before the repo goes public. Don't touch history without his OK.
- Clean checkout test: `git clone` → `npm ci` → `npm run typecheck && npm run lint && npm test && npm run build` passes.
- **Share card PNG:** real 1200×675, shows mode badge and real numbers, "Post to X" prefills text with the live URL.

AC:
- [ ] README renders correctly on GitHub and every link works. `gitleaks` is clean on tree and history.
- [ ] Clean-checkout build passes. `LICENSE` is present. Commit authors are scrubbed (after Nathan's OK).

---

## 3. P1 — only after P0 is green (Sun night–Mon, as time allows; none is a blocker)

1. Policy permalink pages `/policy/[pda]` with the resolution proof (touch price, time, path, memo sig, Solscan links).
2. `scripts/verify-resolution.ts` plus candle backfill (R-DATA-2), and a `/proof` page of first-touch receipts.
3. Mobile PWA polish: `manifest.webmanifest`, apple-touch-icon, safe-area padding, tap targets ≥ 44 px, no horizontal overflow at 390 px.
4. Security headers (CSP report-only is fine, `X-Content-Type-Options`, `Referrer-Policy`), branded 404, `robots.txt`.
5. Accessibility: contrast of ink-3 mono on bone, orange focus rings, `aria-live` on the quote and payout counter, `prefers-reduced-motion` for the wick.
6. RPC 429 handling polish: backoff, fallback chain (Helius → OrbitFlare → public), pause polling in hidden tabs.
7. Stress-sim scenarios P1–P8 in the safety panel (regime banner polish, scenario charts).

## 4. Out of scope (don't do)

- Any mainnet work, wallet or funds.
- Options for tokenized stocks, or other venues (Drift, Hyperliquid, Jupiter perps).
- A token, a new on-chain program, or any new feature after the freeze.
- Public posts, X threads or any outside announcement. Nathan handles launch.

---

## 5. Time boxes and order of work

| When (CST) | Do |
|---|---|
| **Sat Dec 5, afternoon–evening** | P0-1 → P0-2 → start P0-3. Deploy after each item. |
| **Sun Dec 6, morning** | Finish P0-3. P0-4 (nav) and P0-7 (branding) in the same deploy. |
| **Sun Dec 6, afternoon–evening** | P0-5 (proof strip, `/stats`, traction), then P0-6 (judge path, short side). **Send Nathan the final UI labels so he can record the video.** |
| **Mon Dec 7, 9 AM–1 PM** | Full test pass (§6). Burst test. Visual audit. Fix what breaks. **P0 items all green by 1 PM.** |
| **Mon Dec 7, 1–5 PM** | P0-8 (README, secrets, LICENSE, clean checkout), then P1 in order. Lighthouse. |
| **Mon Dec 7, 5–6 PM** | Final gate run. Update `PROGRESS.md`. Tag the release commit. |
| **Mon Dec 7, 6 PM** | **Feature freeze.** Only P0 bug fixes, tests, docs. No refactors. |
| **Tue Dec 8** | 8 AM smoke · 10 AM code freeze · 11 AM keeper health (see §8). |

Cut rule if behind: protect P0-1, P0-2, P0-3 (items 1–5), P0-5 and P0-6 above everything else. Then P0-4, P0-7, P0-8. P1 can all be dropped.

## 6. Test plan (every item must be in `PROGRESS.md` with counts)

- **Vitest:** the spec's U1–U16 unit tests plus a test for each rate limit and validation rule, each halt rule, regime transitions, quote HMAC expiry and replay, idempotent resolve and claim, and the traction exclusion rule.
- **Adversarial (spec §5.4):** A1–A5, A9 and A11–A13 are required. A6–A8 and A10 if time allows. Recorded fixtures are for unit tests only. **No mocks in smoke or integration tests.**
- **Burst test** (`scripts/burst-test.ts`, run against a preview deployment, never against production keeper funds beyond budget): 100 requests to `/api/cover/market`, 50 to `/api/cover/gas`, 50 parallel to `/api/keeper/tick`. Assert the limits hold and measure the keeper SOL/mUSDC delta before and after.
- **Playwright judge-path E2E**, at 390×844 and 1440×900, from a cold incognito context:
  - **Long:** demo → Activate → wick → PAYOUT LOCKED → share card PNG (1200×675, non-empty) → claim at expiry.
  - **Short:** the same, with the +4% wick and the hatch above the line.
  - **Try a real trader**, paste valid and invalid addresses, `/stats`, `/earn`, nav labels and underline, beta badge.
- **Visual audit screenshots** into `artifacts/screenshots/`: hero, proof strip, armed, deployed, share card, `/stats`, `/earn`, a halt banner, a CRISIS banner and error states. Check no horizontal overflow, no forbidden hex colors, and that bone, ink and orange are used correctly.
- **Lighthouse mobile** on `/` and `/stats` against the production build. Log Performance, Accessibility and Best Practices. Fix obvious regressions (layout shift, font loading, large payloads). Target ≥ 85 Performance, ≥ 90 Accessibility.
- **Smoke on real devnet** (`npm run smoke`): log faucet status, market PDA, swap sig, tick results, resolve sig and claim sig. Run it for long and short.
- **Gate before every deploy:** `npm run typecheck && npm run lint && npm test && npm run test:e2e && npm run build`.

## 7. Working rules for this round

- One item = one atomic commit (`harden: …` or `feat: …`) and one deploy, followed by a re-check of the production URL.
- Never loosen an existing guard. Never skip or delete a red test.
- No POSTs to production from review scripts beyond what a normal user flow does. Burst tests go against a preview.
- If blocked (faucet 429, no SOL, missing account), log it, build everything that does not need it, and keep going.
- Message Nathan only for: the V1 probe failing, the keeper SOL running out, the commit-history rewrite approval, the final repo URL, and a UI-label change that affects the video.

---

## 8. Launch-day checklist — Tue Dec 8 (CST)

**Dev**
- [ ] **8:00 AM — devnet smoke.** `npm run smoke` for long and short. Log signatures. Then a cold incognito judge path on 390×844 and 1440×900. Record load-to-PAYOUT-LOCKED time.
- [ ] Fix only P0 bugs. No features, no refactors.
- [ ] **10:00 AM — code freeze.** Tag the release commit. Confirm the production deploy matches the tag.
- [ ] Final `gitleaks` and `git log --format='%ae' | sort -u` check. Confirm Nathan's OK on the history state.
- [ ] **11:00 AM — keeper health.** `/api/health` is green. `lastTickAgeSecs` is low. Keeper SOL ≥ 1 and enough for the burn through Dec 15. Standing pools are open on SOL, BTC and ETH. A pool that expires during the check resolves on time.
- [ ] Fresh `/stats` numbers and proof links verified. Re-pull every number used in the README and the video.
- [ ] README has the video link and the final repo URL. Footer "Source on GitHub" link is live and redeployed.

**Nathan (dev reminds him)**
- [ ] After the 10 AM freeze: make the repo public.
- [ ] Flip noindex off and redeploy (dev does the change).
- [ ] Check the OG card unfurls on X.
- [ ] **Submit the form by 1:30 PM** (URL, repo, video, description). Save the confirmation.
- [ ] Launch thread from `@airbagtrade` with the demo clip, only after the submission is confirmed. Roxy drafts and Nathan approves.
- [ ] Keep the keeper running through judging (Dec 15, 3 PM CST).

---

## 9. When you finish

Write a final `PROGRESS.md` entry: what shipped, test counts, signatures, Lighthouse scores, cold-start times, what was cut and why, residual risks, and the exact production URL and commit SHA. Then tell Nathan in 5 lines: what's done, what was cut, keeper SOL and burn rate, and anything he must do before Tuesday 1:30 PM.
