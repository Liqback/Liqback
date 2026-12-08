> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# Airbag — Guided Tour, /guide Page and Judge Quick-Start (spec for the dev)

**Written:** Sun Dec 6, 2026 (CST) · **For:** the owner's Claude dev · **Site read:** https://airbag-seven.vercel.app (live, read-only, ~7 AM CST)
**Submission closes:** Tue Dec 8, 3:00 PM CST. Public Beta · Devnet. No token exists. No real money.

Companion file: `HOW_TO_USE_AIRBAG.md` (standalone user guide for the README/submission; same facts, same wording).
Screenshots: `docs/guide-shots/` (1280×800 and 390×844). Retaken Dec 8, about 2:37 AM CST, after the rename, on a local build with its own test keeper, with SOL/BTC/ETH NORMAL (`scripts/guide-shots.ts` against localhost, the site's default dark theme), so the Get Covered card shows a quote; the pools, balances and counts are the test keeper's, not the live site's. `policy-d.png`, `policy-m.png` and `replay-result-d.png` are not taken by the script: they were taken the same minute in the light theme, as before (a resolved-YES sandbox pool's proof page, and `/replay` after tapping the example trader HUBy…T1WU). `safety-d.png` was retaken at about 4:24 AM CST, the same page and size as the script's, while two of the test keeper's sandbox pools were open (one bought, one pulled), so the ledger reads FULLY BACKED instead of NO OPEN POOLS. See §8.

---

## 0. What I found on the live site (what this spec builds on)

| Finding | Detail |
|---|---|
| **No `/guide` route** | `/guide` and `/cover` return 404. `/cover/<poolId>` works (policy / proof page). |
| **Nav** | `Get Covered` (/) and `Earn Yield` (/earn). **Replay is not in the nav.** It is only reachable from the Home "Liquidated on Phoenix before?" link and the footer. `/stats` is reachable from the top strip and footer, `/safety` from "Solvency ledger →" and the footer. |
| **Existing "How it works"** | A button in the hero scrolls to `section#how-it-works` (3 cards + "Why a pm-AMM" + "Who resolves it" + "What is real here"). Keep it. The tour and /guide link to it. |
| **Existing DOM anchors (home)** | `#protect`, `#instrument`, `#wick-stage`, `#cover-quote`, `#activate-key`, `#how-it-works`. `#replay-wallet` on /replay. `/earn#window-returns` exists. **No `data-testid` or `data-tour` attributes exist.** Existing tests use roles and names. |
| **Button names that already exist** | "How it works", "Try it now — no wallet needed", "Connect Solflare", "Dark theme", "Activate Airbag", "Demo position", "Try a real trader", "Paste Phoenix wallet", "Replay". **Do not give a new control the accessible name "How it works"**, or the existing tests hit a strict-mode violation. Name the new header button "Take the tour". |
| **First-visit state** | Burner wallet is created on load (pill shows e.g. `39VZ…sJFr 1,000.00 mUSDC`). localStorage keys today: `airbag`, `airbag.demo.anchor.v1`. |
| **Paused state** | During a CRISIS the card says "COVER PAUSED — MARKET VOLATILITY", Activate is disabled and no price shows. Copy is already good ("…new cover resumes after 20 calm minutes. Covers already bought keep tracking and settle as usual."), but nothing tells a new visitor this is the safety system working, and nothing offers something to do meanwhile. §3.5 and §5 fix this. |
| **/earn** | Tranche deposits read "Not open yet: tranche deposits are switched off in this beta." The guide must say so plainly. "Advanced: back one pool directly" still exists. Token boost reads "not live". |
| **/safety** | While pools are pulled, "Premiums in" can show "unavailable" and money columns show $0.00. The dev already committed `f9fa3f6` ("pulled"). Make sure it ships before judges arrive. |
| **Not verified by me** | I did not press Activate, claim, simulate a wick or deposit (they spend burner or keeper funds and cover was paused). The "Getting covered" steps are built from live copy, CLAUDE_SPEC.md and DEV_POLISH_ROUND.md. Items marked **[VERIFY]** need the dev to confirm labels against the running app. |

---

## 1. Guided tour (in-app)

### 1.1 Approach: build it, no dependency
A 120-line component beats a library here (driver.js / react-joyride add 15–40 KB and fight Tailwind/theme). Use plain React, a portal and `getBoundingClientRect`.

**Files**
- `src/components/tour/steps.ts`: the step data (copy below).
- `src/components/tour/Tour.tsx`: overlay, spotlight, card, keyboard, focus.
- `src/components/tour/TourButton.tsx`: header button + `useTour()` hook (context) to start/stop.
- Mount `<Tour/>` once in the root layout, next to the header.

**Mechanics**
1. **Anchors** are `data-tour="<id>"` attributes added to existing elements (additive, no test breaks). Step ids and the element each one marks are in §1.3.
2. **Spotlight**: one absolutely positioned `div` sized to the target's rect (+8 px padding, radius 12) with `box-shadow: 0 0 0 9999px rgba(11,14,20,.62)` and a 2 px orange (`#FF4D00`) outline. `pointer-events: none` on the spotlight. A full-screen transparent layer behind the card swallows stray clicks (so nobody buys cover by accident mid-tour), but **does not** close on backdrop click.
3. **Scroll**: `target.scrollIntoView({block:'center', behavior: reducedMotion ? 'auto' : 'smooth'})`, then re-measure after 350 ms, and on `resize`, `scroll` (rAF-throttled) and `ResizeObserver` of the target.
4. **Card placement**
   - Desktop (≥768 px): 360 px card placed below the target, else above, else to the side; clamp to the viewport with 12 px margin. Arrow optional.
   - Mobile (<768 px): **bottom sheet**: fixed, `left:12 right:12 bottom:12 + env(safe-area-inset-bottom)`, max-height 46vh, scrollable body. The target is scrolled into the upper half (`block:'start'` with `scroll-margin-top: 96px` on anchored elements) so the card never covers it.
