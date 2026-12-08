> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag — Mock Judging Review (Cole, Judge & Pitch Lead)

**Reviewed:** Sat Dec 5, 2026, ~8:20 AM CST · **Target:** https://airbag-seven.vercel.app/
**Deadlines:** dev feature freeze Mon Dec 7 6:00 PM CST · submission closes Tue Dec 8 3:00 PM CST (dev plans code freeze 10 AM, submit by 1:30 PM)
**Method:** static review only. I used curl and WebFetch on the HTML, the JS bundles, the OG image and icon, and the read-only GET endpoints. **I had no browser, so no interactive flow was run.** Nothing was bought, no keeper tick was called, and no POST was sent.

---

## 0. Headline

| | |
|---|---|
| **Overall score** | **7.3 / 10** (strong concept and brand, working keeper with real on-chain history, weak on visible risk controls and on proof and traction) |
| **Verdict** | A credible top-10 finisher and a real top-6 contender if the P0 list lands. First place needs the demo video and the judge path to be flawless, and a clear answer to "could this be a real product?" |
| **Placing odds (honest, my estimate)** | Top 6 (paid): **~35–45%** · Podium: **~15–20%** · 1st: **~6–10%** · Predict pm-AMM bounty: **~25–35%**, a stronger shot than the main track |
| **Why not higher** | The field is hidden until after the deadline. Rival Phoenix-native tools (Basis, Receipts, GaussPerp, Strike) are simpler to grasp. Airbag's mechanism is clever but needs ~2 sentences of explanation. The 0-policy traction display, a centralized keeper and simulator-driven payouts all give a skeptical judge something to push on. |

**Criteria used.** `/workspace/hackathon-scout/notes.md` has no scoring rubric. The real signals are:
- `hackathon.md` §8: "a real, usable application and an interesting use case", a working deployed URL with burner wallets, and a video as a bonus.
- CLAUDE_SPEC §1: judges include Phoenix, World and Solflare, and the core question is "Could this be a real product that people will actually use?"
- The Predict bounty weights real pm-AMM use and on-chain usage.

I mapped these to six scored criteria below.

---

## 1. Scorecard

| Criterion | Score | Reasoning |
|---|---|---|
| **Real product / usability** ("would people use it?") | **7.0** | The problem is painful and obvious. The no-wallet demo path is advertised. A real Phoenix pubkey paste exists, and I confirmed the endpoint answers (`{"ok":true,"positions":[]}` for an empty wallet, and a clean error for a bad address). Cover is only 5m to 24h and pays "at settlement", so it is not yet "one tap, instant payout". The demo position is simulated. |
| **Interesting use case / innovation** | **8.5** | "Liquidation insurance as a one-touch barrier on a pm-AMM" is fresh. The landing page's argument against stop-loss, options and CPMM is a good pitch device. The keeper acting as the missing oracle adapter is a genuine insight. |
| **Technical execution** | **7.0** | Verified from the live state API: the keeper is configured, with **9.55 SOL** on hand. It has created **153 pools** and resolved all 80 listed, with a **2–5 s (avg 3.5 s)** lag after expiry. Both the YES and NO paths settled, LP deposit and withdraw ran, and Phoenix price reads are live (SOL/BTC/ETH). Touch proofs carry memo signatures. Gaps: the spec'd solvency and anti-gaming layer is mostly not visible (see §3), and I can't confirm the abuse caps on the open POST endpoints. |
| **Sponsor / theme fit** | **8.5** | Phoenix (live perp reads, with a Rise or builder-code path suggested) and Predict pm-AMM (every cover is a pm-AMM market, the quotes come from `quoteSwap`, and the "why pm-AMM" section is clear). The sponsor strip is present, and Helius and OrbitFlare are credited. Perps meets prediction markets. Missing: a visible Phoenix builder-code or deep link, and a Solflare moment. |
| **UX / demo** | **7.0** | The brand is applied cleanly (see §2). A 3-second wick choreography exists, plus a share card and a clear "what is real" panel. Risks I couldn't test: cold-start latency, mobile layout, and whether anything is blank when no pool is open. The page is jargon-heavy for a first read ("LVR", "L·√(T−t)"). |
| **Business viability / completeness** | **6.5** | The site is honest about what is real vs simulated, which judges reward. But there is no revenue story on the site, no visible fee line, no demo video or GitHub link yet, and the traction counters read **0 wallets / 0 policies** (test wallets are excluded, which is honest but looks empty). |
| **Average** | **7.3** | |

