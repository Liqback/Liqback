> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# AIRBAG — Differentiators: features Tripwire and the others don't have

Written Sat Dec 5, 2026, ~1 PM CST. For Nathan and the Claude dev. Hackathon: Solana Perps & Prediction Markets. **No time boxes: build everything as soon as possible in parallel sessions. Submit Tue Dec 8 (hard cutoff 3 PM CST).** Release label: "Public Beta · Devnet" + "Mainnet coming soon".

**How to use this file:** the dev reads `DEV_POLISH_ROUND.md` first. Nothing here may delay a P0 item. Section 5 splits the work across parallel Claude sessions. Each feature in section 4 has a paste-ready block.

---

## 0. Bottom line

Six features, ranked. All are TypeScript only, no new on-chain program, no token, devnet cover only.

| # | Feature | One line | Time box | Risk |
|---|---|---|---|---|
| 1 | **Airbag Replay** | Paste any Phoenix wallet and see its real past SOL/BTC/ETH liquidations, what Airbag would have paid, and a modelled cost. | 4 h | Low |
| 2 | **Cash-Out Now** | Live cover value, sell back any time, and after a real touch the keeper pulls the pool price to near par so you cash out in seconds, not at expiry. | 3.5 h (probe first) | Medium |
| 3 | **Wick Tape** | Live, market-wide count of real Phoenix liquidations (last 24h) plus a latest-liquidations list. Proves the need with real data. | 1.5 h | Low |
| 4 | **Proof of Solvency + Crash Test (`/safety`)** | A public, on-chain-verifiable ledger of every open pool, plus a "what if SOL drops 30%" button. | 3 h | Low-Med |
| 5 | **Guardian (auto-cover)** | Opt in once; Airbag arms cover on each new or risky Phoenix position and logs it. | 4 h | Medium |
| 6 | **Cover Link + Embed** | `?wallet=` deep link plus an iframe card any perp UI can drop in. The B2B story for the Phoenix judge. | 2.5 h | Low |

All six get built, in parallel sessions (section 5). If something must be prioritized, it is **3 → 1 → 2 → 4 → 6 → 5**.

**What I found that changes the plan (read this):**
1. **Several "obvious" ideas already ship on the live site.** I read the live JS bundle (not clicked): auto-renew (while the tab is open), browser-notification alerts, a sell-back/"EXITED EARLY" state, Post-to-X, and paste-a-wallet. So auto-renew, alerts and sell-back are **not** differentiators on their own; I use them as building blocks.
2. **Phoenix's public API has keyless history that no competitor in my scan uses.** I tested these live today with no key: `/v1/trades/{SYM}/fills` (includes `LiquidateViaMarketOrder` rows), `/v1/users/{wallet}/liquidation-history`, `/v1/users/{wallet}/positions?traderPdaIndex=0` (has `closeReason: "liquidated"`, entry price, liquidation fill price, size, netPnl) and `/v1/view/trader/{traderKey}` (returns the wallet `authority`). That is what makes Replay and the Tape real instead of mocked.
3. **A new competitor to watch: GapGuard** (not in `COMPETITOR_SCAN.md`). Phoenix equity/commodity gap-risk tool: paste a wallet, check positions against earnings/CPI/FOMC, replay past events, Telegram bot, `/api/v1/risk` JSON API, Blinks, and an "Autopilot" that sends a pre-signed **reduce-only cut** shortly before an event. It reduces risk rather than paying out cover, and it targets equity/commodity gaps, but it overlaps on "replay", "API for wallets" and "automatic action", so I word the claims below narrowly.
4. **An honest finding from the Replay math:** a single 24h cover on a 25x-style position costs about 90% of the payout, but rolling 1-hour windows cost about 11-40%. Short windows are where Airbag is a good deal. The UI should default to 1h, and the Replay shows both numbers.

---

## 1. Method and evidence

- Read: `COMPETITOR_SCAN.md`, the competitor READMEs in `scan/readmes/` and `tripwire_README.md`, `oxel_decisions.md`, `CLAUDE_SPEC.md`, `MOCK_JUDGING_REVIEW.md`, `DEV_POLISH_ROUND.md`, `REGIME_BACKTEST.md` §5, `DEMO_VIDEO_SCRIPT.md`, `hackathon.md`, `llms.txt`, `sdk-reference.md`.
- Fetched with GET only: https://airbag-seven.vercel.app/ (page + `/api/keeper/state` + the 18 JS chunks), `/earn`, `/stats` (404 today); Tripwire (home, `/stats`); halley.live; strike-solana.vercel.app; shield-perp.onrender.com. Saved in `/workspace/airbag/diff-research/`.
- Phoenix OpenAPI spec (`docs.phoenix.trade/openapi/phoenix-public-api.json`) read in full; the endpoints above were called live (GET) and the sample responses checked. Public Solana mainnet RPC `getTransaction` was used once to map a liquidation fill to its trader (read-only).
- Limits: competitor sites are client-rendered, so Tripwire's `/stats` and Halley's app show only placeholders without a browser. Competitor claims come from READMEs and page text, not from clicking. No site was operated.

---

## 2. Comparison table (Airbag after the P0s + these features vs the field)

Key: **Y** = yes, **N** = no / not found in README or page, **?** = could not verify, **P0** = Airbag, in `DEV_POLISH_ROUND.md`, not yet live, **NEW** = a feature in this file. "Live" = I saw it in the live bundle today.