5. **Missing target** (e.g. the paused banner, Guardian not rendered): if `document.querySelector` finds nothing after 1.5 s, show the step **centered with no spotlight**. Never skip silently, never throw.
6. **Cross-page step**: only the last step touches other pages, and only via normal links.
7. **Accessibility**: card is `role="dialog" aria-modal="false" aria-labelledby aria-describedby`; focus moves to the card heading on each step; **Esc = skip**, **←/→ = back/next**, **Enter on focused button**; a "Step 3 of 7" live region (`aria-live="polite"`); focus returns to the "Take the tour" button on close; honour `prefers-reduced-motion` (no animation).
8. **Theme**: use the existing CSS vars so it works in light and dark. Card = `surface`, border 1px `border-strong`, 14 px radius, same mono eyebrow style as the site ("STEP 3 OF 7").
9. **Persistence**: `localStorage['airbag.tour.v1'] = 'done' | 'skipped'` (JSON `{state, at}`). Bump the suffix to re-show it after a big redesign.
10. **Auto-start rules** (important for tests):
    - Start automatically on `/` only, once, 1.2 s after the proof strip and wallet pill render, when the key is absent.
    - **Do not auto-start when `navigator.webdriver` is true**, so none of the existing 146 browser tests change.
    - URL overrides: `?tour=1` force start (any page, ignores storage and webdriver); `?tour=0` never start (for screen recordings); `?tour=auto` behave like a real first visit even under webdriver (used by one test).
    - Never auto-start while a wallet modal is open or while a pool is armed.
11. **Re-open**: header button (visible on every page) + a "Replay the tour" link at the top of `/guide` and in the footer. Opening from the button always starts at step 1 and works under webdriver.
12. **Analytics**: none. (We say "Counted from chain" on /stats; no extra tracking.)

### 1.2 The header button
- Visible label: `?` in a 32 px circle (mono), `aria-label="Take the tour"`, `title="Take the tour"`. On ≥1024 px show `? Tour` text next to it. Place it left of the theme toggle (`Dark theme`).
- A second, text link **Guide** in the footer links row: `ON-CHAIN STATS · SOLVENCY LEDGER · REPLAY · EMBED · GUIDE`.
- Also add **Replay** to the footer (exists) and make the final tour step link to it. Optional: a small "Guide" link in the header beside the `?` on desktop only. Do not add a third main tab; the owner's nav stays Get Covered / Earn Yield.

### 1.3 Steps (7). Exact copy.
Copy rules: ≤ 28 words in the body, plain words, devnet always honest, no "guaranteed", no token. Buttons: `Back` · `Next` · `Skip tour` (always visible, left) · last step `Done`.
Eyebrow for each: `STEP n OF 7`.

| # | id / anchor | Placement | Title | Body | Extra |
|---|---|---|---|---|---|
| 1 | `welcome` (no anchor, centered) | modal-ish center card | **Airbag pays you when a wick hits your liquidation line.** | You pay a small premium. If price touches your line, the payout locks, and you claim it once the cover window ends. This is a 60-second tour. | Chip: `PUBLIC BETA · DEVNET`. Small: "Test money only. No real funds." Link: "Prefer to read? Open the guide →" (`/guide`). |
| 2 | `wallet` → the wallet pill (`39VZ…sJFr 1,000.00 mUSDC`) | below | **You already have a free test wallet.** | We made a throwaway devnet wallet and filled it with 1,000 test mUSDC. Nothing here uses real money. You can connect Solflare instead if you prefer. | Highlight pill + the `PUBLIC BETA · DEVNET` badge (union rect). |
| 3 | `position` → `#instrument` (the position card with the chart) | below / sheet | **Start from a position.** | Use the demo 25x SOL long, try a real liquidated trader, or paste any Phoenix wallet. Real positions are read from Phoenix mainnet, read-only. | Mention chips: `Demo position`, `Try a real trader`, `Paste Phoenix wallet`. Footnote: "The demo position is labelled SIMULATED · DEMO." |
| 4 | `cover` → `#cover-quote` | above on desktop (card is to the right), sheet on mobile | **Choose your cover, then tap Activate.** | Pick a window (5m to 24h), where it pays (down to your liquidation price), and how much of your margin to cover. The premium is a live quote. | Footnote: "Airbag pays when price touches your line (parametric), not when your account is liquidated." |
| 5 | `safety` → the Risk Rules block + proof strip (union of `[data-tour=rules]` and `[data-tour=proof]`) | above | **Built so it can't be gamed, and it shows its work.** | Cover pauses in wild markets and every pool's backing is public. If you see "Cover paused", the safety system is working, not broken. | Links: "Why is cover paused?" → `/guide#why-paused`; "Solvency ledger" → `/safety`. |
| 6 | `extras` → Guardian card + Wick Tape (`[data-tour=guardian]`, `[data-tour=wick-tape]`) | above | **Guardian and Wick Tape.** | Guardian can buy small covers for you while this tab stays open, within hard daily caps. Wick Tape shows real Phoenix liquidations, live. | If Guardian is not mounted, say only the Wick Tape half (title becomes "Wick Tape: the real thing, live."). |
| 7 | `nav` → the header nav (`Get Covered` / `Earn Yield` + the Tour compass) | below | **Where to next.** | **Earn Yield:** back the payouts and earn estimated yield. **Replay:** paste a wallet to see what Airbag would have paid. **Stats** and **Safety:** the numbers, counted from chain. | Four link-buttons: `Earn Yield →` `Replay →` `Safety →` `Full guide →`. Primary: `Done`. Small: "Reopen any time with the compass button." |

