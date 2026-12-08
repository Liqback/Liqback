> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag: MASTER DEV HANDOFF (one ordered plan for every open item)

Written Sun Dec 6 2026, about 7:40 AM CST, by Grok Bot for Nathan. **This replaces the to-do lists in the older docs.** Those docs stay as the detailed specs that each block points to.

**State checked:**
- `main` = `e2ac717` (pushed 5:01 AM CST Dec 6; nothing newer). `f9fa3f6` ("pulled" on /safety) is **not pushed**.
- Live site and keeper `0.1.0+e2ac717`.
- At 7:35 AM CST, `/api/health` returned **503 red**: standing 0/6, SOL/BTC/ETH all CRISIS, keeper 13.79 SOL.
- `/guide`, `/leaderboard` and `/sitemap.xml` return 404. Read-only checks, nothing changed.

**Tell your dev:** "Read docs/MASTER_DEV_HANDOFF.md. Run the sessions in §2 in parallel, A, B and C first. Merge only on green. Do the §4 checklist on Tuesday."

---

## 0. Fixed dates and decisions (already made, don't re-ask)

**Dates:**
- **Submission closes Tue Dec 8, 3:00 PM CST.** Anything not green by about 1 PM Tue ships behind its flag, set off.
- **Repo public about 1 PM Tue**, after the full-history secret scan.
- **Search indexing on at submission** (about 1:30 PM Tue), before any public post.
- There are no other time boxes: parallel Claude sessions, as fast as possible.

**Decisions:**
- Stay private until the Dec 8 public devnet beta. No private testers.
- **No token until after the hackathon results.** The only token copy allowed anywhere is "Token boost: not live". Remove anything beyond that, and keep the "NO TOKEN" footer.
- Guardian devnet cap is $60/day (mainnet $25). Done.
- P-W2 is chosen, so Y4 tranche deposits stay off until after Dec 15.
- The strike nearest the liquidation price, both sides. Done.
- Binance BTC/ETH calibration is approved. The numbers are in PAUSE_REDUCTION_SPEC: BTC 0.75, ETH 0.80.
- Posting account is @AirBagTrade. Nathan approves every outside post.
- Mainnet waits for prize or grant money. Real-money items are in §3, post-submission.

**Ground rules for every session:**
- One branch per session. Merge only on green: typecheck, lint, vitest, and playwright desktop + phone.
- Keeper changes need a green devnet smoke.
- **No e2e against the live keeper wallet**, except one final pre-submission smoke.
- Nothing hides or fakes live state. Sandbox is always badged.
- Never use keeper funds or Nathan's wallet in tests.

---

## 1. Already shipped (dropped from the plan, verified at e2ac717 or live)

**Safety and money:**
- Pull on touch; halt zone, crisis pull and minimum price (the 30 s pull of 12 pools was proven live at 6:30 AM CST today).
- The resolver reads the exact window and retries.
- Demo pools are isolated from the real seed; separate sandbox caps.
- Pyth staleness check (Pyth is off).
- Security headers.
- Health split for swaps after a touch.
- Smoke miscount and seed adoption; store archive; 1-minute σ.

**Copy and pages:**
- Token copy reads "not live"; honest copy fixes; the "Pool not found" page.
- The Get Covered and Earn Yield nav; the proof strip; public `/stats`; Wick Tape.

**Features:**
- Replay; Cash-Out; `/safety` Proof of Solvency.
- Guardian ($60); Cover Link and Embed (`/embed/docs`).
- Payout and Replay share cards with Post to X.
- Earn Yield panel: the house book with Safe/Boost, the waterfall module, ledger and epochs (YIELD Y1–Y3).

**Tests:** 1,218 unit and 146 browser, all passing.

---

## 2. Parallel Claude sessions (ordered by priority; run as many at once as you have sessions)

Legend: **P0** = costs the prize or breaks the demo; **P1** = judge-visible; **NTH** = nice-to-have, behind a flag.