| Capability | **Airbag (after)** | Tripwire | Halley | ShieldPerp | STRIKE | oxelmour "Airbag" | GapGuard |
|---|---|---|---|---|---|---|---|
| Built on Predict's pm-AMM program (bounty-eligible) | Y | Y | Y | ? (README implements its own pm-AMM math in a custom Anchor program) | Y | N (own program, "main track only") | N |
| Phoenix is the perp venue | Y | Y | N (Jupiter/Pacifica/Hyperliquid) | Partly (manual entry; no import) | Y (115 markets) | Partly (imports Phoenix + others) | Y (equity/commodity perps) |
| Import a live Phoenix position | Y (live) | Y | N | N | ? | Y | Y (paste a wallet) |
| Cover struck at **your** liquidation price | Y | N (shared daily ladder) | Y | N (crash % trigger) | ? | Y | N |
| Cash after a touch | Locks at touch; **NEW: cash out in seconds (F2)** | Next day 16:00 UTC | At term close | At resolve | At expiry | On trigger (own vault) | n/a |
| Long and short | Y (P0-6 verifies) | Y | Y | Y | ? | Y | n/a |
| Underwriter / LP side shipped | Y (live) | N (their README says "not built yet") | Y (sell NO) | N | N | Y (vault) | N |
| Public `/stats` traction | P0 | Y | ? | N | Y | N | `/record` (track record) |
| Public resolution evidence page | P1 (`/proof`) | Y | Track record | N | Y (signed oracle receipts) | N | `/record` |
| **Replay of a wallet's real liquidations + what cover would have paid** | **NEW (F1)** | N | N (model calibration replay; "court" on Pacifica/Hyperliquid fills) | N | N | N | N (replays hypothetical positions vs past earnings gaps) |
| **Market-wide real liquidation tape/stat from Phoenix fills** | **NEW (F3)** | N | N | N | N | N | N |
| **Live solvency ledger + crash test, public** | **NEW (F4)** | N (README admits its keeper ran dry Dec 3) | N | N | N | Keeper-health indicator only | N |
| Live cover value + sell back before expiry | **Live (sell-back state) + NEW (F2 value meter)** | N found | Y (crowd market buy/sell) | N | N found | N | N |
| **Auto-cover watcher ("Airbag every position")** | **NEW (F5)** | N | Guard key reduces risk on Pacifica/HL; **does not buy cover** | N | N | N | Autopilot sends a pre-signed reduce-only cut; **does not buy cover** |
| **Embed / deep link for other perp UIs** | **NEW (F6)** | N | N | N | N | N | JSON risk API + Blinks (risk check, not cover) |
| Auto-renew | Live (tab open) | N | N | N | N | N | N (Abhaya has it on its own venue) |
| In-browser alerts | Live | N | Telegram + browser | N | N | N | Telegram |
| Telegram bot | N (post-hackathon) | N | Y | N | N | N | Y |
| Fair-price check (model vs pool) | N (parity gap, see section 7) | Y | Y | Partly | Y | N | n/a |
| 2-min demo video | Nathan records | Y (2:16) | ? | ? | ? | ? | ? |

**Reading it:** four groups of rows have no competitor with a "Y" in my scan: Replay, Tape, the Solvency ledger, and automatic cover/Embed. That is "I found none", not "none exist"; submissions are hidden until Dec 8.

---

## 3. Brainstorm: every idea considered and the verdict

| Idea | Verdict | Why |
|---|---|---|
| Replay of past Phoenix liquidations ("what would Airbag have paid") | **Pick (F1)** | Real data, keyless, nobody does it, strong 15-second beat, shareable. |
| Wick Tape / live "liquidations in the last 24h" | **Pick (F3)** | Cheap and real. Proves demand. Top-of-page stat. |
| Cash-out before expiry / sell back | **Pick (F2)** | Already partly live; the new part is the keeper pulling price to par on touch. The strongest "why pm-AMM" argument: cover is a tradeable token, so it can be sold. |
| Proof of Solvency + crash test | **Pick (F4)** | Answers Nathan's "will it survive crashes" and the judge's "is it solvent". Tripwire admits it isn't. |
| Auto-protect / "Airbag every position" | **Pick (F5, stretch)** | Highest traction potential (each auto-cover is a real pm-AMM trade), but needs care. |
| Embeddable widget and deep link | **Pick (F6)** | B2B story for Phoenix. Cheap. |
| Telegram / X / push alert "your Airbag deployed" | Post-hackathon | Needs a bot token Nathan creates and a server job; browser alerts already ship; Halley and GapGuard have Telegram, so it isn't unique. |
| Liquidation heatmap of at-risk Phoenix traders | Post-hackathon | Needs enumerating every trader account over RPC (Covered did a one-off). Not verified keyless via REST. |
| Shareable payout cards + referral | Already shipped (cards); referral skipped | A referral needs a backend and anti-sybil rules; wash-traded "traction" would break the honesty rule. Replay/F1 share card covers the virality. |
| Roll/auto-renew cover | Already live | Not a differentiator. Used inside F5. |
| Cover for any wallet / gift cover | Folded into F6 | `?wallet=` link covers "check this wallet". Buying cover *for* someone needs token transfers; skip. |
| LP risk tranches (senior/junior) | Post-hackathon | Touches pool structure and solvency; too risky before freeze. |
| Protection score for a wallet | Folded into F1 | Halley does forward odds; a score alone would be parity, not a lead. |
| World ID verified-human fee tier | Skip | ShieldPerp claims it; needs World app setup and on-chain nullifiers; not shippable safely. |
| Crowd-funded underwriter pool via pm-AMM **Commitment Vault** | Post-hackathon | Real pm-AMM primitive (`createVault` → `vaultCommit` → `launchVaultMarket`), but who becomes `market.authority` and can resolve is **unverified** in `llms.txt`. Our keeper must be the resolver. |
| AI explainer / assistant | Skip | Liqline has one; not a trust builder. P0-7's Arm → Wick → Paid strip is the explainer. |
| Blinks (Solana Actions) "cover this position" on X | Post-hackathon | GapGuard uses Blinks; wallet rendering is not verifiable from here. |