---

## 2. What I verified on the live site

### Works / present
- The site returns **HTTP 200** over HTTPS with HSTS. `<html lang="en">`, with a `viewport width=device-width, initial-scale=1` meta tag.
- `<title>` is "Airbag — One tap and your liquidation pays you." The meta description is good. Full **OG and Twitter summary_large_image tags** are present, and `theme-color` is `#F4F1EA`.
- **OG image** (`/opengraph-image`, 1200×630 PNG, 60 KB, viewed): bone-paper background, ink frame with crosshair corners, the orange rounded-square logo with the A and cushion core, the tagline in Space Grotesk, a crimson wick chart with the hatched orange zone, and the mono footer "Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)". **On brand and good-looking.** It would stand out in an X card.
- **Favicon/icon** (`/icon`, 64×64 PNG, viewed): the orange logo, legible. `/favicon.ico` is served too.
- **Brand tokens applied:** Tailwind variables `--bone/--ink/--orange/--green/--red`. Fonts are Space Grotesk, Inter and JetBrains Mono, with preloaded woff2 files. Hex `#111111` and `#DC2626` are found in the chart SVG. Theme: light only (`color-scheme: light`). Tagline verbatim as H1. Footer: "AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT".
- **Landing copy covers:** hero, sponsor strip (shown twice), "How it works" (3 steps), "Why a pm-AMM" with a 4-row comparison (stop-loss vs options vs CPMM vs pm-AMM), "Who resolves it" (trust note), and "What is real here" (a 4-bullet honesty panel).
- **Honesty is a strength.** Examples: "The demo wick is a labelled simulator that only works on demo pools", "If it is zero, it says zero", "Yield figures are model estimates", "Not financial advice", "Devnet test funds only".
- **Live APIs discovered from the bundles and confirmed:**
  - `GET /api/keeper/state` returns 200 in ~0.3 s and is `no-store`. Fields: keeper pubkey, `lastTickTs`, `demoSimEnabled:true`, `pythEnabled:false`, 80 markets, 40 events, `traction {wallets:0, policies:0, coverUsd:0, volumeUsd:0, pools:153}`, `maxPayoutUsdc:500`, and `keeperSol:9.55`.
  - `GET /api/price?symbols=SOL,BTC,ETH` returns `source: phoenix`.
  - `GET /api/phoenix/position?authority=` validates input and returns an empty list for an empty wallet.
  - `/api/cover/market`, `/api/cover/gas` and `/api/sim/wick` are POST-only (a GET gives 405; `OPTIONS` allows POST). **I did not POST to them.**
- **Dev-side evidence of a working loop:** the keeper state shows `createSig`, touch memo signatures and resolve signatures for every pool. The real **BTC pools resolved NO** (19), and the **demo SOL pools resolved YES via `demo-sim` touch** (47). One `claim` event shows a payout of 250.09 mUSDC. The demo pool is created, bought into and resolved in ~5.5 minutes end to end.