| # | Session | Priority | Depends on | Spec |
|---|---|---|---|---|
| A | Judge-proof crisis + health amber | **P0** | — | FINAL_SWEEP §3, §7 A |
| B | Keeper SOL runway + ops | **P0** | — | FINAL_SWEEP B2, §7 B |
| C | Pause reduction (calibration → risk modes) | **P0** (C1) / P1 (C2–C4) | A (shares the health mode) | PAUSE_REDUCTION_SPEC §6 |
| D | Tester path: faucet fallback + copy/polish | **P0** (D1) / P1 | — | FINAL_SWEEP B6–B12, P2; launch-assets README |
| E | Guide, tour, judge quick-start | **P0** (E1 `/guide#judges`) / P1 | — | GUIDE_AND_TOUR_SPEC T1, T2, §6 |
| F | Share cards v2 (+ spoof fix) | **P0** (F1 small fix) / P1 | — | SHARE_CARD_SPEC §6 |
| G | Gap features vs competitors (G1–G3) | P1 | — | §2.G below |
| H | Social layer: profiles + leaderboard | NTH (flag `SOCIAL_ENABLED`) | F (share snapshots) | SOCIAL_SPEC §6 |
| I | Yield leftovers | P1 / NTH | — | YIELD_SPEC Y5 |
| J | Brand + launch meta (Milo) | **P0** at submission | E (screens) | launch-assets/README.md |
| K | Submission package | **P0** Tue | everything green | FINAL_SWEEP §7 E |
| L | Video recording | **P0** | A, C1, D1 live and markets calm | RECORDING_KIT.md, DEMO_VIDEO_SCRIPT.md |
| M | Roadmap line: multi-venue next | P1 (tiny) | E (if put on /guide) | §2.M below |

### SESSION A — Judge-proof crisis (keeper + site) · P0
This is Milo's finding 1: health is 503 red with 0 of 6 standing pools, live right now.

```
1. keeper/standing.ts standingStatus(): heldEmpty + heldUntil. keeper/health.ts:193: when every empty standing slot
   is held (crisis/regime/hold) → warn("standing", "…closed by the crisis rule until ~HH:MM CST (by design)"), not page.
   mode:"normal"|"safety-pause"; /api/health 200 in safety-pause, 503 only for real red. Tests: all-CRISIS + 0/6 →
   amber; low-SOL empty → red; past heldUntil still empty → red.
2. keeper /state: per-asset crisis {since, trigger, poolsPulled, pullLatencySecs, earliestResumeTs|null}.
3. Site: one amber banner "Circuit breaker on — Airbag's safety system is working" (FINAL_SWEEP §3 J2), per-asset
   chips (merge with PAUSE spec §4.5 — same component), never red.
4. /safety: Crisis log (J5) with today's 6:30 AM CST pull as entry 1; B7 summary line; "touched · settles YES (no cover
   held)" in ink; badge "FULLY BACKED · SAFETY PAUSE". Merge f9fa3f6 ("pulled").
5. J3 sandbox during a circuit breaker: PROFILE=devnet && DEMO_IN_CRISIS=true → demo-only bypass of crisisBlock/
   regimeBlock; crisis pulls skip :D pools; halt zone/last-minute/wick-guard/sandbox caps unchanged; test that
   mainnet-beta refuses. Badge "SANDBOX · runs during the circuit breaker · test mUSDC · simulated wick".
6. J3 fallback Preview mode (recorded devnet cycle, "not a live trade").
7. J4 indicative price row while paused (never when σ/price stale); Activate reads "Paused by circuit breaker".
8. e2e CRISIS fixture variants (phone + desktop) so CI never waits on the market again.
```

### SESSION B — Keeper SOL runway + ops · P0
```
1. Stop e2e on the live keeper (local validator or a 2nd devnet keeper). Keep one final production smoke only.
2. Sandbox pool reuse: join an open untouched :D pool (same asset/side/window, ≥70% time left, strike ±0.5%).
3. runway.ts: (sol − KEEPER_MIN_SOL)/perDay; health warn <5 days, page <2.
4. Trace the 0.048 SOL that left 6:59→7:08 AM CST Dec 6 with no event.
5. NATHAN: top up to ≥30 devnet SOL by Mon evening (faucet.solana.com via GitHub, or ask the Predict team).
   Target ≤1.5 SOL/day. Daily keeper-SOL line in PROGRESS to Dec 15.
```

