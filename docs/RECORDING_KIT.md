# Liqback — Recording Kit (demo, X cut, teaser, how-to)

> Superseded by [`DEMO_VIDEO_SCRIPT.md`](DEMO_VIDEO_SCRIPT.md) for the submission demo.

For the owner and the dev. Everything you need to record the four videos: scripts with voiceover (VO), shot lists with exact URLs and clicks, settings, a pre-recording checklist, and which of the video maker's draft videos you can use as they are.

- Live site: https://liqback.fun (labels checked live on **Sun Dec 6, 2026, 7:00–7:25 AM CST**, during a CRISIS pause)
- Hackathon video limit: 2:00. Our target: **≤ 1:55**.
- Deadline for the finished video link (for README + submission): **Tue Dec 8, 1:30 PM CST**. Submissions close **3:00 PM CST**.
- Draft videos and the tools that made them: `/workspace/airbag-videos/` (on the video maker's box, see §7).
- Related docs: `GUIDE_AND_TOUR_SPEC.md` (tour + /guide), `FINAL_SWEEP_e2ac717.md` (§J3 sandbox during a circuit breaker, §J7 the crisis-pull video beat), `SHARE_CARD_SPEC.md` (being written separately; the share-card shot below is optional until it ships).
- Replaces the old `DEMO_VIDEO_SCRIPT.md` labels: **Protect → Get Covered**, **Underwrite → Earn Yield**.

Honesty rules for every video (from the brand voice): say *cover*, *wick*, *liquidation line*, *premium*. Always pair a payout with its condition ("if price touches your line"). Never say "guaranteed", "risk-free", "instant payout", "trustless". Say "devnet" and "test funds" at least once. Every backtest or Replay number is called an *estimate* or *modelled*. No token mentions (no token until after results). Don't put an X handle on screen until the account is confirmed. `@LiqbackTrade` is **not** confirmed.

---

## 1. Pre-recording checklist (do this on the day, in order)

| # | Check | Where | Pass when |
|---|---|---|---|
| 1 | **Markets calm ~1 hour** | Home → Risk Rules → **REGIME**, or `/safety` | SOL, BTC and ETH all show **NORMAL** (not CRISIS) and have for about 60 min. Guardian needs SOL NORMAL ~1 h (dev note). No "COVER PAUSED — MARKET VOLATILITY" banner on Home. |
| 2 | **Live quote showing** | Home → **Crash cover** card | **You pay** and **You receive if touched** show dollar amounts, and **Activate Liqback** is enabled (not "Cover paused"). |
| 3 | **Keeper funded** | Home proof strip **KEEPER SOL**, `/safety` → Keeper capital → Runway | ≥ 15 devnet SOL (dev target: 30 by Monday evening) and runway in days, not hours. Keeper pill in header = **KEEPER LIVE**. |
| 4 | **Wallet has test USDC** | Header wallet pill | Shows a green dot and **1,000.00 mUSDC** (or another non-zero balance). Not "Creating wallet…", "Funding…", "Not funded", "Needs fee SOL", or **0.00 mUSDC with a red dot**. Use a fresh browser profile if it's stuck; if it still reads 0.00, ping the dev (faucet or per-IP limit). |
| 5 | **Sandbox demo works** | Home → **Demo position** → 5m Fast → Activate → wick | One rehearsal off camera end to end (see §2 shots 3–5). Then reload and wait for a fresh quote before the real take. |
| 6 | **Tour and /guide live** (how-to video only) | `?` / **Take the tour** button in header; `/guide` | Tour opens at step 1 of 7; `/guide` returns 200 with **Judge quick-start** at the top. If not live yet, record §2–§4 now and the how-to later. |
| 7 | **`/safety` shows green and real numbers** | `/safety` | **FULLY BACKED** with non-zero BACKING and LP SEED (during a crisis everything is pulled and reads $0.00, which looks broken on video). The f9fa3f6 "pulled" wording fix should be live. |
| 8 | **Share card** (optional) | After a payout locks | Only if `SHARE_CARD_SPEC.md` has shipped: the "Share your result" card renders with a **SIMULATED · DEMO** or **ON-CHAIN · DEVNET** badge. |
| 9 | **Clean screen** | Browser | Notifications off, bookmarks bar hidden, extensions hidden, light theme, 100% zoom, no other tabs visible. |

If a CRISIS hits mid-session: stop, don't fight it. Use it for the optional crisis beat (§2 shot 6b), and record the rest once the 20 calm minutes have passed. Never record a fake calm state.

## 2. Recording settings

| Video | Device | Window / viewport | Zoom | Output |
|---|---|---|---|---|
| Submission demo | Desktop browser (Chrome) | **1280×800** content area (or 1920×1080 screen with the window at ~1280 wide). The chart and the **Crash cover** card must sit side by side. | 100% (110% max on a 1080p capture; never > 125%) | 16:9 or 16:10 MP4, 30 fps |
| X cut (30 s) | Phone, or Chrome DevTools device mode | **390×844** (iPhone 14) or 405×720; record 1080×1920 | 100% | 9:16 MP4 |
| Teaser (15 s) | Same as X cut | Same | 100% | 9:16 MP4 |
| How-to (2–3 min) | Desktop, plus one phone insert for the tour bottom sheet | 1280×800, insert 390×844 | 100% | 16:9 MP4 |

Recorder: OBS, macOS screen record (⌘⇧5), or Loom. Phone: iOS screen recording. VO: record in a quiet room after the screen capture and lay it on top (easier than live). Speak slightly slower than normal; leave a beat after each click.

---

## 3. Submission demo — final script (≤ 1:55, desktop)

Read the live numbers off the screen wherever the script says `$PREMIUM`, `$PAYOUT`, `N_FILLS`, `$USD_24H`. Don't reuse numbers from this doc.

| Time | URL / screen | Click / action | VO (say exactly) |
|---|---|---|---|
| 0:00–0:08 | `/` top: headline **One tap and your liquidation pays you.**, the ARM → WICK → PAID strip | None. Start talking at once. | "Wicks liquidate Phoenix traders every day. Liqback is one-tap cover for that moment: pay a small premium, and if price touches your liquidation line, the payout locks in." |
| 0:08–0:15 | `/` scroll to the **DEVNET PROOF · LIVE** strip and the line **Phoenix liquidations, last 24h: N fills · $X** | Slow scroll; hover the Wick Tape line. | "This is live Phoenix mainnet data: N_FILLS liquidation fills, about $USD_24H, in the last twenty-four hours." |
| 0:15–0:27 | `/` **25x Long SOL** chart + **Crash cover** card | Under the chart: **Demo position**. On the card: **5m Fast**, **Liquidation** (or nearest enabled −% chip), **80%** or **100%**, auto-renew **Off**. Point at **You pay** / **You receive if touched**. Click **Activate Liqback**. | "I pick a window, my liquidation line, and how much margin to cover. Predict's pm-AMM quotes $PREMIUM to receive $PAYOUT if price touches the line. No wallet popup: this test wallet is already funded on devnet." |
| 0:27–0:35 | Armed policy (**LIQBACK ARMED**), **tx ↗** | Click **tx ↗** → Solscan devnet tab ~3 s (show **Devnet** + signature) → back. | "That's a real Solana devnet transaction you can check yourself." |
| 0:35–0:52 **hero** | Armed demo policy, **DEMO TOOL** badge, the simulate-wick button | Click **Simulate -4% Scam Wick** (the key on the demo long; on a short it reads **Simulate +4% Scam Wick**). Don't click during the animation. | "Now the labelled demo tool: I simulate a scam wick… price smashes the liquidation line… Liqback triggered. Payout locked." |
| 0:52–1:00 | Payout card under the stage (**SIMULATED · DEMO** badge), **Download PNG**, **Post to X**. *Optional:* the new **Share your result** card (SHARE_CARD_SPEC.md) | Hover, don't post. | "Every result becomes a share card. The payout is parametric: it locks on the touch and is claimable when the window ends." |
| 1:00–1:16 | `/replay` | Click the chip **HUBy…T1WU** under **TRY A LIQUIDATED TRADER**. Hover **LIQBACK PAYS UP TO**, then the **Modelled, not a quote.** box; scroll one row. | "Replay shows what Liqback would have paid. This Phoenix trader lost $LOST across N liquidations. Liqback would have paid up to $PAYS, for about $COST of modelled, rolling one-hour cover." (On Dec 6: $125.73, 6, $125.73, $38.84.) |
| 1:16–1:30 | `/safety` | Hover **FULLY BACKED**; scroll to **CRASH TEST**; click **−30% long cover**; hover **Every payout covered by its own vault: YES** and **Keeper capital left**. | "The solvency ledger reads every pool's vault on chain. Then crash it: move every market thirty percent, and every payout is still covered by its own vault." |
| *(1:16–1:24 optional, J7)* | `/safety#crisis-log` once it ships, or Home's pause banner during a real crisis | Hover the log line. | "When BTC moved 5.4% in an hour this morning, the keeper paused new cover and pulled liquidity from 12 pools in about 30 seconds." (Then shorten the crash-test beat to 6 s.) |
| 1:30–1:44 | `/earn` | Hover **Safe** then **Boost**; scroll to **CALCULATOR**; click **Boost** → **Stress** → **Typical** → **Safe**; hover **MAX LOSS**. Never click **Deposit (devnet)**. | "On the other side, underwriters earn the premiums. Safe is paid first; Boost takes the first loss for a higher estimated yield. These are backtest estimates, not promises, and the max loss sits right next to them." |
| 1:44–1:55 | `/` top, then end card | Click **Get Covered**. Hold. | "Liqback for Phoenix. One tap, and your liquidation pays you. Public beta on devnet now, mainnet coming soon." End card: `liqback.fun` (the video maker's `cards/d_end.png`, rendered Dec 8 with the site's Vercel address, which still serves the site). |

If it runs long, cut in this order: the Solscan detour (keep the tx link visible instead), then the optional crisis beat, then Earn down to one sentence. Never cut the hero, Replay or the pm-AMM line.

**Guardian (optional insert, only if time):** Home → **GUARDIAN · Automatic cover for every position**. Turning it on buys cover from the burner wallet, so only film it ON after checklist item 1 (SOL NORMAL ~1 h), with the dev's $60 devnet cap live. VO: "Guardian buys cover for you when a position drifts within five percent of liquidation, with hard daily caps."

## 4. X cut — 30 s (phone, 9:16)

| Time | Screen | Action | VO / on-screen caption |
|---|---|---|---|
| 0:00–0:03 | Title card **Wicked out on Phoenix? Liqback pays you.** (`cards/p_title.png`) or the Home hero | — | "Wicked out of a Phoenix perp? Liqback pays you." |
| 0:03–0:07 | Home proof strip, Wick Tape line | Scroll | "N_FILLS Phoenix liquidation fills, $USD_24H, in one day." |
| 0:07–0:13 | Crash cover card → **Activate Liqback** | Tap Activate (jump-cut the confirm) | "One tap buys cover at your liquidation line, priced live by Predict's pm-AMM." |
| 0:13–0:20 | Simulated wick → **LIQBACK TRIGGERED — PAYOUT LOCKED** | Tap the simulate-wick button | "Wick hits the line: payout locked." (caption badge: SIMULATED · DEMO) |
| 0:20–0:25 | `/replay` → **HUBy…T1WU** | Tap chip | "Replay any wallet. This trader would have been paid up to $PAYS." (badge: MODELLED) |
| 0:25–0:30 | End card (`cards/p_end.png`) | Hold | "Liqback. Public beta on devnet." |

Draft-only alternative (no live buy): swap 0:13–0:20 for `/safety` crash test ("Every cover is its own funded pool. Crash test it yourself.") and `/earn` ("Or take the other side and earn the premiums."). That's what the video maker's draft does.

Post copy (draft only, Roxy owns the thread; **do not post before launch**): "Wicked out on Phoenix? Liqback pays you. One-tap liquidation cover, priced by @Predict's pm-AMM. Public beta on Solana devnet: liqback.fun" (check the handles before posting).

## 5. Teaser — 15 s (phone, 9:16)

| Time | Screen | VO / caption |
|---|---|---|
| 0:00–0:02.5 | Title card | "Wicked out on Phoenix?" |
| 0:02.5–0:05 | Wick Tape line | "N_FILLS liquidations in a day." |
| 0:05–0:10 | Hero wick → **PAYOUT LOCKED** (or `/replay` result in the draft) | "Liqback pays when price touches your line." |
| 0:10–0:15 | End card | "One tap, and your liquidation pays you." + `liqback.fun` · Public beta · devnet |

## 6. How-to walkthrough — 2–3 min (desktop, matches GUIDE_AND_TOUR_SPEC.md)

Record only after T1 (tour) and T2 (`/guide`) are live. The beats follow the 7 tour steps, then the judge quick-start.

| Time | URL / screen | Click | VO |
|---|---|---|---|
| 0:00–0:12 | `/?tour=1` → tour step 1 **Liqback pays you when a wick hits your liquidation line.** | Wait | "Here's how to use Liqback in two minutes. Everything here runs on Solana devnet with test money." |
| 0:12–0:24 | Step 2 → wallet pill | **Next** | "You already have a free test wallet with 1,000 test USDC. You can connect Solflare instead." |
| 0:24–0:40 | Step 3 → position card | **Next**; then show **Demo position**, **Try a real trader**, **Paste Phoenix wallet** | "Start from a position: the demo 25x SOL long, a real liquidated trader, or paste any Phoenix wallet. Real positions are read from Phoenix mainnet, read-only." |
| 0:40–1:00 | Step 4 → **Crash cover** | **Next**; then close the tour (**Done** or Esc) and pick **5m Fast**, **Liquidation**, **80%**; click **Activate Liqback** | "Choose a window, where it pays, and how much margin to cover. The premium is a live quote. Tap Activate, and you're armed. Liqback pays when price touches your line, not when your account is liquidated." |
| 1:00–1:20 | Armed policy → simulate wick → payout locked; then the policy page `/cover/<pool>` **RESOLUTION PROOF** | Click the wick button, then the policy link | "On the demo position you can simulate a wick to see the payout lock. When the window ends, the keeper resolves the pool on chain, and you claim. Every step links to Solscan." |
| 1:20–1:40 | Tour step 5 (reopen with **?** → skip to 5) or Home Risk Rules → `/guide#why-paused` | Click **Why is cover paused?** | "If you see 'Cover paused', the safety system is working: in fast markets Liqback stops selling and pulls its liquidity. Covers already bought still settle." |
| 1:40–1:55 | Step 6 → Guardian + Wick Tape | Hover | "Guardian can buy small covers for you while the tab is open, within hard daily caps. Wick Tape shows real Phoenix liquidations, live." |
| 1:55–2:15 | `/earn` | Safe/Boost cards, calculator (Typical/Stress), never Deposit | "To earn instead, back the payouts. Safe is paid first, Boost takes first loss. The calculator shows backtest estimates with the max loss." |
| 2:15–2:35 | `/replay`, `/safety`, `/stats` (quick hits) | Replay chip; `/safety` status pill + one **vault ↗**; `/stats` | "Replay shows what Liqback would have paid a real trader. Safety shows every pool's vault on chain. Stats counts traction from chain, with our own tests left out." |
| 2:35–2:50 | `/guide` top (**Judge quick-start**), footer **GUIDE**, **Replay the tour** | Scroll | "The full guide, FAQ and glossary live at slash guide, and you can replay the tour any time from the compass button." |
| 2:50–3:00 | End card | Hold | "Liqback for Phoenix. Public beta on devnet." |

Phone insert (optional, 5–8 s, overlay or cut-in): `/?tour=1` at 390×844 showing the tour as a bottom sheet.

---

## 7. The video maker's draft videos (what you can use as-is)

Made Sun Dec 6, ~7:00–7:25 AM CST, by headless browser on the live site, **read-only** (no cover bought, no wick pressed, no deposit, no Guardian toggle). Voiceover = synthetic voice (Microsoft Edge neural TTS, "Andrew"); captions burned in; .srt sidecars included. All three were recorded **during the morning CRISIS pause**.

| File (on the video maker's box) | Length | Use as-is? |
|---|---|---|
| `/workspace/airbag-videos/drafts/airbag-main-draft.mp4` (1280×800) + `.srt` | 1:42 | **Usable as an honest fallback**, e.g. an unlisted backup link if the real recording slips. Flaws: synthetic voice; the wallet pill reads **0.00 mUSDC** (red dot); the quote beat shows **Cover paused** (narrated as the safety system working); the hero is the *recorded sandbox proof page* `/cover/8UJ9…` instead of a live Activate → wick; `/safety` numbers read $0.00 because liquidity was pulled. **Not the final submission video.** |
| `/workspace/airbag-videos/drafts/airbag-x30-draft.mp4` (1080×1920) + `.srt` | 0:29 | **Draft only.** Title → Wick Tape → quote card (shows "Cover paused") → Replay → /safety → end card; wallet pill reads 0.00 mUSDC. Re-record per §4 with the live hero. |
| `/workspace/airbag-videos/drafts/airbag-teaser15-draft.mp4` (1080×1920) + `.srt` | 0:12 | **Nearly usable** (title card → Wick Tape → Replay → end card; no paused state on screen except a sliver of the banner). Re-cut once the hero wick exists. |
| `/workspace/airbag-videos/cards/` | — | **Use as-is:** `d_title.png`, `d_end.png` (1280×800), `p_title.png`, `p_end.png` (1080×1920), in site colours (#F4F1EA / #111111 / #FF4D00, Space Grotesk + JetBrains Mono). |
| `/workspace/airbag-videos/raw/{desktop,phone}/*.webm` | — | Clean B-roll of every page (hero, Wick Tape, quote, proof page, Replay, /safety crash test, /earn calculator, Guardian card, /stats). Usable as cut-ins for Replay and /earn. |
| `/workspace/airbag-videos/tools/` | — | `record.py` (read-only recorder), `cuts.py` + `compose.py` (TTS + captions + assembly). Re-run once markets are NORMAL: `python3 tools/record.py desktop && python3 tools/record.py phone && python3 tools/cuts.py` rebuilds all three drafts with calm-market footage and the live numbers in the VO. |

## 8. Shots only the owner or the dev can record

These need a real click that spends devnet funds or a signed-in wallet, so the video maker didn't do them:

1. **Activate Liqback on the demo position** (5m Fast) → **LIQBACK ARMED** → **tx ↗** on Solscan. (Main 0:15–0:35, X 0:07–0:13, how-to 0:40–1:00.)
2. **Simulate wick → LIQBACK TRIGGERED — PAYOUT LOCKED → payout card** — the hero. (Main 0:35–1:00, X 0:13–0:20, teaser 0:05–0:10.)
3. **Share your result** card (optional, after SHARE_CARD_SPEC.md ships): hover Download / Post to X, don't post.
4. **Claim** after a 5-minute window (optional how-to polish: pre-arm, wick, wait 5 min, then film **Claim**). Say the payout locked on the touch and is claimed at settlement.
5. **Guardian ON buying a cover** (optional): needs SOL NORMAL ~1 h and the $60 devnet cap.
6. **Connect Solflare** (optional how-to insert): show the wallet popup once, then switch back to the burner for the rest.
7. **Paste Phoenix wallet** with your own mainnet wallet (optional): only if it has an open SOL/BTC/ETH perp.
8. **Tour + /guide** footage for the how-to, after T1/T2 are live.
9. **Calm-market re-records** (the video maker can redo these with the tools above, or you can): the quote card with a live price, `/safety` with real backing numbers, the Guardian card. Then rebuild the drafts.

## 9. Notes and things found while recording

- Each fresh browser profile gets a new burner wallet funded from the faucet; the video maker's recon created about 5 devnet burners this morning (small keeper/faucet cost). Later burners stayed at **0.00 mUSDC** (red dot). That looks like a per-IP faucet limit, or funding paused during the crisis. Worth a check, because a judge who sees 0.00 thinks it's broken.
- `/cover/<pool>` headline time ("before 05:36:11?") has no time zone label.
- During a crisis `/safety` reads **FULLY BACKED** with all totals at **$0.00**. That's true, since everything is pulled, but it looks broken; FINAL_SWEEP J-items cover the amber banner/crisis log.
- Wick Tape's 24 h count moves quickly (283 fills / $520.1K at 6:53 AM, 228 / $317.2K at 7:13 AM CST). Read it live; never script it.
- "Replay" isn't in the top nav; the video reaches it via the Home link "See what Liqback would have paid → Replay" or the footer.