### Concerns found
1. **There is nothing for a judge to see right now.** The newest pool was created **~10 h ago**. No standing pre-seeded pools are open, so the live policy feed says "No policies yet", and the stats bar shows em-dashes before the data loads. A first-time judge sees emptiness until they click.
2. **Traction reads 0 wallets / 0 policies** against **153 pools**. The honesty is right, but the proof of a working system (153 on-chain pools, 80+ settlements, signatures) is not surfaced on the page.
3. **The keeper might be tab-driven.** `lastTickTs` equaled "now" on three separate requests, so either the state endpoint ticks the keeper on read, or something runs every second. If it is tick-on-read or tick-from-browser, nothing resolves when no one has the site open. I can't tell from outside. (My GETs were the same reads any visitor makes. I did not call `/api/keeper/tick`.)
4. **Abuse surface.** The unauthenticated POST endpoints `/api/cover/market` (creates a pool, costing keeper SOL plus a **~5,000 mUSDC seed per pool**) and `/api/cover/gas` (sponsors fees to any wallet) are in the client. If they lack per-IP and per-wallet limits, one script could drain the 9.55 SOL keeper before the judges arrive. The spec's R-API and R-KEEP rules cover this. **I couldn't test it without sending requests, so it is unverified. Treat it as P0 to confirm.**
5. **Polling cost.** `/api/keeper/state` is **65 KB, uncached, polled every 3 s per open tab** (~21 KB/s per judge), and it grows with every new pool. This is a rate-limit and cost risk, and slow on mobile data.
6. **Not found (404):** `/manifest.webmanifest`, `/robots.txt`, `/sitemap.xml`, `/api/health`, and any `/policy/<id>`, `/protect`, `/underwrite` or `/demo` route. The app is a single page. The trust note says resolution proofs are "published on every policy page", but there is **no addressable policy URL**, so judges can't deep-link a proof. The 404 page is the default Next one.
7. **No security headers:** no CSP, X-Frame-Options, nosniff or Referrer-Policy. (`access-control-allow-origin: *` is on the HTML.) Low priority for judging, but it signals polish.
8. **No GitHub link, demo video, or Explorer links in the static HTML.** The footer link is pending (the dev is waiting on the repo going public). Explorer links may be rendered after a purchase, since the bundle has "tx link" strings, but I couldn't see them.
9. **Copy:** the "Why a pm-AMM" and trust paragraphs are dense for a 10-second skim ("LVR", "L·√(T−t)"). The hero subhead ends "Claimable at settlement." That is honest, but it undercuts the "pays you" tagline unless the instant "locked" moment is shown first. The footer line "NO CUSTOM PROGRAM · 100% TYPESCRIPT" is truthful, but a judge may read it as "thin wrapper". Frame it as a strength ("no new trust assumptions: built on Predict's pm-AMM program").
10. The comparison and sponsor-strip blocks appear **twice** in the HTML. This is probably responsive duplicates hidden by CSS, but check it isn't visible twice on any viewport.

### Could not verify (no browser)
- Mobile (390×844) and desktop (1440×900) layout, overflow, tap targets and font rendering.
- The **whole judge flow:** the burner wallet funding on first load (time and failure modes), the Demo position, quote display, **Activate Airbag**, the wick simulation, the payout card, **Download PNG**, **Post to X**, Underwrite deposit and withdraw, and the Connect Solflare flow.
- Console errors, hydration warnings, and how the UI handles RPC 429s. The bundle has handlers and copy for them ("Devnet RPC is rate-limiting…"), which is good, but the real behaviour is untested.
- Whether the keeper runs without a browser tab open, and whether rate limits exist on the POST endpoints.
- The real-position path with an actual Phoenix pubkey that has an open position.
- The share card contents and whether the Explorer links work.
- Request-body validation (strike sanity, and caps on size or distance), because testing it would mean POSTing.

---

## 3. Are the solvency and anti-gaming protections implemented?

The spec (`SOLVENCY_ANTIGAMING_SPEC.md`) was written Dec 5, and the dev said he hadn't started it as of t43u. The bundle's evidence is below. This is a UI-string check, and the **server-side rules could exist without any UI text.**