### SESSION C — Pause reduction · C1 P0, C2–C4 P1 (replaces FINAL_SWEEP session C)
This is Nathan's "cover paused is on a lot". Measured: over the last 12 months, BTC was hard-paused 5.3% of the time and ETH 7.0%. Over Dec 1–6, BTC was paused 51%. With the full design, that drops to BTC 0.9% and ETH 1.9% over 12 months, and BTC 30% for Dec 1–6 (simulated). There were 0 underfunded pools in 840 runs per rule set.

**Status, Dec 6 (evening): only C1 is live** (the BTC 0.75 / ETH 0.80 bases). C2–C4 (the SURGE tier, surge pricing, the crash guard) are built behind `RISK_MODES_V2`, which is off on `main` and on the deployed keeper, so the "full design" figures above are proposed and simulated, not what the live site does. The "measured" 5.3% / 7.0% / 51% are at the old bases (BTC 0.55, ETH 0.65); at the live bases the same study gives BTC 2.15% and ETH 4.18% over 12 months and BTC 34.5% for Dec 1–6 (`calOnly` in `docs/pause-study/results-modes-final.tsv`). The 840-run LP grid covers the old-base rules and the full design, 840 runs each; the live combination (strict rules at the new bases) was not run through it.
```
Paste PAUSE_REDUCTION_SPEC §6 (steps P1–P5). C1 = P1 calibration alone (DEFAULT_VOL SOL 0.85 / BTC 0.75 / ETH 0.80)
— ship first, by itself. C2 = risk modes (SURGE tier, fresh 60-min breach, 24h crash guard, 1.5% ELEVATED halt zone,
45-min standing hold) behind RISK_MODES_V2. C3 = per-asset chips + SURGE copy (shared component with A3). C4 = tests +
scripts/pause-backtest.ts CI gate.
```

### SESSION D — Tester path + copy/polish · D1 P0, rest P1
Milo's finding 2: a tester following the 5-step card today hits "SOL cover paused" plus a disabled Activate, because the Predict devnet faucet rate-limits the burner. The pause half is fixed by A and C. This session fixes the faucet half.
```
D1 (P0) Faucet fallback (FINAL_SWEEP B6): on a Predict faucet 429 show "Test funds are rate-limited by Predict's
   faucet. [Get test funds from Airbag]" → keeper route sending 250 mUSDC + existing gas grant (1/wallet, 20/h,
   0.1 SOL/day, keeper/gas.ts-style buckets); retry after retry-after; no red dot while waiting; fund lazily on the
   first Try it now / Get Covered tap, not on every page load (P2-3). Activate must never be disabled for a funding
   reason without saying why + the fallback button. Playwright: faucet 429 fixture → fallback → Activate enabled.
D2 Home strip: "Payout locks the second it's touched. Cash at expiry, from 5 minutes." (+ optional "or cash out now").
D3 Replay net line "Net with rolling 1h cover: +$X vs no cover (modelled)"; lead with 1h. Default cover window 1h.
D4 /earn disclaimer "(Nov 2022 – Dec 2026)" (EARN_COPY + e2e pin). Remove any token-boost copy beyond "Token boost:
   not live".
D5 Risk Rules: "$5,000 per visitor pool · $1,000 per standing pool" from config.
D6 src/app/not-found.tsx branded 404 (links Get Covered / Earn Yield / Safety / Replay / Guide).
D7 Policy page times "before 4:37 PM CST, Dec 6". D8 /stats "UNIQUE COVER BUYERS" vs "UNDERWRITER WALLETS".
D9 Phone sticky jump chips (Cover · Replay · Safety · Earn); wallet pill offers "Connect Solflare".
```