**Why 7 and not 5:** steps 2 and 6 can be dropped by a flag (`TOUR_SHORT=true`) giving a 5-step cut (1,3,4,5,7) if the owner wants it shorter. Default 7.

### 1.4 Anchors to add (additive, one line each)
```
data-tour="wallet"      wallet pill in the header (the button that shows the 1,000.00 mUSDC)
data-tour="beta"        the PUBLIC BETA · DEVNET badge
data-tour="position"    section#instrument (or its card wrapper)
data-tour="cover"       #cover-quote wrapper
data-tour="rules"       the RISK RULES block
data-tour="proof"       the DEVNET PROOF · LIVE strip
data-tour="guardian"    the GUARDIAN card
data-tour="wick-tape"   the "LATEST PHOENIX LIQUIDATIONS" block (or the "Phoenix liquidations, last 24h" line)
data-tour="nav"         the <nav> with the two tabs
```

### 1.5 Paste-ready block T1 (Claude session)
> **T1: Guided tour.** Read `docs/GUIDE_AND_TOUR_SPEC.md` §1. Build `src/components/tour/{steps.ts,Tour.tsx,TourButton.tsx}` with no new dependency. Add the `data-tour` attributes from §1.4 (additive; change no existing text, role or name). Add the header button with `aria-label="Take the tour"` (NOT "How it works", an existing button already has that name). Implement exactly the auto-start rules in §1.1.10 (no auto-start under `navigator.webdriver`; `?tour=1|0|auto`). Mobile = bottom sheet. Use the exact step copy in §1.3. Honest-copy rules: devnet label stays, no "guaranteed", no token mention.
> **Done when:** typecheck, lint and unit tests pass; the existing browser suite is unchanged and green on desktop and phone; the new Playwright tests in §6 pass on both projects; I can tour the live preview on a 390 px viewport with every step's target visible above the sheet; Esc, Back, Next, Skip all work; skipped state survives a reload; the tour survives theme toggle and a window resize.

---

## 2. `/guide` page ("How it works")