---

## 4. The picked features (ranked)

**Shared rules for all six:**
- Brand: Swiss Safety Manual only (`#F4F1EA` bone, `#111111` ink, `#FF4D00` orange, `#059669` emerald for money in, `#DC2626` crimson for loss). No new colors.
- Honesty: modelled numbers are labelled `MODELLED`; real chain/Phoenix data is labelled `PHOENIX MAINNET DATA`; the demo wick stays `SIMULATED · DEMO`. No promised savings or yield. Zero shows as zero. If a Phoenix call fails, show "unavailable", never 0.
- Put the new numbers in `src/lib/risk/config.ts` or a new `src/config/` file. Import the pricing function the keeper uses; do not copy it.
- One feature = one atomic commit + one deploy + a `PROGRESS.md` entry with test counts. Use the same gate before every deploy: `npm run typecheck && npm run lint && npm test && npm run test:e2e && npm run build`.
- All new server routes reuse the P0-1 rate limiter and zod validation. Wallet params must be base58, 32-44 chars.
- Phoenix calls are server-side with a 30-60 s cache. Honor `429` and `Retry-After`.

### F1. Airbag Replay: "What Airbag would have paid"

**Why it wins.** It uses real Phoenix liquidations from the last day, so a judge sees a stranger's actual loss next to what cover would have paid. It makes the product concrete in 15 seconds, and it is the only piece of the demo that is real market data rather than a simulator.

**Which competitor lacks it (evidence).** Tripwire imports only live positions (README "Phoenix import"). Halley's "court" and track record cover Pacifica/Hyperliquid fills and model calibration, not Phoenix liquidations or cover payouts. GapGuard replays hypothetical positions against past earnings gaps. Covered took a one-off snapshot of accounts near liquidation. None of the READMEs or pages I read shows a wallet's actual liquidations with a cover payout.

**Time box.** 4 h. Build `src/lib/phoenix/history.ts` once; F3 reuses it.

**Verified live today (GET, no key):**
- `GET /v1/users/{wallet}/positions?traderPdaIndex=0&status=closed&limit=50` (the `traderPdaIndex` param is **required**) returns `closeReason` (enum: `closed, reversed, liquidated, adl, marketSettled, takeProfit, stopLoss`), `side` (`long`/`short`), `avgEntryPrice`, `avgExitPrice` (the liquidation fill price), `entrySize`, `peakSize`, `openedAt`, `closedAt`, `netPnl`, with `nextCursor` paging.
- `GET /v1/users/{wallet}/liquidation-history?limit=50` returns `symbol`, `price`, `size`, `timestamp`, `signature`, `liquidatee` (a trader account key), `subaccountIndex`.
- Gotcha I hit: in `liquidation-history`, `side` is the **liquidation order's side**, not the position's. A liquidated short shows `LONG`. Use `positions[].side`.
- Example wallets I checked (public on-chain addresses; the UI shows only a truncated address, no names):
  - `HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU`: 3 SOL liquidations on Dec 5 (short 10.54 SOL entry 55.86 → 57.11, netPnl −13.48; short 25.49 entry 55.21 → 56.53, −34.46; long 52.16 entry 57.60 → 56.35, −67.21). Total −115.15.
  - `EHxXnewGRhgC5EXWKSSuSXwGMNhmKqkdeX2hNVZfnkRH`: 1 SOL short, 85.37 SOL, entry 54.52 → 57.14, −226.61.
  - `FqyPPkAgcbkeX1PVdMSzPbHeMUF6CYyzTViUnum296DF`: 2 BTC longs (0.1071 BTC entry 44,776 → 44,114, −73.88; 0.075 BTC, −51.51).

**What the numbers say (computed with σ_SOL = 0.85, `PRICE_MULT` 1.3, strike 0.5% before the liquidation price, payout = realized loss):** for the `HUByaw` wallet, rolling 1-hour cover at entry distance costs about **$34** (11%, 24% and 40% of each payout) against **$115** paid. A single 24h cover each time would cost about **$104** (88-91% of payout). This is a modelled estimate at the *entry* distance; real premiums rise as price nears the liquidation line, and survivor positions' premiums are not included. The UI must say so.

**Paste-ready dev instructions:**