### SESSION E — Guide, tour, judge quick-start · E1 P0, rest P1
```
Paste GUIDE_AND_TOUR_SPEC T1 (7-step tour, "Take the tour" button, phone bottom sheet) and T2 (/guide with #judges,
#get-covered, #earn, #safety, #why-paused, 12 FAQs, glossary) + §6 Playwright tests. E1 (P0) = /guide#judges 60-second
path that needs no purchase for its first four stops. Update #why-paused with the SURGE / circuit-breaker wording from
PAUSE_REDUCTION_SPEC §4.5. Put Replay in the nav or on Home (guide finding). Retake guide screenshots once markets have
been calm ~1 h.
```

### SESSION F — Share cards v2 · F1 P0, rest P1
Nathan's "share your results / win or loss as a nice photo for X".
```
Paste SHARE_CARD_SPEC §6. F1 (P0, small): /api/og/payout must ignore payout/cost/lev from the URL (today anyone can
post a preview of a real pool claiming any payout up to the cap). Then: four cards (Paid out · Covered and safe ·
Replay "would have saved" · LP epoch result), 1200×675 + 1080×1350, /s/<id> share URLs with link previews, signed
opt-in, server-verified records only, honest badges, never APY.
```

### SESSION G — Gap features vs competitors · P1 (pick in this order)
These came from COMPETITOR_SCAN (Tripwire `/stats` and `/evidence`, Halley's fair-price display, GapGuard and Halley `/record`) and from REAL_MONEY C1.7.
```
G1 Claim Center (REAL_MONEY 1.7 is still open; 8,465 test USDC sat unclaimed): a wallet-pill badge "You have $X to
   claim", one-tap "Claim all" (batched txs, one per pool), and a banner on the policy page after settlement. A keeper
   sweep that claims on users' behalf stays post-hackathon (it needs the key split). Tests: fixture with 3 claimable →
   Claim all → 0.
G2 Fair-price chip on the quote: pool price vs model p_touch at σ_eff → "cheap / fair / rich" with the two numbers on
   tap (Tripwire and Halley show this; we have both numbers already). Hidden when σ/price is stale.
G3 /proof — receipts + calibration record: every resolved live pool (touch price/time/memo, resolve tx, payout txs)
   with a filter, plus a reliability chart "model said X% chance to touch → Y% touched" across the 327 resolved
   pools, binned (Halley and GapGuard have a /record; ours is on-chain). Links from /safety and the footer, not the
   header. Includes scripts/verify-resolution.ts (DEV_POLISH P1-2).
```

### SESSION H — Social layer · NTH (flag `SOCIAL_ENABLED`)
Nathan's leaderboard and profile/history, "without cluttering".
```
Paste SOCIAL_SPEC §6: /u/<wallet> profiles (opt-in name, identicon, short wallet default, private toggle), ONE
/leaderboard page (Saved by Airbag · Safety streak · Top underwriters when ≥5), weekly reset Mon 00:00 CST,
farm-proof (linked Phoenix mainnet position, caps, funder-cluster + self-dealing exclusions, sandbox/test/keeper
excluded), never ranks by $/leverage/PnL; footer "Leaderboard" + wallet-pill "My profile" only; Wick Tape payout
interleave; localStorage Watch. Ship OFF if not green by ~1 PM Tue.
```

### SESSION I — Yield leftovers · P1/NTH
```
I1 Y5 backtest gate in CI if not already there (ci.yml is 473 bytes; verify). Merge with C4's pause-backtest gate.
I2 Y4 tranche deposits stay OFF (P-W2) until after Dec 15. The /earn epoch close (6 PM CST) must keep running.
I3 After the first epoch closes (Dec 6 6 PM CST): check the public daily proof of the split renders.
```

### SESSION J — Brand + launch meta (Milo's findings 3 and 4) · P0 at submission
Milo's assets are in `launch-assets/` (README lists every file, alt text and post).
```
J1 Palette: DECIDED Dec 6 by Nathan. #FF4D00 is THE accent. Milo re-exported 09-avatar and 02-x-header in #FF4D00
   (on obsidian #0B0E14, X profile only, not in the product); they're live on @AirBagTrade. No site colour change needed.
J2 At submission (~1:30 PM Tue, with indexing): remove `noindex, nofollow` (SEARCH_INDEXING=true, robots.ts allow,
   add src/app/sitemap.ts). Use launch-assets/03-og-link-preview-1200x630.png as src/app/opengraph-image.png — delete
   src/app/opengraph-image.tsx in the same commit (Next.js can't have both). Add twitter:site @AirBagTrade
   (metadata.twitter.site in layout.tsx; snippet in launch-assets/README.md). Allow Twitterbot in robots now so X
   previews render for shares (also SHARE spec).
J3 Verify after deploy: curl the head for og:image (1200×630), twitter:card summary_large_image, twitter:site; run the
   X card validator by posting nothing — just open a /s/<id> in X's composer preview (Nathan, no post).
```

### SESSION K — Submission package · P0, Tue (Nathan approves each outside-facing step)
```
1. Secret scan of full history (gitleaks --log-opts="--all"; trufflehog --only-verified). Rotate anything found.
   Then Nathan flips the repo public ~1 PM CST; set NEXT_PUBLIC_SOURCE_URL.
2. README top: "▶ Watch the 2-min demo", judge note (FINAL_SWEEP §3 J6), "Built from scratch during the hackathon
   (first commit Dec X)", LMSR + parimutuel named in "Why a pm-AMM", link /guide#judges.
3. Submission text: "Airbag for Phoenix — liquidation cover priced by Predict's pm-AMM"; links (live, repo, video);
   pm-AMM markets created/resolved on-chain (read /stats at submit time); the Dec 6 crisis-pull proof; honest
   traction numbers from /stats.
```

### SESSION L — Recording (the dev makes the videos, per Nathan) · P0
```
Follow RECORDING_KIT.md + DEMO_VIDEO_SCRIPT.md. Record only when /safety has shown SOL NORMAL for ~1 h, health is not
red, and the keeper is topped up. Hero shot: Activate → simulated wick → "Payout locked" → share card (Session F) →
claim. Add the 6–8 s Dec 6 crisis-pull beat ("BTC +5.4% in an hour: liquidity pulled from 12 pools in 30 s").
Milo's launch clips (launch-assets/airbag-launch-clip-1920x1080.mp4 and -1080x1080.mp4) have steps 4–5 as labelled
stills because Activate was disabled; re-record them once cover is live with the commands in launch-assets/README.md
(src/video_record.py 1920 1080 vid169 / 1080 1080 vid11, then src/vid_cards.py, src/build_video.sh 169|11).
```

### SESSION M — Roadmap note: multi-venue next · P1 (tiny, copy only)
Nathan's Dec 6 decision: multi-venue (Drift, Jupiter Perps, Hyperliquid) and the token wait until **after release**. Do not start any integration. Show the plan in one quiet line:
```
M1 Site: ONE quiet line, in the footer, /guide (#about or the FAQ) or the /safety footer. Not on Home's hero, not in the
   header, no banner or badge. Exact copy: "Multi-venue next: Drift, Jupiter Perps, Hyperliquid." Plain text, same
   muted style as the footer links, no logos, no "coming soon" countdown, no token mention. Playwright pin on the string;
   copy sweep must still show no "$AIRBAG" and no token copy beyond "not live".
M2 Pitch/submission: a "What's next" slide (or the last line of the submission text) with one sentence: "Next: the same
   one-touch cover on Drift, Jupiter Perps and Hyperliquid, with payouts still settled on Solana. Planned for after
   the hackathon." Pointed at the Hyperliquid caveat: it needs wallet linking and settlement on Hyperliquid's own mark
   price. Keep it as a roadmap line, not a feature claim.
```

---

## 3. After submission (not for Dec 8; blocks mainnet)
From REAL_MONEY_TEST_PLAN and FINAL_SWEEP FIX-9:
- Separate resolver, LP and fee-payer keys (C1.6).
- Auto-claim sweep (C1.7, after the key split).
- Proof of position ownership for cover sizing (1.8; SOCIAL's Phoenix link is the first step).
- `recycleSeed` error handling (1.9); dust rounding and compute units (1.10); a CSP that enforces, not report-only (1.11).
- Mainnet profile caps and the kill switch rehearsal; no direct-LP deposits under mainnet-beta; edge-minute override.
- Staged rollout: a 7-day devnet soak, then a $20 dry run, then a capped beta (REAL_MONEY §5) and the go/no-go checklist (§7).
- Y4 deposits; the token backstop (YIELD §3) **only after results**.
- Telegram/Blink alerts; multi-venue integration (Drift first, then Jupiter Perps, then Hyperliquid, per the Dec 6 decision; only the M1 note ships before submission).

---

## 4. Final pre-submission checklist (Tue Dec 8, CST)
- [ ] **Mon evening:** keeper ≥30 devnet SOL; runway on /safety ≥5 days; e2e is off the live wallet.
- [ ] A, B, C1 and D1 merged and deployed. A green smoke; `/api/health` is 200 (green or amber safety-pause, **never 503** unless there's a real fault).
- [ ] A fresh private window on a phone: Try it now works (sandbox even in a crisis); the faucet fallback works; no red dot; Activate enabled.
- [ ] `/guide#judges` live; the tour opens; the 404 is branded; Replay is reachable from the nav or Home.
- [ ] The F1 spoof fix is live; a share card for a real touched policy renders at 1200×675 and 1080×1350.
- [ ] Copy sweep: no "$AIRBAG" or token-boost beyond "not live"; no APY badge; every sandbox surface badged; "Public Beta · Devnet" visible.
- [ ] Flags: anything not green is OFF (`RISK_MODES_V2`, `SHARE_V2`, `SOCIAL_ENABLED`, `SOCIAL_LP_BOARD`, `EARN_TRANCHE_DEPOSITS`=false).
- [ ] M1: the one-line "Multi-venue next: Drift, Jupiter Perps, Hyperliquid" is live in the footer or /guide (nothing else added); the pitch has the "What's next" line.
- [ ] Full suite green (typecheck, lint, vitest, playwright desktop + phone); the one final production smoke green.
- [ ] **About 1:00 PM:** secret scan clean, then Nathan flips the repo public; `NEXT_PUBLIC_SOURCE_URL` set; the footer shows the source link.
- [ ] **About 1:30 PM:** SEARCH_INDEXING on (`noindex` removed, sitemap live); OG image = launch-assets 03; `twitter:site @AirBagTrade`; head verified with curl.
- [ ] Video uploaded and linked at the README top; submission text final (numbers read from /stats at submit time).
- [ ] **Submit before 3:00 PM CST** (aim for 2:30). Then, and only after Nathan approves, Roxy's launch thread (about 1:45 PM is the plan, but only after submission is in and health isn't red).
- [ ] **Dec 8–15:** a daily PROGRESS line with keeper SOL, pause % per mode per asset, and health incidents.

## 5. Spec index (all in docs/)
- `PAUSE_REDUCTION_SPEC.md` (new)
- `SHARE_CARD_SPEC.md` (new)
- `SOCIAL_SPEC.md` (new)
- `FINAL_SWEEP_e2ac717.md` (§3, §7)
- `GUIDE_AND_TOUR_SPEC.md`
- `YIELD_SPEC.md`
- `REAL_MONEY_TEST_PLAN.md`
- `DIFFERENTIATORS.md`
- `DEV_POLISH_ROUND.md`
- `BUILD_REVIEW_02671a5.md`
- `COMPETITOR_SCAN.md`
- `RECORDING_KIT.md`, `DEMO_VIDEO_SCRIPT.md`
- `launch-assets/README.md` (Milo's assets and the meta snippet)