| Protection (spec ref) | Evidence on live site | Status |
|---|---|---|
| Max payout per cover (R-GAME-3) | `maxPayoutUsdc: 500` in state API. Also "Cover is capped at …" and "More underwriter liquidity lifts the cap" in the UI. | **Present** (capacity-limited quote and cap, partly like R-CAP-1) |
| Pool seeded much larger than the max payout (R-SOLV) | Event log shows **5,000 mUSDC seed per pool**, so a 500 cap is ~10× covered. The spec was worried $25 was too small. | **Present — good** |
| Stale price blocks pricing (R-PRICE/R-HALT) | "Price delayed · Phoenix last answered Ns ago", "Nothing is priced or armed against a stale price; this resumes by itself". | **Present** |
| Auto-renew guard | "Never pays more than 1.5× the first premium", and "Auto-renew paused: this cover now costs …". | **Present** |
| Demo-only simulator (R-DEMO) | "demo pools only · cannot resolve early", "no simulator on real pools". | **Present** |
| Late deposit blocked | "Closing — too late to deposit." | **Present** |
| Test wallets excluded from traction (R-TRACT) | "test wallet · not counted". | **Present** |
| Keeper SOL floor (R-KEEP) | State exposes `keeperSol: 9.55`. No UI halt text seen. | **Unknown**: the number is exposed, the halt isn't visible |
| Verified position / margin from Phoenix server-side (R-GAME-1) | The position reader lives at `/api/phoenix/position`. No `/api/cover/quote` was found. The client posts `liqPrice` directly to `/api/cover/market`. | **Not seen**: the server may not re-verify margin or liq price |
| Halt zone near strike, min strike distance (R-HALT-1, R-GAME-2) | No strings found. | **Not seen** |
| Volatility regimes, "COVER PAUSED — MARKET VOLATILITY" (R-VOL) | No strings found. `/api/price` carries no regime field. | **Not seen** |
| Utilization stop at 80% (R-SOLV) | The word "Utilization" exists (the Underwrite UI). No stop or pause text. | **Partial** (display only) |
| Model-floor pricing and price guardian (R-PRICE-1, R-GUARD) | No evidence. | **Not seen** |
| Touch hardening (divergence and jump filters) (R-TOUCH) | Touch objects carry `min/max/mark/oracle/samples` but no `regime`, `divergence` or `quarantined`. | **Not seen** |
| Pool-count and creation rate limits (R-SOLV, R-API) | 153 pools created in about a day, so the spec's 12 per hour and 40 open can't be confirmed. | **Unknown** |
| Quote expiry and replay protection (R-API-3) | "The live pool priced higher than the estimate. This is the real quote — tap again to accept it." | **Partial** (re-quote UX exists) |

**Bottom line:** the basics (payout cap, deep seed, stale-price guard, simulator isolation) are in. The crash-resilience story that Nathan asked for (regimes, halt zones, utilization stops, verified margin) is **not visible**. If it exists in code, surface it. If it doesn't, the P0 list below is the minimum slice.

---

## 4. Top strengths
1. **A sharp, instantly graspable idea with a strong brand.** "One tap and your liquidation pays you." The OG card, logo and Swiss Safety Manual theme are distinctive and consistent, and nothing looks like a template.
2. **A real, running on-chain loop.** There are 153 devnet pools, with real BTC pools resolving NO and demo SOL pools resolving YES, 2–5 s after expiry, with signatures, touch proofs and a claim event. Few hackathon entries can show 80+ on-chain settlements.
3. **Radical honesty.** The "What is real here" panel, the "trust note", and the labelled demo tool turn the usual weakness (a simulated wick, a centralized keeper) into a credibility point. Judges from Phoenix, World and Solflare will notice.
4. **Excellent sponsor fit.** Phoenix reads feed the strike, pm-AMM prices the cover, and the keeper fills the exact gap in pm-AMM (no oracle, no barrier type). That is a strong answer for the Predict bounty.
5. **Good defensive UX copy.** Stale price, RPC 429, a closing window, and a pool that re-quotes all have handled states.

---

## 5. Fix list (paste-ready for Nathan's Claude dev)