**Route:** `src/app/guide/page.tsx` (Next app router; match the existing page shell, theme and footer). Title: **"How Airbag works"**. `<title>`: `How Airbag works · Airbag (Public Beta · Devnet)`. Indexable only when the owner turns search indexing on (he decided Tue ~1:30 PM).
**Layout:** 760 px reading column; sticky left table of contents ≥1024 px; collapsible "On this page" `<details>` at the top on mobile; every section has an `id` and a copy-link `#` on hover. Sections are `<section aria-labelledby>`. Top bar of the page: `PUBLIC BETA · DEVNET` chip + buttons `Replay the tour` and `Judge quick-start ↓`.
**Tech:** pure TSX + a `guideContent.ts` data file for the FAQ and glossary (so the tour, the FAQ and the tests share one source). No MDX dependency.
**Numbers:** never hard-code figures that live elsewhere. Pull the Safe/Boost ranges, caps and the pause thresholds from the same config modules `/earn` and Risk Rules use (the page then can't drift). Where a figure must be static, show "as of Dec 6" and keep it to the ones in the live copy below.

### 2.0 Table of contents (ids)
`#judges` · `#what` · `#get-covered` · `#earn` · `#safety` · `#why-paused` · `#faq` · `#glossary`
(`#judges` first so it is the first thing a judge sees, but the page's reading order stays: what → get covered → earn → safety → FAQ → glossary.)

### 2.1 Judge quick-start (`#judges`) — 60 seconds
Put a compact card at the very top; full wording in §5. It must work when cover is paused.

### 2.2 What Airbag is (`#what`)
> **Airbag is liquidation cover for Phoenix perp traders.**
> You pay a small premium. If the price touches a line you chose, usually just above your liquidation price for a long (just below it for a short), your payout locks in. When the cover window ends you claim it.
>
> **Why it exists.** A stop-loss sells your position at the bottom. Airbag leaves your position alone and pays you instead.
>
> **How it's priced.** Each cover is a real pool on Predict's pm-AMM, a market that asks "will SOL touch $X before time T?". The premium is the live price of that bet, not a black-box spread. People who back the pool (underwriters) earn the premiums.
>
> **What it is not.** It pays when price touches your line, not when your account is liquidated (this is called *parametric* cover). It does not guarantee you will not be liquidated. It is not an exchange order and it never holds your Phoenix position.
>
> **Where this is today.** *Public Beta · Devnet.* Positions and prices are read live from Phoenix mainnet. Cover is bought, settled and claimed on Solana devnet with free test mUSDC. Nothing here is real money. Mainnet is coming soon, after an audit and with small caps.

Three-chip strip under it (same as the hero): `01 ARM · Cover at your exact liquidation price.` → `02 WICK · Price touches your line: payout locks.` → `03 PAID · Claimable at expiry, from 5 minutes.`

### 2.3 Getting covered, step by step (`#get-covered`)
Use an ordered list with numbered cards. Each step has a small "What you'll see" line and an optional screenshot (from `docs/guide-shots`). Steps marked **[VERIFY]** need label-checking against the running app.

1. **Open Airbag.** Go to the site and look for the `PUBLIC BETA · DEVNET` badge. That means test money only.
2. **Your devnet wallet.** *What you'll see:* a pill like `39VZ…sJFr 1,000.00 mUSDC`. We created a throwaway wallet in your browser and funded it with test mUSDC (the devnet faucet gives 1,000 mUSDC and a little devnet SOL). Prefer your own? **Connect Solflare** (set Solflare to Devnet) **[VERIFY: Solflare network note]**. The throwaway wallet lives in this browser only; clearing site data deletes it, and that's fine because it's test money.
3. **Test USDC.** *If the balance is still 0 after your first tap:* Predict's test-money faucet is busy. It has a daily cap shared by everyone and answers HTTP 429 once that is hit, so waiting an hour or asking again does not help. Tap **Get test funds from Airbag** on the cover card or in the wallet pill's menu: Liqback sends 100 test mUSDC and 0.02 SOL for fees, one claim per wallet per 24 hours (`src/lib/test-funds.ts`). *(Corrected Dec 6: this line used to say "one claim per wallet per hour", which was wrong.)*
4. **Pick a position.** On **Get Covered**, choose one:
   - **Demo position:** a simulated 25x Long or 25x Short SOL. Labelled `SIMULATED · DEMO`.
   - **Try a real trader:** loads a real liquidated Phoenix position for you.
   - **Paste Phoenix wallet:** paste any Phoenix wallet address to see its open SOL, BTC or ETH positions (read-only; we never ask for a signature or keys).
   You'll see entry, mark, **LIQ PRICE** and how far away it is (e.g. "3.97% away"), and the red **AIRBAG PAYOUT ZONE** under your liquidation price on the chart.
5. **Choose your window.** `5m Fast`, `15m`, `1h` or `24h`. Longer costs more. For first-time use, pick `5m Fast` or `1h`: the premium is lower and you can claim sooner.
6. **Choose where it pays.** `Liquidation` (at your liquidation price) or `−1%`, `−2%`, `−3%`, `−5%`, `−8%` (a line that many % above it for a long). Closer to the current price pays out more often and costs more. Some choices can be greyed out when they're too close to the price or when a live pool isn't available.
7. **Choose how much to cover.** `50%`, `80%` or `100%` of your margin. A cover pays at most your verified Phoenix margin and **$500 per cover** in this beta (the simulated preset is exempt from the margin check).
8. **Optional: Stay covered.** Auto-renew `Off` / `3 windows` / `10 windows` buys the next window for you, with a cap so the premium can't snowball (never more than 1.5× the first premium).
9. **Read the quote, then pay.** The card shows the premium and the payout. Tap **Activate Airbag**. Your wallet signs a normal devnet swap for YES shares of that cover pool. You'll see **AIRBAG ARMED** and a transaction link.
10. **What triggers the payout.** If the Phoenix mark price (the price Phoenix liquidates on) touches your line during the window, confirmed by more than one sample, the payout **locks in immediately**: `AIRBAG DEPLOYED — PAYOUT LOCKED`. One stray print doesn't count. Open your policy page (`/cover/<pool>`) to see the resolution proof: pool opened, barrier touched, resolved on-chain.
11. **Claim.** Cash is claimable when the cover window ends (for `5m Fast`, minutes after the touch). Tap **Claim** on your policy page **[VERIFY: button label]**. Each winning share pays 1 mUSDC. If price never touches your line, the cover expires worth nothing: that's the premium you paid for peace of mind. **Claim promptly:** nothing sweeps it to you automatically yet.
12. **The wick simulator.** On the demo position (and only on sandbox pools) a button labelled `DEMO TOOL` can simulate a wick so you can see a payout in seconds. It is labelled **SIMULATED · DEMO** everywhere. It cannot make a real pool pay.

**If Activate is disabled and the card says "Cover paused":** read §2.6. Nothing is wrong.

### 2.4 Earning yield (`#earn`)
> **The other side of the cover.** Underwriters put mUSDC behind the cover pools and earn the premiums traders pay. When a cover pays out, the underwriters' money pays it.
>
> **Two tranches.**
> - **Safe (senior).** Paid first, loses last. It gets 40% of its share of the income before anyone else, and only loses money if Boost is wiped out.
> - **Boost (junior, first loss).** Earns the rest of the income and pays every claim first. It can lose everything.
>
> **Estimates, not promises.** The numbers on Earn Yield are *backtest estimates* on real SOL prices (2023–2026) with **assumed** trader demand. "~39–40%/yr" for Safe and "~54–83%/yr" for Boost are the typical case; the honest range is wider (Safe about 7–40%/yr; Boost −100% to +85%/yr). They are not a forecast.
>
> **Max loss, plainly.** Safe can lose money only after Boost is at zero. Boost can lose its whole deposit; in the test of the Aug 5 2024 flash crash it lost 50.8% in its worst run over 10 days. You can lose your deposit.
>
> **Withdrawals** are paid at the next daily close (6 PM CST) after the pools you are backing expire, usually within 1–2 days. You can't step out of pools that are already open. This stops anyone pulling out right before a crash.
>
> **In this beta.** Tranche deposits are switched off. The page shows a read-only **live house book** (the keeper's own test capital, split ⅔ Safe and ⅓ Boost, waterfall run on real settlements). You can also back one pool directly under "Advanced". The calculator shows what a year in the *backtest* would have done for an amount you choose, with the max loss next to it.
> **No token.** Airbag has no token. If one launches, any reward will be shown separately and never added to your USDC yield.

CTA: `Open Earn Yield →`.
*Note for dev:* if the deposit switch is turned on before submission, change the "In this beta" paragraph; keep the max-loss sentence regardless.

### 2.5 Safety, and how we stay solvent (`#safety`)
> **Every cover is its own funded pool.** The mUSDC in a pool's vault covers every winning token, whichever way it settles. Open **Solvency ledger** (`/safety`) to see each open pool's vault, what's owed if it's touched, and the status `BACKED`. Every number links to Solscan.
>
> **Pull on touch.** The moment price touches a line, the keeper withdraws the underwriters' liquidity from that pool. Nobody can buy cheap cover after the wick has happened. You'll see "LP liquidity pulled" on the ledger. That is the system doing its job.
>
> **Halt zone.** No cover is sold within 1% of a pool's trigger, in the last minute before it ends, or once it has touched. A live 5-minute trigger sits at least 1.5% from the price.
>
> **Fresh prices only.** No sale on a price older than 10 seconds. At 30 seconds old the asset is treated as in crisis until the price is fresh.
>
> **Caps.** A cover pays at most your verified Phoenix margin and $500. Each pool is seeded with $5,000 mUSDC at most. Open 24-hour pools hold at most 25% of the keeper's capital.
>
> **Priced above fair.** Live pools are priced at 1.3× the model's touch odds, more on the side buyers crowd into.
>
> **How it was tested.** A backtest over 9 market regimes on real 1-minute Binance candles (including the FTX crash and the Aug 2024 flash crash) and attack tests on devnet. Every vault on every resolved pool held enough to pay its winners. The risks that remain are listed honestly on Earn Yield and in the trust note: pm-AMM is unaudited and upgradeable, the keeper resolves on devnet, and demand is assumed.
>
> **Who resolves it.** On devnet the Airbag keeper is the market authority. pm-AMM has no on-chain oracle, so the keeper records the Phoenix price path, stamps a proof on-chain at the first touch, and resolves at expiry. You are trusting its recorded path, which is published on every policy page.

### 2.6 Why is cover paused? (`#why-paused`) — copy that makes it read as the system working
Heading: **"Cover paused" is Airbag protecting underwriters (and you).**
> When a market moves too fast, prices are the least reliable and cover is the easiest to game. Airbag watches SOL, BTC and ETH. An asset goes into **CRISIS** when volatility passes 2× its usual level, or the price moves 1.5% in 5 minutes, or 4% in an hour. Then:
> 1. **New cover on that asset pauses.** Other assets keep selling if they're calm.
> 2. **The keeper pulls its liquidity** from that asset's open pools within about 30 seconds.
> 3. **Covers you already bought keep tracking and settle as usual.** A pause never cancels your cover.
> 4. **It resumes by itself after 20 calm minutes.**
>
> That's what you saw on Dec 6 around 6:30 AM CST: a sharp move put SOL, BTC and ETH into CRISIS, cover paused, liquidity was pulled, and everything stayed backed. A system that never pauses is a system that can be drained in a crash.
>
> **While you wait:** check the [Solvency ledger](/safety), run a [Replay](/replay), open a [settled pool's proof](/stats), or read the [Earn Yield](/earn) numbers.

(The date example is optional; remove it after the market calms or keep it as a worked example. It is true as of this writing.)

### 2.7 FAQ (`#faq`) — 12 questions. Use `<details>` with the first one open? No: all closed, with an "Expand all" toggle. Add `id` per question (`#faq-paused` …).

1. **What is Airbag, in one sentence?** Cover that pays you if price touches a line you choose near your Phoenix liquidation price, priced by a live pm-AMM market.
2. **Is this real money?** No. This is *Public Beta · Devnet*. Cover is bought with free test mUSDC on Solana devnet. Positions and prices are read from Phoenix mainnet, read-only. Nothing you do here moves real funds.
3. **When is mainnet?** Soon, with no date. Mainnet waits for an audit and funding, and will start with small caps. Today's page is devnet only; don't send real money anywhere because of this site.
4. **Why is cover paused?** *(short)* Because the market is moving too fast. SOL, BTC or ETH is in CRISIS, which pauses new cover and pulls liquidity until 20 calm minutes pass. Covers you already bought still settle as usual. See "Cover paused" above.
5. **Does Airbag pay if I'm actually liquidated?** It pays if price touches your cover line during the window (parametric). That is usually just before liquidation, but a line touched with no liquidation still pays, and a liquidation without a touch of your line doesn't. It is not insurance on your Phoenix account.
6. **How long until I get paid?** The payout locks the moment price touches your line. You claim it when the window ends (a 5-minute window is claimable in about 5 minutes). Settlement on devnet averages about 20 seconds after expiry.
7. **What's the maximum I can lose or win?** As a buyer: the premium you paid. The payout is at most your verified margin and $500 per cover in this beta.
8. **Who decides that price touched my line?** The Airbag keeper, from recorded Phoenix mark and oracle prices (a touch needs two samples at least 2 seconds apart; one stray print doesn't count). It publishes the touch price, time and min/max path on your policy page. On devnet you are trusting that record. It is verifiable, not trustless.
9. **Can I earn yield? Is it guaranteed?** Yes in principle, no on guarantees. Underwriters earn the premiums, but can lose money when covers pay. The yield shown is a backtest estimate on assumed demand. Boost can lose everything. Tranche deposits are switched off in this beta.
10. **Is there a token?** No. Airbag has no token and no token sale. If that changes, it will be announced separately and never mixed into the USDC yield figures.
11. **Do you hold my funds or my Phoenix position?** No. Your Phoenix position stays in your Phoenix account; Airbag only reads it. Cover is a pm-AMM position held by your own wallet.
12. **What does "SIMULATED · DEMO" mean?** The position or wick is a sandbox: a demo position, or the wick button that simulates a price touch on a sandbox pool so you can watch a payout in seconds. Demo pools are excluded from traction stats and can't be used on live pools.

### 2.8 Glossary (`#glossary`) — definition list, alphabetical
**Airbag Replay**: paste a Phoenix wallet to see its real liquidations next to what a cover would have paid. Modelled, not a quote.
**Backtest estimate**: a simulated result on past prices with assumed demand. Not a forecast.
**Boost**: the junior, first-loss tranche. Higher potential yield, loses first, can lose everything.
**Claim**: redeeming winning cover shares for mUSDC after the window ends.
**Cover / policy**: your cover on one pool: the shares you bought and the line they pay at.
**CRISIS**: the market-pause state. New cover stops, liquidity is pulled, 20 calm minutes to resume.
**Epoch**: the daily 6 PM CST close when the tranche books update and withdrawals are paid.
**Guardian**: an opt-in tab-based helper that buys small covers within hard caps. Off by default.
**Halt zone**: the stretch within 1% of a pool's trigger where no cover is sold.
**Keeper**: Airbag's server that opens pools, tracks prices, stamps proofs and settles.
**Liquidation price**: the price at which Phoenix closes your position.
**mUSDC**: free test USDC on Solana devnet.
**Parametric**: pays on a price event (a touch), not on a loss in your account.
**pm-AMM**: Predict's prediction-market maker; each cover is one of its pools.
**Pull on touch**: the keeper withdraws a pool's liquidity when price touches, so nobody buys cheap cover after the wick.
**Safe**: the senior tranche. Paid first, loses last.
**Strike / line**: the price level a cover pays at.
**Underwriter / LP**: someone who backs cover pools and earns the premiums.
**Wick**: a sharp, brief price spike that can liquidate leveraged positions.
**Wick Tape**: the live list of real Phoenix liquidations.
**Window**: how long the cover lasts: 5m, 15m, 1h or 24h.

### 2.9 Paste-ready block T2 (Claude session)
> **T2: /guide page.** Read `docs/GUIDE_AND_TOUR_SPEC.md` §2, §3 and §5. Create `src/app/guide/page.tsx` and `src/app/guide/guideContent.ts` (FAQ + glossary data). Use the exact copy in §2.2–§2.8; items marked **[VERIFY]**: check each against the running app and fix the copy, not the app. Pull numbers from the existing config modules for `/earn` and Risk Rules; don't hard-code. Sticky TOC ≥1024 px, collapsible on mobile. Include the judge quick-start card (§5) at the top. Keep devnet labels; no "guaranteed", no token claims. Add the footer link `GUIDE` and the `?` header link target. Set metadata; the page is `noindex` until the indexing switch is flipped.
> **Done when:** typecheck, lint, unit tests pass; the §6 guide tests pass on desktop and phone; Lighthouse accessibility ≥ 95 on /guide; no horizontal scroll at 390 px; every in-page `#` link scrolls to a heading; every link in §5 returns 200.

---

## 3. Small changes to existing pages that make the guide work

3.1 **Footer:** add `GUIDE` after `EMBED` (`/guide`). Add `Replay the tour` button next to it.
3.2 **Hero:** keep the `How it works` button (scrolls to `#how-it-works`). Add a text link under the hero buttons: `New here? Take the 60-second tour · Read the guide →` (the first opens the tour, the second `/guide`).
3.3 **Replay in the nav area:** the Get Covered card's "Try a real trader" row gets a sibling link `Replay a trader's liquidations →` to `/replay`. Replay should not stay buried.
3.4 **Policy page** (`/cover/<pool>`): under "RESOLUTION PROOF" add one line: `New to this? How resolution works →` linking to `/guide#safety`. When "YOUR POLICY" says "This browser holds no policy in this pool" it already points to Get Covered, good.
3.5 **Paused state card** (the "COVER PAUSED — MARKET VOLATILITY" banner and the disabled Activate area): add after the existing sentence one line and one link row:
   > **This is the safety system working.** Covers you already bought still settle.
   > `Why is cover paused? →` (`/guide#why-paused`) · `Solvency ledger →` · `Replay a trader →`
   Keep the existing per-asset reason text. Do not change the Activate disabled behaviour or any test hook.
3.6 **/safety "Premiums in" column** while pulled: "pulled" with hover reason (already committed in `f9fa3f6`). Also change the page lead during an all-pulled state to: "All open pools are in the safety pause (liquidity pulled). They are still fully backed." so a judge sees green-meaning-safe, not an empty table. Only if the data supports it; otherwise skip.
3.7 **/earn:** add a one-line link under the beta banner: `New to yield? How the tranches work →` (`/guide#earn`).

---

## 4. Tour and guide copy rules (checklist the dev and tests enforce)
- Always visible: `PUBLIC BETA · DEVNET` on the guide page header chip; "Devnet test funds only" in the guide footer (the shared footer already has it).
- **Banned strings** in tour and guide text (tests grep for them): `guaranteed`, `risk-free`, `can't lose`, `instant payout`, `instantly paid`, `trustless`, `APY` as a promise (the word "APY" is allowed only in "backtest estimate" context; prefer "%/yr"), `$AIRBAG` and any token-launch wording except the exact sentence "Airbag has no token." (and the quoted /earn line).
- Say "estimate" next to every yield figure. Show max loss beside every upside figure.
- Say "parametric" at least once and explain it.
- Never imply claim before the window ends.
- "Demo" appears only for the demo position, the `DEMO TOOL` button and `SIMULATED · DEMO` badges.

---

## 5. Judge quick-start — the 60-second path
Place as a card at the top of `/guide` (`#judges`) and as the final line of the README "Test it in 30 seconds". The path must be doable **while cover is paused**; the first four stops need no purchase at all.

**Card title:** *Judging Airbag? Sixty seconds, in this order.*

| Time | Go to | Do | What you should see |
|---|---|---|---|
| 0:00 | **Home** `/` | Look at the devnet proof strip and the Wick Tape line. | Pools created / settled on-chain / settle lag from chain, with create, touch, resolve and claim transaction links for one real pool. Real Phoenix liquidations (last 24h) from mainnet. |
| 0:15 | **Replay** `/replay` | Tap one of the "Try a liquidated trader" chips. | A real wallet's liquidations next to what a cover would have paid. Marked "Modelled, not a quote." |
| 0:30 | **Safety** `/safety` | Read the status pill, then click any "vault ↗". | "FULLY BACKED" and each pool's vault on Solscan. "LP liquidity pulled" means the keeper pulled liquidity on a touch or pause. |
| 0:40 | **Earn Yield** `/earn` | Move the calculator (Safe vs Boost, Typical vs Stress). | Estimates with the max loss beside them. "Token boost: not live." |
| 0:50 | **Get Covered** `/` | Tap "Try it now — no wallet needed", pick `5m Fast`, tap **Activate Airbag**, then `Simulate` a wick on the demo position. | `AIRBAG ARMED` → `PAYOUT LOCKED` (labelled SIMULATED · DEMO). Claim opens when the 5-minute window ends. |
| any | **Stats** `/stats` | Open "Check one pool end to end". | The four Solscan links for one pool, and honest traction numbers (it says 0 if nobody outside the team used it). |

**If you see "Cover paused":** that's Airbag's crisis pause working (see §2.6). Steps 1–4 and 6 still work; come back in about 20 minutes for step 5, or open a settled pool's proof page.

*Dev notes:* (a) The 0:50 step is the only one that can fail in a pause; the guide card should **hide step 5's button text and show the paused explanation** when the status endpoint reports a pause (reuse whatever the Get Covered card reads). (b) Make `stats` "Check one pool" always point at a settled YES pool so judges can see touch→resolve→claim even in a pause. (c) Link the quick-start from the README, the submission text and the video description.
Optional later: a "Judge mode" `?judge=1` that opens the tour in its 5-step cut and pre-selects `5m Fast`. Not required.

---

## 6. Playwright tests (add to the existing suite; desktop + phone projects)
`tests/e2e/guide-tour.spec.ts`. Uses roles/names, no sleeps beyond `expect.poll`. Base URL as in the existing config. **All must pass whether cover is paused or not** (none buys cover).

```ts
import { test, expect } from '@playwright/test';

const BANNED = /guaranteed|risk-free|can.t lose|instant(ly)? paid|instant payout|trustless|\$AIRBAG/i;

test.describe('tour', () => {
  test('auto-starts for a real first visit (?tour=auto) and can be skipped, and stays skipped', async ({ page }) => {
    await page.goto('/?tour=auto');
    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible({ timeout: 10_000 });
    await expect(dlg).toContainText('STEP 1 OF 7');
    await dlg.getByRole('button', { name: 'Skip tour' }).click();
    await expect(dlg).toBeHidden();
    await page.reload();                              // ?tour=auto is in the URL again
    await page.waitForTimeout(2500);                  // longer than the 1.2 s start delay
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('airbag.tour.v1'))).toContain('skipped');
  });

  test('does NOT auto-start under webdriver without ?tour=1 (keeps old tests stable)', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(2500);
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('?tour=0 never starts even for a first visit', async ({ page }) => {
    await page.goto('/?tour=0');
    await page.waitForTimeout(2500);
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('re-opens from the header button and walks all 7 steps', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Take the tour' }).click();
    const dlg = page.getByRole('dialog');
    for (let n = 1; n <= 7; n++) {
      await expect(dlg).toContainText(`STEP ${n} OF 7`);
      const text = (await dlg.innerText());
      expect(text).not.toMatch(BANNED);
      if (n > 1 && n < 7) {                        // spotlight target must be on screen (or the step is centered)
        const spot = page.locator('[data-tour-spotlight]');
        if (await spot.count()) {
          const box = await spot.boundingBox();
          expect(box).not.toBeNull();
          const vp = page.viewportSize()!;
          expect(box!.y).toBeLessThan(vp.height);
          expect(box!.y + box!.height).toBeGreaterThan(0);
        }
      }
      if (n < 7) await dlg.getByRole('button', { name: 'Next' }).click();
    }
    await expect(dlg.getByRole('link', { name: /Full guide/ })).toHaveAttribute('href', '/guide');
    await dlg.getByRole('button', { name: 'Done' }).click();
    await expect(dlg).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('airbag.tour.v1'))).toContain('done');
  });

  test('Back works and Esc skips; focus returns to the button', async ({ page }) => {
    await page.goto('/?tour=1');
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: 'Next' }).click();
    await expect(dlg).toContainText('STEP 2 OF 7');
    await dlg.getByRole('button', { name: 'Back' }).click();
    await expect(dlg).toContainText('STEP 1 OF 7');
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(page.getByRole('button', { name: 'Take the tour' })).toBeFocused();
  });

  test('tour does not buy anything: no wallet/RPC write while open', async ({ page }) => {
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /sendTransaction|api\/(cover|quote\/buy|sim)/.test(r.url() + (r.postData() ?? ''))) writes.push(r.url()); });
    await page.goto('/?tour=1');
    const dlg = page.getByRole('dialog');
    for (let i = 0; i < 6; i++) await dlg.getByRole('button', { name: 'Next' }).click();
    expect(writes).toEqual([]);
  });

  test('mobile: card inside viewport, no horizontal overflow', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone project only');
    await page.goto('/?tour=1');
    const dlg = page.getByRole('dialog');
    const vp = page.viewportSize()!;
    for (let n = 1; n <= 7; n++) {
      const b = (await dlg.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (n < 7) await dlg.getByRole('button', { name: 'Next' }).click();
    }
  });

  test('existing "How it works" button is still unique and works', async ({ page }) => {
    await page.goto('/?tour=0');
    await expect(page.getByRole('button', { name: 'How it works', exact: true })).toHaveCount(1);
  });
});

test.describe('/guide', () => {
  test('renders with the required sections, devnet label and TOC anchors', async ({ page }) => {
    const res = await page.goto('/guide?tour=0');
    expect(res!.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: /How Airbag works/i })).toBeVisible();
    await expect(page.getByText('PUBLIC BETA · DEVNET').first()).toBeVisible();
    for (const id of ['judges','what','get-covered','earn','safety','why-paused','faq','glossary']) {
      await expect(page.locator(`#${id}`)).toBeAttached();
    }
    await expect(page.getByRole('link', { name: /Replay the tour/i })).toBeVisible();
  });

  test('FAQ has 10–12 questions including the required ones', async ({ page }) => {
    await page.goto('/guide?tour=0');
    const qs = page.locator('#faq details > summary');
    const n = await qs.count();
    expect(n).toBeGreaterThanOrEqual(10); expect(n).toBeLessThanOrEqual(12);
    for (const q of [/Is this real money/i, /When is mainnet/i, /Why is cover paused/i, /token/i]) {
      await expect(qs.filter({ hasText: q }).first()).toBeAttached();
    }
  });

  test('copy is honest: no banned claims, says estimate, says max loss, says no token', async ({ page }) => {
    await page.goto('/guide?tour=0');
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(BANNED);
    expect(text).toMatch(/backtest estimate/i);
    expect(text).toMatch(/can lose (its whole|your) deposit|lose its whole deposit|lose everything/i);
    expect(text).toMatch(/Airbag has no token/);
    expect(text).toMatch(/parametric/i);
    expect(text).toMatch(/Devnet test funds only|test money only|no real money/i);
  });

  test('every in-page and internal link in the judge card resolves', async ({ page, request }) => {
    await page.goto('/guide?tour=0');
    const hrefs = await page.locator('#judges a[href^="/"]').evaluateAll(as => [...new Set(as.map(a => (a as HTMLAnchorElement).getAttribute('href')!.split('#')[0]))]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200);
  });

  test('TOC link scrolls to its heading', async ({ page }) => {
    await page.goto('/guide?tour=0');
    await page.getByRole('link', { name: /Why is cover paused/i }).first().click();
    await expect(page).toHaveURL(/#why-paused$/);
    await expect(page.locator('#why-paused')).toBeInViewport();
  });

  test('phone: no horizontal scroll', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone project only');
    await page.goto('/guide?tour=0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('guide links exist in footer and the paused card links to #why-paused', async ({ page }) => {
    await page.goto('/?tour=0');
    await expect(page.getByRole('link', { name: 'GUIDE' })).toHaveAttribute('href', '/guide');
    const why = page.getByRole('link', { name: /Why is cover paused/i });
    if (await why.count()) await expect(why.first()).toHaveAttribute('href', '/guide#why-paused');
  });
});
```
*Notes for the dev:* adjust the POST-detection regex to the real write routes; the paused-card link test is conditional because the banner only exists during a pause: add a second, deterministic test that stubs the status endpoint to a CRISIS payload using whichever fixture the existing "Cover paused" tests already use.

---

## 7. Build order and parallelism (no clock; each can be its own session)
- **T1** Tour (component + anchors + header button). Independent.
- **T2** `/guide` page + footer/hero/paused-card links (§3). Independent of T1 except the "Replay the tour" button, which needs `useTour()`; stub it with `?tour=1` link until T1 lands.
- **T3** Playwright tests (§6) + retake screenshots (§8). Needs T1 and T2.
Merge only with the whole suite green on desktop and phone, as before.

## 8. Screenshots (for the README and the guide)
Retake into `docs/guide-shots/` after the market is NORMAL for an hour, at 1280×800 and 390×844, in the site's default theme (dark since Dec 6's direction B):
`01-home`, `02-position`, `03-cover-card` (not paused), `04-armed`, `05-payout-locked` (demo), `06-policy-proof`, `07-earn`, `08-calculator`, `09-safety`, `10-replay-result`, `11-stats`, `12-paused-banner` (when it happens naturally; it's the best "system working" image), `13-tour-step4-desktop`, `14-tour-step4-mobile`. A tiny Playwright script (`scripts/guide-shots.ts`) with `?tour=0` keeps them reproducible. The set I captured today (in `docs/guide-shots/`) is a valid placeholder but shows the paused state.

## 9. Open items I could not settle from outside
1. **[VERIFY]** Exact label and location of the claim button on `/cover/<pool>`; what the wallet pill menu offers for a zero balance; whether Solflare needs a devnet toggle note.
2. Whether the tranche deposit switch will be on at submission (changes §2.4's "In this beta" paragraph and the judge path).
3. Guardian is on Home (live copy: ≤ $60/day devnet cap). If the cap changes, the guide reads it from config.
4. Domain for README links: use relative links in the repo, `https://airbag-seven.vercel.app` in the submission.