> **F1: Airbag Replay (Sun night / Mon, 4 h, only after P0-1…P0-6 are green).**
> 1. `src/lib/phoenix/history.ts`:
>    - `fetchLiquidatedPositions(wallet)`: GET `/v1/users/{wallet}/positions?traderPdaIndex=0&status=closed&limit=50`, follow `nextCursor` up to **8 pages** (bots have thousands of rows; stop early), keep `closeReason === "liquidated"` and `marketSymbol ∈ {SOL,BTC,ETH}`. Expose `scannedPositions` so the UI can say "checked your last N closed positions".
>    - `fetchLiquidationEvents(wallet)`: GET `/v1/users/{wallet}/liquidation-history?limit=50`. Match each position to an event by symbol and `|closedAt − timestamp| ≤ 120 s` (tolerance unverified: probe on the three wallets above and tune). No match: still show the row, with "liquidation tx unavailable".
>    - Treat `404 {"error":"Trader not found"}` and `{"error":"User not found"}` as "no Phoenix account found for this wallet", not as errors.
> 2. `src/lib/replay/model.ts` (pure, no network): for each position, `loss = max(0, −netPnl)`; `liqPx = avgExitPrice`; `K = liqPx × 0.995` for a short, `liqPx × 1.005` for a long (same buffer as `CLAUDE_SPEC.md` §3.2); `payout = min(loss, MAX_PAYOUT_PER_COVER_USDC)`; price per $1 of payout `= clamp(RISK.PRICE_MULT × p_touch(S0 = avgEntryPrice, K, σ_asset, T), floor, 0.95)`, where `p_touch = 2Φ(−|ln(S0/K)| / (σ√T))` (the pricing function the keeper already uses; import it). Two scenarios: **A, rolling 1h**: `n = ceil(hoursOpen)` windows, `cost = payout × price1h × n`. **B, single 24h**: `cost = payout × price24h`. `net = payout − cost`. Show both. Default σ: SOL 0.85, BTC 0.55, ETH 0.65.
> 3. `GET /api/replay?wallet=` (zod, base58 32-44, P0-1 rate limit 10/min/IP, 60 s cache). Returns rows + totals + `asOf`. The route never takes prices from the client.
> 4. Page `/replay` (+ `/replay?wallet=`) with a paste field and 3 "Try a liquidated trader" chips from `src/config/replayExamples.ts`. Generate that list with `scripts/find-liquidated-traders.ts` on Monday (F3's tape → `getTransaction` → candidate account keys → `GET /v1/view/trader/{key}`, which returns `authority`). Seed it with the three wallets above. If the list is empty, hide the chips.
> 5. Each row: `SOL short · Dec 5, 11:24 AM CST`, entry → liquidation price, held-for, **Lost −$67.21** (crimson, badge `PHOENIX MAINNET DATA`), **Airbag pays up to $67.21 if price touches the strike (parametric)** (emerald), **Modelled cost:** rolling 1h ≈ $27.17, single 24h ≈ $61.46 (badge `MODELLED`), and a Solscan **mainnet** link for the liquidation tx. Totals strip on top.
> 6. Mandatory honesty block, visible without scrolling on 390 px: "Modelled, not a quote. Costs use your entry distance; real premiums rise as price nears your liquidation line. Shows liquidated positions only, not premiums for positions that survived. SOL, BTC and ETH only. Airbag pays on a price touch, not on your account's liquidation event."
> 7. CTA "Cover your next position" → `/?wallet=<wallet>`. Share card (reuse the 1200×675 canvas): "Phoenix liquidated {n}× in {span}. Lost ${L}. Airbag at my liquidation price pays up to ${payout}. Modelled cost ${cost}." Badges `MODELLED` and `PHOENIX MAINNET DATA`. **No wallet address on the card.**
> 8. No-liquidation state: "No SOL/BTC/ETH liquidations in the last {N} closed positions." with the three example chips.
>
> **Acceptance criteria**
> - [ ] `/replay?wallet=HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU` renders 3 SOL rows (live or from the fixture). Total loss within ±$0.05 of the fixture; rolling-1h cost within ±10% of $34; 24h cost within ±10% of $104.
> - [ ] A long and a short row use the right strike side (short: below the liquidation price; long: above) and the position `side`, not the event `side`.
> - [ ] Invalid, empty and "Trader not found" wallets show a calm message; a Phoenix 429 shows a retry.
> - [ ] The honesty block is visible at 390×844 and 1440×900 with no horizontal overflow; no forbidden hex colors.
> - [ ] No claim of "would have saved you" anywhere; the copy says "pays up to" and shows the modelled cost.
>
> **Tests**
> - Vitest: `p_touch` monotonic in distance and time; floor/cap; strike side; `ceil(hoursOpen)`; payout cap; model output on a recorded fixture (`tests/fixtures/phoenix/HUByaw-positions.json`, unit only); pagination stops at 8 pages; `side` handling; wallet validation; rate limit.
> - Playwright: the three example chips at both viewports; empty and invalid states; share-card PNG generates and has no address.
> - Smoke (real network, no mocks): `scripts/smoke-replay.ts` calls the live Phoenix API for the example wallets and asserts the shapes. Log the result in `PROGRESS.md`.

**Demo-video beat (18 s):** Open `/replay`, tap a "Try a liquidated trader" chip. Voice: "These are real Phoenix liquidations from the last day. This trader lost sixty-seven dollars. Airbag pays up to that on a price touch, and the cost is modelled right here, with the caveats on screen."

**Pitch line:** "We replayed real Phoenix liquidations: this is what Airbag would have paid, and what it would have cost, with the caveats shown."

---

### F2. Cash-Out Now: live cover value, sell back, and instant exit after a real touch

**Why it wins.** It makes "pays minutes after the wick, not tomorrow" literal, even for 1h and 24h covers, and it is a pm-AMM-only trick: cover is a tradeable YES token, so it can be sold. That answers the bounty's "why pm-AMM" and fixes Tripwire's biggest weakness (waiting until the next day at 16:00 UTC).

**Which competitor lacks it.** Tripwire's README lists claim-at-resolution only. Halley has a crowd buy/sell market but not a keeper that pulls the price to par on touch. I found no competitor with both. The sell-back state already exists in the live bundle (strings "EXITED EARLY", "You sold this cover back to the pool", activity "sold cover"); **what is new is the live value meter and the pull-to-par on touch.**

**Time box.** 3.5 h, **probe first (45 min)**. If the probe fails, ship parts (a) and (b) only, 1.5 h, and remove any "cash out at par" wording.

**Design (hypothesis, not verified):** after a *real* first touch the outcome is certain, so the fair YES price is about $1. The keeper buys YES in that pool until its price is at least 95%, bounded by the pool's own outstanding obligation. Holders can then `yesToUsdc` immediately. This also closes the "buy cheap YES after a touch" hole, because the price is already near par.

**Conflict to resolve:** `SOLVENCY_ANTIGAMING_SPEC` R-GUARD-2 and the regime backtest rules let the keeper **pull liquidity** in CRISIS. Do **not** apply that to a pool that has touched and has holders; pulling it would remove the exit. Order of operations on touch: halt new sales (R-HALT-2, already in P0-3) → pull price to par → keep the pool liquid until it resolves.

**Do not do this on demo (`:D`) pools.** The wick button is a simulated touch; letting it make the keeper spend mUSDC would turn it into a free-money faucet. On demo pools keep the existing choreography.

**Paste-ready dev instructions:**

> **F2: Cash-Out Now (Mon, 3.5 h; probe V7 first).**
> **Probe V7 (devnet, `scripts/probe-v7.ts`, real txs, no mocks):** on a **non-demo** standing pool with a small seed, buy cover from a test wallet, then force the pool's touched state in the keeper store (test environment only), run the pull-to-par step, then sell the cover with `swap(yesToUsdc)`. Record: pool price before/after, the holder's proceeds as a fraction of the payout, the keeper's net P&L after resolve, and the on-chain solvency invariant (`vault ≥ max(yesSupply + reserveYes, noSupply + reserveNo)`). **Pass:** proceeds ≥ 90% of payout, keeper net ≥ −2% of payout, invariant holds. If it fails, skip (c).
> **(a) Cover value meter (1 h):** in the policy panel show `Cover value now = quoteSwap(market, "yesToUsdc", yesBalanceRaw).out` (2% fee included), refreshed on the existing poll, and the market-implied touch chance from `marketState`. Label: "What the pool would pay you today."
> **(b) Sell back button (30 min):** make it visible in **ACTIVE and TRIGGERED** (not only after touch) with the exact quote and `minOutput`. Sell-back must stay available when sales are halted (R-HALT) and in CRISIS, since it reduces the pool's obligation. Copy: "Changed your mind? Sell this cover back to the pool."
> **(c) Pull-to-par on touch (1.5 h, only if V7 passes):** `src/lib/keeper/touchPar.ts` (pure planner + executor). On first touch of a **non-demo** `ABG:` pool: compute `usdcIn` with the existing 15-step `quoteSwap` search so the pool YES price ≥ `TOUCH_PAR_BPS = 9500`, spend ≤ `0.97 × outsideYesSupply` and never above the pool's own vault headroom, one swap per pool (idempotent by `marketPda:endTs`), skip if `keeperUsdc` would fall under the seed floor. Show "Cash out now: $X (or $Y at expiry in Zh)" and a "Cash out now" button.
> **Copy rules:** say "cash out in seconds after a touch (price near par, small fee and slippage)". Never say "instant full payout". Keep "claimable at expiry" visible as the exact alternative.
>
> **Acceptance criteria**
> - [ ] (a) and (b) work on a real armed cover on devnet; the value matches `quoteSwap` to the cent; the sell-back transaction is real and the burner pill updates.
> - [ ] V7 result is in `PROGRESS.md` with signatures. If it fails, (c) is not shipped and no copy mentions par.
> - [ ] (c) never runs on a `:D` pool; a second tick does not trade again; the keeper floor holds.
> - [ ] Sell-back works while the regime is CRISIS and while sales are halted.
>
> **Tests:** Vitest: planner hits the target price, respects the budget cap and the floor, is idempotent; value meter equals `quoteSwap`; halt/CRISIS do not block sell-back; demo pools never get a par trade. Playwright: arm → value updates → sell back → balance changes. V7 is the integration test.

**Demo-video beat (12 s, before any wick):** on the armed cover point at "Cover value now" and tap "Sell back" in a take that you cut. If V7 passed and a real touch happened on a standing pool, record that clip for the X cut instead.

**Pitch line:** "Cover is a pm-AMM token: sell it back any time, and after a touch the pool price goes to near par, so you cash out in seconds, not at expiry."

---

### F3. Wick Tape: real Phoenix liquidations, live

**Why it wins.** One real number on the first screen: how many positions Phoenix actually liquidated on SOL, BTC and ETH in the last 24h. It proves the need with data, and the proof strip (P0-5) is already above the fold.

**Which competitor lacks it.** None of the READMEs reads Phoenix's fills feed. Covered did a one-off snapshot of accounts near liquidation (Dec 4: 286 within 10%), not a live feed.

**Time box.** 1.5 h. Cheapest, so build it first.

**Measured today (about 12:30 PM CST, last ~24h, liquidation fills):** SOL 368 fills, $1.32M; BTC 532, $1.83M; ETH 69, $0.10M; about 970 fills and $3.3M together. These are fill rows, not unique traders, because one liquidation can have several fills. **Sign rule, verified on two samples:** `baseQty > 0` means a short was liquidated (the liquidation buys back); `baseQty < 0` means a long was liquidated.

**Paste-ready dev instructions:**

> **F3: Wick Tape (Sun night, 1.5 h).**
> 1. Keeper job (every 10 min, not on page load): for each of SOL, BTC, ETH call `GET /v1/trades/{SYM}/fills?limit=500&startTime=<now−24h>` and follow `nextCursor` (SOL needs about 21 pages, BTC about 25). Count rows with `instructionType === "LiquidateViaMarketOrder"`; sum `abs(quoteQty)`. Store `{asOf, byAsset:{SOL:{fills,notionalUsd},…}, latest: last 20 rows (time, asset, direction liquidated, price, signature)}` in the same store as `/api/keeper/state`. Cap at 80 requests per run; honor `Retry-After`.
> 2. Add to `/api/keeper/state` and `/api/health`: `tape` (and its `asOf`).
> 3. UI: one line in the proof strip: "Phoenix liquidations, last 24h: {fills} fills · ${notional} · SOL {n} · BTC {n} · ETH {n}" with an `asOf` timestamp and the label `PHOENIX MAINNET DATA · liquidation fills`. A "Latest liquidations" list (10 rows): time CST, asset, "short liquidated"/"long liquidated", price, Solscan **mainnet** link. If the job has not run or failed, show "unavailable", never 0.
> 4. Optional (cut first): a "Replay this trader" button per row that calls `/api/tape/trader?sig=` (RPC `getTransaction` with the server-side RPC key → candidate account keys → `GET /v1/view/trader/{key}` → `authority`) and opens `/replay?wallet=`.
>
> **Acceptance criteria:** [ ] the numbers match a manual recount within 2% on a fixture and the live API; [ ] sign rule verified against `positions[].side` for 3 rows in `PROGRESS.md`; [ ] stale (`asOf` older than 30 min) shows "stale", not the number; [ ] request budget respected.
> **Tests:** Vitest: pagination, 24h cut-off, sign rule, notional sum, stale handling; Playwright: the strip renders at both viewports.

**Demo-video beat (6 s):** the first frame: "In the last 24 hours Phoenix liquidated SOL, BTC and ETH positions about nine hundred and seventy times. Airbag is for the next one." (read the live number).

**Pitch line:** "Phoenix liquidates a SOL position about every four minutes. Airbag is for the next one."

---

### F4. Proof of Solvency + Crash Test (`/safety`)

**Why it wins.** Nathan's biggest question was "will this actually work through crashes". This page lets a judge see, and re-check on Solscan, that every open pool is funded, and run a crash scenario on the live pools. It turns the solvency spec and the regime backtest into something visible.

**Which competitor lacks it.** Tripwire's README admits its keeper ran dry on Dec 3 and shows only a per-pool capacity guard. oxelmour's decisions doc has a keeper-health indicator and a 25% cap, with no public URL to check. I found no ledger plus crash test anywhere.

**Time box.** 3 h. It extends the P0-3 "Risk rules" panel and the P0-5 `/stats` data, so reuse those objects.

**Paste-ready dev instructions:**

> **F4: `/safety` (Mon, 3 h).**
> 1. `GET /api/safety` (read-only, 15 s cache, uses the keeper's list of open `ABG:` market PDAs; never `fetchAllMarkets`). Per pool: `marketPda`, strike, expiry, **backing** = USDC balance of `client.marketVault(market)` (`getTokenAccountBalance`), **outside YES** = YES held by non-pool holders (compute from the `yesMint` supply and `reserveYes` rescaled to now; **confirm the definition with probe V1 before showing a "fully backed" badge**), **LP seed**, **max payout owed if touched** = outside YES, **max LP loss** = owed − premiums collected, bounded by the seed. Global: total owed vs keeper capital, share per side (cap 40%), global seed cap (60%), regime, halt reason, keeper SOL runway in days (`keeperSol / 7-day burn`).
> 2. Page `/safety`: a table of those numbers, each with a Solscan (devnet) link; a headline badge **FULLY BACKED** only if every open pool satisfies `backing ≥ owed`, **UNKNOWN** if any RPC read fails, **UNDERFUNDED** otherwise. Never default to green.
> 3. **Crash test** control: shock buttons −10% / −20% / −30% (long cover) and +10% / +20% / +30% (short cover) over 1h. Use the same engine as `scripts/stress-sim.ts` (P0-3): mark pools whose strike is inside the shock as touched, then show total payouts, the keeper capital left, per-pool LP loss, and "every payout covered: yes/no". Label: `SIMULATION ON LIVE POOL STATE`.
> 4. A "Backtested on real SOL data" box with only the numbers in `REGIME_BACKTEST.md` §6 and the line "Backtest, not a promise. Demand was assumed."
> 5. Nav: link from the footer and from `/stats`. Add `/safety` to the proof strip as "Solvency ledger".
>
> **Acceptance criteria**
> - [ ] The badge, backing and owed figures match a manual Solscan check for 3 pools (record in `PROGRESS.md`).
> - [ ] Failing RPC reads give UNKNOWN, never green; a forced underfunded fixture gives UNDERFUNDED.
> - [ ] The −30% crash on the live state finishes in under 1 s and agrees with `scripts/stress-sim.ts` on the same fixture.
> - [ ] Works at 390×844 and 1440×900 without horizontal scroll.
>
> **Tests:** Vitest: ledger math on fixtures (funded, exactly funded, underfunded, RPC failure); crash-test engine equals the stress-sim output; badge logic; invariants I1-I6. Playwright: render, shock buttons, Solscan links.

**Demo-video beat (14 s):** `/safety`: "Every cover is its own funded pool. Check the ledger and the Solscan links. Now drop SOL thirty percent: payouts covered, and here is what underwriters lose." Say plainly that the keeper still resolves (the trust note stays).

**Pitch line:** "Don't trust us; check the ledger, then crash it."

---

### F5. Guardian: auto-cover for a watched Phoenix wallet (stretch)

**Why it wins.** It turns Airbag from "a button" into "set once and forget", and every auto-cover is a real pm-AMM trade, so it feeds the traction criterion. It reads like an agent, which judges notice.

**Which competitor lacks it.** Halley's guard key acts on Pacifica/Hyperliquid positions (reduces risk); it does not buy cover and it does not read Phoenix. GapGuard's Autopilot is the closest idea on Phoenix, but it fires a pre-signed reduce-only cut before a scheduled event; it does not buy cover. Abhaya auto-renews inside its own venue. Airbag already has auto-renew while the tab is open; I found nobody who buys cover automatically for newly detected Phoenix positions. Say "automatic cover", not "first automatic protection".

**Time box.** 4 h. **Only if F3, F1 and F2 are done and P0 is green by Mon 1 PM.** Honest limits: it works while the tab is open, uses burner test funds, and has hard caps.

**Paste-ready dev instructions:**

> **F5: Guardian (Mon, 4 h, stretch).**
> 1. A "Guardian" switch on Get Covered when a wallet (real or demo) is loaded. Off by default; turning it on shows what it will do and its caps.
> 2. Client poller (every 15 s, paused when the tab is hidden) over the existing `/api/phoenix/position` (cached server-side). Maintain `positionKey = authority:symbol:side:entryRounded`. When a **new** position appears, or an uncovered one's liquidation distance falls under 5%, call the normal `/api/cover/quote` (server-verified, HMAC) then buy with the burner. Defaults: window 1h, share 80%.
> 3. Caps (config): ≤ 3 auto-covers per hour, ≤ 5 per day per wallet, total premium ≤ `GUARDIAN_MAX_PREMIUM_USD_DAY` (default $25), stop if mUSDC < $5 or regime ≠ NORMAL. One cover per `positionKey` per window. A localStorage lock stops two tabs from double-buying. Reuse the "never more than 1.5× the first premium" rule from auto-renew.
> 4. Strip: `GUARDIAN ARMED · watching N position(s) · tab must stay open` with a log of each action (time, position, premium, tx link) and a stop button. Browser alert on each action (existing alerts).
> 5. "Cover all N positions" button (max 3, sequential, same checks).
> 6. Demo: a **DEMO TOOL** button "Simulate: open a 25x SOL long" adds a demo position to the watched set so Guardian arms it live. Badge `SIMULATED · DEMO`.
>
> **Acceptance criteria:** [ ] caps and the lock hold under a 2-tab test; [ ] a new demo position is armed within 20 s; [ ] Guardian never buys without the toggle; [ ] real positions go through the server-side margin check (P0-3); [ ] the "tab must stay open" copy is visible.
> **Tests:** Vitest: position-set diff, idempotency by `positionKey`, each cap, stop conditions; Playwright: toggle on → simulate → armed → log entry → stop.

**Demo-video beat (10 s, for the X cut or the long cut if time allows):** toggle Guardian, tap "Simulate: open 25x SOL long", watch "Guardian armed it: $X premium".

**Pitch line:** "Set it once. Airbag arms every new Phoenix position for you."

---

### F6. Cover Link + Embed: Airbag as a URL

**Why it wins.** It gives the Phoenix judge a concrete integration: a "Cover this position" button is one link, and the card embeds with one line of HTML. It also makes Replay and the tape linkable.

**Which competitor lacks it.** I found no embeddable cover card or deep link in the scan. oxelmour's "One Airbag for every perp" is an in-app import. GapGuard has a JSON risk API and Blinks (risk checks, not cover). Odds has chart embeds (not insurance).

**Time box.** 2.5 h.

**Conflict to watch:** `DEV_POLISH_ROUND.md` P1-4 adds security headers. The embed needs `frame-ancestors *` on `/embed*` only; every other route keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY`.

**Paste-ready dev instructions:**

> **F6: Cover Link + Embed (Mon, 2.5 h).**
> 1. `/?wallet=<authority>&symbol=SOL` auto-loads that wallet's Phoenix position (the existing paste flow, read-only) and scrolls to the quote. `&autostart=1` focuses the Activate button; it never buys by itself.
> 2. `/embed?wallet=<authority>&symbol=SOL` renders a compact card (target 360×220): position row (symbol, side, leverage, distance to liquidation), "Cover this for $P → pays up to $Y (1h window)", and a button "Get cover on Airbag" that opens `/?wallet=…&autostart=1` in a new tab (`target="_blank" rel="noopener"`). **No signing and no burner inside the iframe.** The quote shown there is indicative and says so ("estimate; final quote on Airbag").
> 3. `/embed/docs`: the iframe snippet, a plain link button snippet, and one paragraph: "Add Airbag cover to any perp UI with one URL."
> 4. Headers: `/embed*` sends `Content-Security-Policy: frame-ancestors *`; all other routes keep deny. Add a Vitest header test for both.
> 5. Server side re-reads Phoenix state (read-only, rate-limited, 30 s cache). Invalid wallet, no position and `liquidationPrice.ui === "-1"` each show a calm empty state.
>
> **Acceptance criteria:** [ ] a test host page embeds `/embed` at 360×220 with no overflow; [ ] `/embed` is framable and `/` is not (header test); [ ] no wallet keys or localStorage reads in the embed bundle; [ ] `/?wallet=` works from a cold load at both viewports.
> **Tests:** Vitest: header split, wallet validation, empty states; Playwright: embed in an iframe host page; deep link cold load.

**Demo-video beat (8 s, README and X cut):** show the one-line iframe snippet and the card rendering inside a test page. Voice: "Any perp front end can add Airbag with one line."

**Pitch line:** "Cover is a URL: Phoenix can put an Airbag button on every position row."

---

## 5. Parallel build plan (no time boxes)

Nathan's call (Dec 5): no time constraints. Build all six features as soon as possible, in parallel Claude sessions. Ignore every "(Sun night, x h)" / "(Mon, x h)" tag in section 4; those were old estimates, not limits. The only fixed date is the hackathon itself: submit Tue Dec 8 by 3 PM CST.

| Session | Work | Starts when |
|---|---|---|
| **1** | The P0 list in `DEV_POLISH_ROUND.md` | Now |
| **2** | **F3 Wick Tape**, then **F4 `/safety`** | Now (F4 reuses `scripts/stress-sim.ts` from P0-3; stub it if P0-3 isn't merged yet) |
| **3** | **F1 Airbag Replay**, then **F6 Cover Link + Embed** | Now (F6 reuses the P0-6 `?wallet=` flow) |
| **4** | **F2 Cash-Out Now** (run the V7 probe first), then **F5 Guardian** | Now |

**Merge rules for parallel sessions:** each session works on its own branch, keeps to its own files where it can, rebases on main before merging, and merges only when the full test suite and gate are green. P0 fixes win any merge conflict. Re-run the whole gate after every merge.

**Before submitting:** anything not green and deployed by Tue Dec 8 ~1 PM CST stays behind a flag (off) so the submitted build is stable. Nothing is cut from the plan; unfinished work just ships after.

**Never ship broken:** P0-1, P0-2, P0-3 items 1-5, P0-5 and P0-6 must stay green after every merge.

**Overlaps to reuse, not rebuild:**
- F3 feeds the P0-5 proof strip and `/api/health`.
- F4 extends the P0-3 Risk rules panel and `scripts/stress-sim.ts`.
- F1 reuses the keeper's pricing function and the share-card canvas.
- F6 depends on the P0-6 `?wallet=` paste flow.

---

## 6. Demo video re-cut (target 1:55, under the 2:00 limit)

The existing script in `DEMO_VIDEO_SCRIPT.md` keeps its hero. Replace its Underwrite/Protect clicks with the new labels (Get Covered / Earn Yield) once P0-4 ships, and shorten as follows. Nathan records only after the dev confirms the final labels and which features shipped.

| Time | Beat | Notes |
|---|---|---|
| 0:00-0:08 | Hook: 25x SOL long gets wicked, "One tap, and the liquidation pays you." | As before. |
| 0:08-0:14 | **F3 stat**: "Phoenix liquidated about N positions in 24h." | Read the live number. Skip if F3 didn't ship. |
| 0:14-0:34 | Activate Airbag, open the tx on Solscan. | Shorten the existing beats. |
| 0:34-0:52 | **Hero**: Simulate wick → AIRBAG DEPLOYED — PAYOUT LOCKED. | Unchanged. |
| 0:52-1:00 | Share card, Post to X. | Shorter. |
| 1:00-1:18 | **F1 Replay**: tap a liquidated trader. | Show the honesty block on screen. |
| 1:18-1:34 | **F4 `/safety`**: ledger and the −30% crash test. | Say the keeper still resolves. |
| 1:34-1:46 | Earn Yield in one sentence over the page. | Cut if long. |
| 1:46-1:55 | Close: "One tap and your liquidation pays you. Airbag for Phoenix." | |

F2, F5 and F6 go in the 30-second X cut, the README and the submission text, not the 2-minute video. If a feature did not ship, remove its beat and keep the rest.

---

## 7. Parity gaps (what others have that we lack; not differentiators)

Judges compare side by side, so these are worth the small effort if time is left, after the six above:
- **Fair-price chip** (Tripwire and Halley both show model price vs pool price): a 1 h item using the keeper's `p_touch` and the live `quoteSwap` price, labelled cheap / fair / expensive.
- **Calibration/track record** (Halley, GapGuard `/record`): the REGIME_BACKTEST §6 summary on `/safety` covers most of this.
- **Resolution evidence page** (Tripwire `/evidence`): P1-1/P1-2 `/proof` and policy permalinks.
- **UI default window:** set the default to **1h**, not 24h (see the Replay finding).

---

## 8. What I could not verify

- **Live Airbag features** (auto-renew, alerts, sell-back, Post-to-X) were read from the live JS bundle strings, not clicked.
- **Competitor UIs** are client-rendered; I did not operate any. Tripwire `/stats` and Halley's app show placeholders without a browser. ShieldPerp's World ID claim is README-only. oxelmour has no public URL I could find. Whether each project actually submitted is unknown until Dec 8.
- **Replay data joins:** I verified `positions` and `liquidation-history` on three wallets, but not the ±120 s match tolerance, not wallets with `traderPdaIndex > 0`, and not how well `netPnl` stands in for margin (it includes fees and funding; `PositionSummary` has no collateral field).
- **Tape:** fills are fill rows, not unique traders; the sign rule is verified on two samples only; Phoenix's rate limits are unknown; the 24h numbers are a snapshot from about 12:30 PM CST.
- **F2 cash-out at par:** the mechanics are a hypothesis. Probe V7 decides. pm-AMM's own sell path (`yesToUsdc`) is confirmed in the SDK reference.
- **F4:** the definition of "outside YES" and complete-set backing must be confirmed by the existing probe V1.
- **Commitment Vault:** who becomes `market.authority` and can resolve is not documented in `llms.txt`.
- **Phoenix WebSocket `liquidations`:** the schema `LiquidationsSubscriptionRequest` exists, but the channel is not in the documented supported-channels table, so I did not rely on it.
- I used the public Solana mainnet RPC for one read-only `getTransaction`; the dev should use the Helius/OrbitFlare key.

---

## 9. Post-hackathon ideas

1. **Telegram + Blink alerts.** A bot (Nathan creates the token) that DMs "your Airbag deployed" and a Solana Action link to cover a position straight from X. Telegram is table stakes (Halley, GapGuard), so do it right after the hackathon, not before.
2. **Crowd-funded underwriter pools via pm-AMM Commitment Vaults.** `createVault` → `vaultCommit` → `launchVaultMarket`: LPs commit first and the market launches only when a target is met. First verify who the launched market's authority is, so the keeper can still resolve. It also pairs with the Souvenir token-tax plan for liquidity.
3. **Cover for every venue.** Import positions from Jupiter Perps, Pacifica and Hyperliquid (Halley and oxelmour read them), with Phoenix still first, and cover tranches (senior/junior LP risk) once the V5 liquidity-pull probe passes and an audit is funded.