> Context for the dev: this is a review of https://airbag-seven.vercel.app/ on Sat Dec 5. Feature freeze is Mon Dec 7 6 PM CST, and the code freeze is Tue 10 AM CST. Do the P0 items first, in order. Do not loosen any existing guard. Test each against production, in an incognito window, at 390×844 and 1440×900.

### P0 — must fix before the Mon 6 PM freeze

**P0-1. Lock down the open POST endpoints (keeper SOL and mUSDC drain).**
> Add server-side rate limits and caps to `/api/cover/market`, `/api/cover/gas`, `/api/sim/wick` and any tick route. Suggested defaults: per-IP and per-wallet limits (for example 6 pool creations per hour per IP, 1 gas sponsorship per wallet per hour with a lifetime cap), a global cap of `MAX_NEW_POOLS_PER_HOUR=12` and `MAX_OPEN_POOLS=40`, a body size limit, and strict validation of `symbol`, `side`, `duration`, `liqPrice` (the strike must be within a sane band of the live mark; reject NaN and 0). Refuse to create a pool or sponsor gas when `keeperSol < 1.0` or the keeper mUSDC balance is below N × seed. Return a friendly 429/503 that the UI already understands. Add a Vitest for each limit, plus an attack test that fires 50 calls and asserts that the cap held and the keeper balance moved by no more than the cap allows. Report the keeper's SOL and mUSDC before and after.

**P0-2. Make the keeper run without anyone's browser, and keep standing pools open.**
> Confirm whether `lastTickTs` advances with no tab open. Do not rely on tick-on-read or tick-from-client. Run the keeper as a real worker, or as a Vercel Cron or external 1-minute pinger on `/api/keeper/tick` (protected by a secret header), with `TICK_COALESCE_SECS=2`. Add a pre-seed job that always keeps at least one open SOL 5m demo pool and one live pool per supported asset, so a judge never waits on `createMarket`. Expose `GET /api/health` returning keeper pubkey, last tick age, SOL balance, open pool count and a green/red status. The goal is that at any hour the live feed and the pool list are non-empty. Verify: close all tabs for 15 minutes, then check that the pools resolved and that new ones exist.

**P0-3. Implement and surface the crash-resilience rules from `SOLVENCY_ANTIGAMING_SPEC.md` (minimum slice).**
> Implement at least: R-GAME-1 (a server `/api/cover/quote` that re-fetches Phoenix `trader/state` and ignores client-sent margin or liq fields on the live path), R-GAME-2 (min distance to liquidation), R-HALT-1 and R-HALT-3 (halt zone near the strike and a freeze 60 s before expiry), R-SOLV (a pool-utilization stop at 80% and keeper SOL floor halts), and R-VOL (NORMAL / ELEVATED / CRISIS regimes, with a "COVER PAUSED — MARKET VOLATILITY" banner in Option D orange hatch). Show it in the UI as a small "Risk rules" panel (max payout $500, seed per pool, utilization %, regime, pause state) and include `regime`, `utilization` and `haltReason` in `/api/keeper/state`. Run the spec's 16 unit tests, 13 attack tests and the −30%/1h crash simulation. Add the outputs to `README.md` under "Solvency". If anything can't be done by Monday, say so plainly in the README rather than imply it exists.

**P0-4. Put proof of a working system on the first screen.**
> Right now traction shows 0/0 and the feed says "No policies yet", even though 153 pools and 80+ settlements exist. Add a **"Devnet proof"** strip or card above the fold, such as "153 pools opened · 80 settled on-chain · avg settle 3.5 s · keeper SOL 9.5", plus 3 Solana Explorer links (create tx, touch memo, resolve tx, claim tx) taken from real pools, so a judge can verify in one click. Keep the honest "user traction" counters separate and labelled, and keep test wallets excluded. Make the live feed show recent settled pools with explorer links even when no user policy exists. Make sure the first load never shows bare "—" for more than ~1 s (use skeletons).

**P0-5. Give judges a real-position path and make the "pays you" moment instant.**
> Judges don't have Phoenix perps. Add a **"Try a real trader"** button that pre-fills a known Phoenix authority with an open SOL/BTC/ETH position, with a fallback if none is open. Verify that a real pubkey renders entry, liq price and margin. On the Activate card, make sure the order is: Activate → "AIRBAG ARMED" with a tx link → wick → **"PAYOUT LOCKED +$X"** immediately, with "claim opens at expiry" in smaller type (the spec's Demo Settlement behaviour). Keep the demo badges. Test the whole flow cold in an incognito window on mobile (390×844) and desktop, on Chrome and Safari iOS, with no pool pre-opened, and record the time from page load to payout locked. Target < 45 s.

**P0-6. Submission hygiene (blocking).**
> README with the problem, the architecture diagram, "test it in 30 seconds", the trust note, the solvency section and the demo video link; `LICENSE`; repo public Tue right after the 10 AM freeze; rewrite commit authors to `airbagtrade@proton.me` or the GitHub noreply email *before* going public (`git filter-repo --mailmap`, and force-push only after Nathan confirms); no secrets in the repo or git history (keeper key, RPC keys: run `gitleaks`); footer "Source on GitHub" link; a production build that passes `npm run build && npm test` on a clean checkout.

### P1 — nice to have (this weekend, if P0 is green)
1. **Trim and cache `/api/keeper/state`:** return only open and recent pools, and cache with `s-maxage=2`. The current 65 KB × every 3 s × every tab is a cost and a mobile-data issue. Use ETag or SSE.
2. **Policy permalink pages** (`/policy/[pda]`) with the resolution proof (touch price, time, min/max path, memo sig, explorer links), as the trust note already claims.
3. **Hero copy for a 10-second read:** one plain sentence ("Pay a few dollars. If your perp gets liquidated, you get paid."), then a three-icon "Arm → Wick → Paid" strip. Move the L·√(T−t) and LVR math below the fold or into a "For nerds" disclosure. Reword "NO CUSTOM PROGRAM" as "Built on Predict's pm-AMM — no new on-chain trust".
4. **Cut the duplicate sponsor strips** and confirm no duplicate sections show at any breakpoint.
5. **Share card:** verify the Canvas PNG matches the spec (1200×675, mode badge, real numbers). Check that "Post to X" prefills the text with the live URL.
6. **Phoenix builder-code and Rise SDK path:** show "Powered by Phoenix" as a link to the Phoenix market, and mention it in the README.
7. **Revenue line on the site:** one visible line, for example "Fee: 0.3% of cover to the protocol; LPs keep the premium" (keep it as a "planned" if not live).
8. **Security headers and polish:** CSP (report-only is fine), `X-Content-Type-Options`, `Referrer-Policy`, a branded 404 page, `robots.txt`, `manifest.webmanifest`, and an apple-touch-icon.
9. **Accessibility:** check contrast of ink-3 mono on bone, focus rings on the hardware pills, `aria-live` on the quote and payout counter, and `prefers-reduced-motion` for the wick animation.
10. **Error-state QA:** faucet 429, RPC 429, Phoenix down, keeper down. Each should show a calm, branded message with a retry action.

### P2 — post-hackathon
- Independent security audit before any mainnet funds; formal verification of the payout cap and pool-isolation invariants.
- A decentralized resolution path (multi-source oracle or a keeper set with slashing) in place of the single keeper authority.
- Mainnet pilot with small caps, per-market limits and external LPs.
- Other venues (Drift, Hyperliquid, Jupiter perps), tokenized-stock options, a partner SDK that perp DEXs can embed, and a token and fee-share design.
- A real-volatility-based premium model that uses a longer price history, an LP dashboard, and a position-aware auto-hedge.

---

## 6. Submission checklist (Tue Dec 8, 3:00 PM CST hard cutoff — target 1:30 PM)

| # | Item | Owner | When | Status |
|---|---|---|---|---|
| 1 | Deployed devnet URL works incognito, mobile + desktop, no wallet (P0-5) | Dev | Mon | ☐ |
| 2 | Keeper running unattended, health green, SOL ≥ 1 (P0-2) | Dev | Tue 11 AM | ☐ (SOL 9.55 today) |
| 3 | Standing seeded pools open (SOL 5m + BTC/ETH) | Dev | Tue 11 AM | ☐ |
| 4 | Solvency and anti-gaming rules shipped, or honestly scoped in the README (P0-3) | Dev | Mon 6 PM | ☐ |
| 5 | Endpoint abuse limits in place (P0-1) | Dev | Mon 6 PM | ☐ |
| 6 | Explorer tx links in the UI and README (create, buy, touch memo, resolve, claim) (P0-4) | Dev | Mon | ☐ |
| 7 | README: problem, architecture diagram, 30-second test, trust note, solvency, business model, what's next | Dev (Max/Soren draft) | Mon | ☐ |
| 8 | **Demo video ≤ 2 min recorded against production**, link added to README (Nova and Cole script) | Nathan | Mon | ☐ |
| 9 | Commit email scrubbed (`airbagtrade@proton.me` or noreply), checked with `git log --format='%ae' \| sort -u` | Dev, with Nathan's OK | Before public | ☐ |
| 10 | Secret scan (gitleaks), no keeper key or RPC keys in history | Dev | Before public | ☐ |
| 11 | Repo public after the Tue 10 AM freeze; footer "Source on GitHub" link redeployed | Nathan + Dev | Tue ~10 AM | ☐ |
| 12 | LICENSE added (copyright "Airbag contributors") | Dev | Mon | ☐ |
| 13 | Sponsor credits visible: Phoenix, Predict Spark, Pyth (optional), Helius, OrbitFlare | Dev | Done | ✅ |
| 14 | OG card unfurls on X (test with a card validator once public) | Nathan | Tue | ☐ |
| 15 | Smoke test 8 AM, freeze 10 AM (P0 only), keeper health 11 AM | Dev | Tue | ☐ |
| 16 | Submit the form: URL, repo, video, description. **Save the confirmation.** | Nathan | Tue ≤ 1:30 PM | ☐ |
| 17 | Launch-day X thread from `@airbagtrade` with demo clip, only after submission (Roxy drafts, Nathan approves) | Nathan | Tue after submit | ☐ |
| 18 | Keep the keeper running through judging | Dev | Through judging | ☐ |

---

## 7. Pitch notes (for the video and the form)
- **Lead with the moment:** a 25x long gets wicked, "POSITION LIQUIDATED −$500", then "AIRBAG DEPLOYED — PAYOUT LOCKED +$400". Don't open with the math.
- **Answer the three predictable judge questions in 10 seconds each:**
  1. *"Why not a stop-loss?"* A stop sells your position and kills the rebound. Airbag pays you and leaves you in.
  2. *"Who resolves it?"* The keeper is the missing oracle. It publishes the price path, and proofs are on-chain.
  3. *"Is it a thin wrapper?"* No. Phoenix gives the position and Predict gives the pricing engine. Neither alone gives you one-touch liquidation cover. Airbag is the barrier layer.
- **Say the numbers:** "153 pools, 80+ on-chain settlements, 3.5 s average settlement lag, $500 max payout against $5,000 seeded per pool." These come from the live state API, so re-pull them on Tuesday.
- **Business line:** a protocol fee on cover, an LP performance fee, and a revenue share with perp DEXs that embed Airbag. Keep it to one slide.
- **Don't oversell:** keep "devnet", "simulated wick" and "centralized keeper on devnet" in plain view. The honesty panel is already winning trust.

*Review is based on the site as of Dec 5 ~8:20 AM CST. Re-run the checks (state API, 404 routes, the strings above) after the dev's next deploy.*
