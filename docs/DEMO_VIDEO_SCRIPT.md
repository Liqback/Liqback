# Liqback demo video: the script

For the owner. Screen recording and voiceover. This replaces the earlier script, which was written for the old light page. Every label, button and page name below is quoted from the code of the build this script ships with (section 9 says where each one lives). If something on your screen reads differently, the site is on another build: say what the screen says, not what this file says.

**Deadlines.** Hand the finished file (or an unlisted YouTube / Streamable / Google Drive link) to the dev **before Tuesday, Dec 8, 2026, 1:30 PM CST**, so it can go in the README. Hackathon submissions close **Tue Dec 8, 2026, 3:00 PM CST**.

**Two cuts from one recording session:**

- the full cut, about 1:50 (hard cap 2:00), for the submission;
- a 30-second cut for X, made from the first clips of the same recording.

**Budget 45 minutes:** about 12 to 18 minutes for a rehearsal run, the same again for the take. Two 5-minute cover windows have to end on their own in each run. Nothing in the video fakes that wait; it is cut, and a caption says so.

---

## 1. The idea, and the hook

A trader should be able to repeat the benefit after five seconds: **"If a wick liquidates me, Liqback pays me."** So the video opens on the problem and the payout, shows the payout happen once, and only then turns to how it is priced and settled, briefly, for the judges.

**The hook (first 7 seconds):**

> "You were right about the trade. One wick liquidated you anyway. Liqback pays you when that happens."

**Why the video has two halves.** The path you were given (home, "Try a real trader", the 5m Fast window, Activate, the pool page, settlement, `/proof`, `/safety`, `/guide#judges`) buys cover on a real pool. A real pool has no wick simulator: it settles only from recorded Phoenix prices, so in five quiet minutes it will almost always resolve NO and pay nothing. That is honest and worth showing, but it is not the payout. The payout can only be shown on the practice position, where the site lets you send a simulated wick and labels it as one. So:

- **First half (about 50 s): the practice position.** Activate, simulated wick, payout locked, claim. This is the part a trader remembers, and it is the whole 30-second cut.
- **Second half (about 60 s): your path, unchanged.** A real Phoenix position, a real pool, its settlement, then the three proof pages.

If you would rather record the given path only, see fallback G.

---

## 2. Before you record

### Screen and browser

1. Chrome, a clean profile with no wallet extension, bookmarks bar hidden, notifications off, Do Not Disturb on.
2. Record at 1920×1080. Keep the browser window at least 1024 px wide: from that width the cover card sits beside the headline. Zoom 100% (110% if the text looks small in a test frame).
3. The dark page is the default. Do not touch the theme toggle.
4. Turn on a cursor highlight if your recorder has one. Test the microphone.

### Open these four tabs

| Tab | URL | Why |
| --- | --- | --- |
| 1 | `https://liqback.fun/` | Home ("Get Covered"). Clips A and B happen here. |
| 2 | `https://liqback.fun/proof` | Clip C |
| 3 | `https://liqback.fun/safety` | Clip C |
| 4 | `https://liqback.fun/guide#judges` | Clip C |

Keep the home tab open for the whole session. Your wallet and your policy live in this browser profile; do the other pages in their own tabs, not by navigating away.

### Get the home tab ready (off camera)

1. Click **"Try it now — no wallet needed"** once. This creates a burner wallet in the browser and asks Predict's faucet for test money (1,000 test mUSDC). Wait until the wallet pill in the header shows a balance in mUSDC. If it shows "Waiting for faucet" or a notice says "Predict's test-money faucet is busy.", go to fallback B.
2. Close the "New here? 20-second tour" chip with its ×.
3. Look at the status strip at the top. You want **KEEPER** reading **LIVE** and **SOL** reading **NORMAL**. If a banner titled "Circuit breaker on — Liqback's safety system is working" is showing, go to fallback A.
4. Check the position card: the "Demo position" pill is selected, the heading reads "25x Long SOL", the badge reads "Simulated". The cover card beside the headline is titled "Crash cover" and carries the badge "SANDBOX".
5. Wait for the "Estimate" badge on the cover card to go away. Then **write down the two numbers on the card**: the green "You get if touched" amount and the larger "You pay" amount. They move with the market. In the script they are **[PAYOUT]** and **[PREMIUM]**: always say the numbers that are on screen at that moment, never numbers from this file or from memory.
6. Open the wallet pill, click "Copy address", and send the address to the dev with the video. Your cover on the real pool would otherwise be counted as an outside user in the public stats; the dev needs the address to mark it as a test wallet.

### Rehearse, then reset

Run clips A and B once without recording (or record it as a spare take). It costs about 12 to 18 minutes and it tells you three things you cannot know from this file: where to scroll so the chart and the cover card are both in frame, which trader "Try a real trader" loads today, and how long the keeper takes to settle.

To reset for the real take:

1. Wait until each rehearsal policy has ended (claimed, or resolved NO). While a policy is open the position pills are locked, with the line "This is the position your open policy covers. You can pick another once the policy has settled."
2. Click **"Cover another position"** on the cover card.
3. Click the **"Demo position"** pill. Check step 4 and step 5 of the list above again and write down the new numbers.
4. Do **not** use "Reset wallet". It makes a new wallet that has to be funded again.

---

## 3. What to record, in recording order

The recording order is not the order of the finished video. Clip C is recorded while you wait.

| Clip | Where | What you do | Wait |
| --- | --- | --- | --- |
| **A1** | Home, top of page | Hold on the headline and the "LATEST PHOENIX LIQUIDATIONS · MAINNET" tape for 8 seconds. Then show the position card ("25x Long SOL", "Simulated") and the cover card ("Crash cover", "SANDBOX"). | none |
| **A2** | Cover card | Click **"Activate Liqback"**. The key reads "Opening cover pool…", "Pricing on pm-AMM…", "Arming…", "Confirming…", then the card shows **"LIQBACK ARMED"** and a "cover tx … ↗" link. If the key changes to "Accept $X and activate", click it: the live pool priced a little higher than the estimate, and that is now your [PREMIUM]. | 10 to 40 s, trimmed in the edit |
| **A3** | Cover card, box labelled "Demo tool" | Click **"Simulate -4% Scam Wick"**. On the chart: the badge "Simulated wick", the flash "POSITION LIQUIDATED", then the stamp **"LIQBACK TRIGGERED — PAYOUT LOCKED"** with "Simulated trigger" and "+$… USDC". On the card: the same status, the payout, and a disabled key "Claim in m:ss". Scroll down a little to the "Receipt" block ("Your liquidation just paid you.") and hold on the share card for 3 seconds. | none |
| *wait* | | Leave the home tab alone. **Record clip C now** (below). The window ends at the time the card showed ("by HH:MM"); the keeper then settles the pool, usually within a minute, sometimes a few. Until then the key reads "Keeper is resolving on-chain…". | up to 5 min, then the keeper |
| **A4** | Home tab, cover card | The key now reads **"Claim $…"**. Click it. Hold on "+$… claimed to your wallet for a $… premium." and the "claim tx … ↗" link. | none |
| **B1** | Home tab | Click **"Cover another position"**, then the **"Try a real trader"** pill. The position card shows "Finding a real trader…", then a real position with the badge **"On-chain · Mainnet read"** and the line "A public Phoenix trader, read live from mainnet. Read-only." On the cover card click **"Adjust"**; under "Window" the **"5m Fast"** pill is already selected (it is the default: click it anyway so the viewer sees it). Click **"Activate Liqback"** and wait for **"LIQBACK ARMED"**. The card says "This is a real pool: it resolves from recorded Phoenix prices only. There is no simulator on it." | 10 to 40 s, trimmed |
| **B2** | Cover card, then the pool page | Click **"Policy page →"**. The pool page shows the label "Cover pool", the badge **"Resolves from recorded prices"**, a headline that starts "Will SOL touch $…", and the card "Resolution proof" reading **"Open — watching the price"**. Hold for 6 seconds. | none |
| *wait* | | Stay on the pool page. Finish clip C if you have not. After the window ends the card reads "Closed — keeper is resolving" for a short while. | up to 5 min, then the keeper |
| **B3** | Pool page | "Resolution proof" now reads **"Resolved NO — not touched"** (or, if the price did reach the strike, "Resolved YES — touched"). The third step, "Resolved on-chain at expiry", carries a "resolveMarket … ↗" link: hover it, or click it to show the transaction on Solscan. | none |
| **C1** | Tab 2, `/proof` | Hold on the headline **"Check it yourself."** and the block "Markets created and settled". Scroll slowly to "Real events on the explorer". Stop before the block badged "Simulated": that one is a backtest, and the video does not present it as live. | none |
| **C2** | Tab 3, `/safety` | Hold on the headline "Every cover is its own funded pool. Check it, then crash it.", the status badge, and the totals row ("Open pools", "Backing", "Owed if all touch"). | none |
| **C3** | Tab 4, `/guide#judges` | Hold on "Judging Liqback? Sixty seconds, in this order." for 4 seconds. | none |

**What "Try a real trader" may load.** It picks from a short list of public Phoenix accounts, so the position may be a short, or BTC or ETH, and its liquidation price may be far from the mark. If no account on the list holds a position at that hour, it looks among the most recent traders on Phoenix instead, and the info tap beside "A public Phoenix trader, read live from mainnet. Read-only." then says "… was among the most recent traders on Phoenix …" in place of "… was picked from a short list …"; either way the position is real and read live. When every account on the list is flat the button can take up to half a minute to answer. Read the sentence under the two numbers on the cover card: if it says "Pays if SOL touches $…", the trigger is the liquidation price; if it says "Pays if SOL falls 3% to $… Your position stays open." ("rises 3%" for a short), the card picked a 3% move because the liquidation price is far away. Say what the card says. The words in row 6 of the full cut work for every case; in row 7 say the asset that is on screen.

---

## 4. The full cut (about 1:50)

About 210 spoken words. The Say column is the final wording, the 21 captions of the demo video (`launch-assets/v2/liqback-demo-voiced-1920x1080.mp4`), with the figures of its take. In a new take, say the figures on your screen in their place. Read at a normal pace; do not rush to fit. Trim every wait (the activate stages, the page loads) in the edit. If you run long, shorten row 8 first, then row 9.

| # | Time | Clip | On screen | Click | Say |
| --- | --- | --- | --- | --- | --- |
| 1 | 0:00–0:07 | A1 | Home. The headline "One tap and your liquidation pays you." and the tape "LATEST PHOENIX LIQUIDATIONS · MAINNET". | none | "You were right about the trade. One wick liquidated you anyway. Liqback pays you when that happens." |
| 2 | 0:07–0:19 | A1 | Position card: "25x Long SOL", badge "Simulated". Cover card: "Crash cover", badge "SANDBOX". | none | "Cover for Phoenix perp traders. Public beta on Solana devnet: all test money. This first position is simulated: a 25x SOL long." |
| 3 | 0:19–0:30 | A2 | Cover card: "You get if touched", "You pay", then the key. After the tap: "LIQBACK ARMED". | **"Activate Liqback"** | "Two numbers. I pay about $19. If price touches my liquidation price in the next five minutes, I get $500. One tap. Armed. $19.03 paid." |
| 4 | 0:30–0:43 | A3 | Chart: "Simulated wick", "POSITION LIQUIDATED", then "LIQBACK TRIGGERED — PAYOUT LOCKED" and "+$… USDC". | **"Simulate -4% Scam Wick"** | "Here comes the wick. Simulated, and the screen says so. Price hits my liquidation price. Position gone. Liqback triggered: $500.42 locked." |
| 5 | 0:43–0:50 | A4 | **CUT.** Caption: "5 minutes later". The key "Claim $…", then "+$… claimed to your wallet for a $… premium." | **"Claim $…"** | "The window ends, the pool settles on-chain, and I claim it. $19.03 in. $500.42 claimed, in test mUSDC." |
| 6 | 0:50–0:59 | B1 | Position card with the badge "On-chain · Mainnet read". Cover card, "Adjust" open, "5m Fast" selected. Then "LIQBACK ARMED". | **"Cover another position"** (before the row starts), **"Try a real trader"**, **"Adjust"**, **"5m Fast"**, **"Activate Liqback"** | "Now a real Phoenix position, read live from mainnet. Same card. Five minutes. Activate." |
| 7 | 0:59–1:11 | B2 | Pool page: "Cover pool", "Resolves from recorded prices", "Resolution proof", "Open — watching the price". | **"Policy page →"** | "The cover is a pool on Solana, priced by Predict's pm-AMM. No simulator here. Only recorded Phoenix prices can settle it." |
| 8 | 1:11–1:23 | B3 | **CUT.** Caption: "5 minutes later". "Resolved NO — not touched", and the "resolveMarket … ↗" link. | hover or click the "resolveMarket … ↗" link | "No wick this time. It resolved NO, and the $5.00 premium is all it cost. A small, known cost, for the day the wick does come." |
| 9 | 1:23–1:32 | C1 | `/proof`: "Check it yourself.", "Markets created and settled", "Real events on the explorer". | none (slow scroll) | "Don't take my word for it. The proof page counts every pool, and links real ones on the explorer." |
| 10 | 1:32–1:39 | C2 | `/safety`: the headline, the status badge, the totals row. | none | "The safety page shows every open pool, and the money backing it." |
| 11 | 1:39–1:50 | C3, then end card | `/guide#judges`: "Judging Liqback? Sixty seconds, in this order." Then the end card. | none | "Judges: the guide has a sixty-second tour. Liqback. One tap and your liquidation pays you." |

**If row 8 shows "Resolved YES — touched" instead:** say "Five minutes later the price did touch. It resolved YES, the payout is locked, and the claim is open." Then keep the take: it is the better ending.

**If the status badge in row 10 does not read "FULLY BACKED"** (it can read "FULLY BACKED · SAFETY PAUSE", "BACKED · ROUNDING DUST" or "NO OPEN POOLS"): say "The safety page shows every pool and the money backing it" and leave it there. Do not describe a state the page is not showing.

**End card (hold 3 seconds):** the headline "One tap and your liquidation pays you.", the address `liqback.fun` (the cut rendered on Dec 8 shows the site's Vercel address, which still serves the site), and the release label "Public Beta · Devnet". No X handle: the account is not confirmed.

**Captions to burn in** (many people watch muted):

- rows 2 to 5: "Devnet · test money"
- row 4: "Simulated wick"
- rows 5 and 8: "5 minutes later"

---

## 5. The 30-second cut for X

Made from clips A1 to A4 only. About 65 spoken words. The first two seconds must work with the sound off, so burn in the first caption.

| # | Time | Clip | On screen | Click | Say |
| --- | --- | --- | --- | --- | --- |
| 1 | 0:00–0:05 | A1 | Home headline and the liquidation tape. Caption: "Liquidated by one wick?" | none | "You were right about the trade. One wick liquidated you anyway." |
| 2 | 0:05–0:12 | A2 | Cover card: "You get if touched", "You pay". Then "LIQBACK ARMED". | **"Activate Liqback"** | "Liqback is cover for Phoenix perps. I pay [PREMIUM]. If price touches my liquidation price, I get [PAYOUT]." |
| 3 | 0:12–0:21 | A3 | Chart: "Simulated wick", "POSITION LIQUIDATED", "LIQBACK TRIGGERED — PAYOUT LOCKED", "+$… USDC". Caption: "Simulated wick · devnet test money". | **"Simulate -4% Scam Wick"** | "This wick is simulated, on devnet test money. Touch. Liquidated. Liqback triggered: [PAYOUT] locked." |
| 4 | 0:21–0:26 | A4 | **CUT.** Caption: "5 minutes later". "Claim $…", then "+$… claimed to your wallet for a $… premium." | **"Claim $…"** | "Window ends, it settles on-chain, I claim." |
| 5 | 0:26–0:30 | end card | The headline, `liqback.fun`, "Public Beta · Devnet". | none | "Liqback for Phoenix. One tap and your liquidation pays you." |

For the post itself you can attach the share card: in the "Receipt" block click "Download PNG". The card carries its own "SIMULATED WICK" badge. Write the post text yourself; do not use the "Post to X" button on camera.

---

## 6. Do not do on camera

- **Do not ad-lib claims.** The words in the tables were checked against the honesty rules in `docs/RECORDING_KIT.md`. Off-script is where a promise slips in. The safe phrases are: "cover", "premium", "liquidation price", "locks at the touch", "claimable when the window ends", "devnet", "test money", "simulated".
- **Do not say a payout without its condition.** It is always "if the price touches…", then the amount.
- **Do not say how fast the money arrives.** The payout locks at the touch and is claimable when the window ends. Say that.
- **Do not call the simulated wick a real one,** and do not crop or cover the "Simulated", "SANDBOX", "Simulated wick" or "Simulated trigger" labels.
- **Do not read dollar amounts from this file or from the rehearsal.** Only what is on screen in the take.
- **Do not present the "Simulated" block on `/proof` as live results.** It is a backtest and the page says so. The video stops scrolling before it.
- **Do not click:** "Connect Solflare", "Reset wallet", "Export key (devnet only)", "Post to X", or anything on the "Earn Yield" page.
- **Do not hide a banner.** If the circuit-breaker banner is up, either wait it out or use fallback A and say what it is.
- **Do not speed up or fake the five-minute wait.** Cut it and caption the cut.
- **Do not narrate the "Powered by" line** at the bottom of the home page. It reads from the keeper and can change between builds. If it is in frame, leave it; it says what is true at that moment.
- **Do not show an X handle.**

---

## 7. Fallbacks

**A. The circuit-breaker banner is showing** ("Circuit breaker on — Liqback's safety system is working").
The market is moving fast and Liqback has paused the sale of new live cover. The banner says "Covers already bought keep tracking and settle as usual." and that new cover resumes after 20 calm minutes.

- Best: wait and record later.
- If you cannot wait, and the banner offers **"Try the full flow in the sandbox"**: click it and record clips A1 to A4 as written. The cover card then carries the badge "SANDBOX · runs during the circuit breaker · test mUSDC · simulated wick" and the price line "Sandbox price (model, no live liquidity)". Add this one line to row 2, with the banner in frame: *"That banner is Liqback's circuit breaker: the market is moving fast, so new live cover is paused. Covers already bought still settle. The practice pool keeps running."*
- Clip B cannot be recorded during a pause: the key on a real position reads "Paused by circuit breaker". Use fallback E for the second half, or click "See what happened →" and show the crisis log for row 7 with the line *"Right now live cover is paused, and this log shows why."*

**B. The faucet is capped** (wallet pill "Waiting for faucet", or the notice "Predict's test-money faucet is busy.").
Click **"Get test funds from Liqback"**. A message confirms "Liqback sent 100 test mUSDC and 0.02 SOL for fees to this wallet." This works once per wallet in 24 hours, which is another reason not to use "Reset wallet". 100 test mUSDC has to pay for both premiums: check the "You pay" number, and if it does not fit, open "Adjust" and pick "50%" for the cover size. If you see "This wallet already claimed its test funds today.", click "Retry funding" after a minute or tell the dev.

**C. Activate hangs.**
The key should move through "Opening cover pool…", "Pricing on pm-AMM…", "Arming…", "Confirming…" within about 40 seconds.

- "Accept $X and activate" is not a hang. It is the live pool's real quote: click it.
- "The keeper is not answering right now." Click "Retry now".
- Stuck on one stage for more than a minute: do not click again and again. Reload the home tab. If the purchase went through, the card should come back with "LIQBACK ARMED"; if not, the two numbers come back and you can activate again. Either way, record that clip again from the start.
- If the card shows a sentence instead of the two numbers (for example one that starts "New SOL cover is paused (market volatility)"), cover is not on sale for that position right now. See fallback A or E.

**D. The wick hangs, or the wick key is missing.**
After the click the key reads "Sending wick…". Give it 30 seconds. If nothing happens, reload the home tab and click it again; the policy should still be there. The key exists only on a sandbox pool ("Demo tool" box). If it is not there at all, the keeper's simulator is off: tell the dev, and meanwhile use fallback F for the payout.

**E. "Try a real trader" has no trader, or live cover is not on sale.**
The page stays on the simulated position and says so ("None of the public Phoenix traders on our short list has an open SOL, BTC or ETH perp with a liquidation price right now, so you are on the simulated position." or "Phoenix is not answering right now, so you are on the simulated position. Nothing was made up in its place."). Try again in a few minutes. If it still fails, show a real pool that has already settled: on `/proof`, in "Real events on the explorer", open the pool under "A live pool, real prices only". Use it for rows 7 and 8, drop row 6, and change row 7 to start *"Here is a real pool the keeper has already settled."*

**F. The sandbox flow will not complete at all.**
On `/proof`, "One pool end to end" links one sandbox pool's four transactions ("pool open", "touch receipt", "settlement", "payout claim"). Open the pool and walk through its "Resolution proof" steps for rows 3 to 5, with the line *"Here is one that already ran: opened, touched by a simulated wick, settled, and claimed."*

**G. You want the given path only, with no sandbox clip.**
Drop rows 2 to 5. After the hook, scroll to "How a payout happens" on the home page (it is labelled "Illustration · example values") and say: *"Here is the idea: you arm cover, a wick touches your liquidation price, and Liqback pays. These are example values. This is a public beta on Solana devnet, on test money."* Then go on from row 6. Know what you give up: the video never shows a payout happen, only a pool that resolved NO.

**H. The keeper takes long to settle.**
After the window ends the key reads "Keeper is resolving on-chain…" and the pool page reads "Closed — keeper is resolving". That is normal for up to a few minutes. Past ten minutes, tell the dev; do not reload in a loop.

---

## 8. Not checked against a live screen

This script was written from the code, not from a browser session. Before the take, the rehearsal is where you confirm:

- **the build.** The labels here are from the build this file ships with. Ask the dev to confirm the live site is on it.
- **the framing.** Where the chart, the cover card and the "Receipt" block fall at your window size, and how far to scroll in clips A3 and C1.
- **which real trader loads** and whether live cover is on sale for it at that hour.
- **the wait.** How long the keeper takes to settle after the window ends.
- **the reloads in fallbacks C and D.** The code restores an open policy after a reload; it was not tried mid-activate.
- **the timings.** They were set by word count, not by a stopwatch. Time one read-through of each table.

---

## 9. Where each quoted label lives in the code

| Label or text | File |
| --- | --- |
| "One tap and your liquidation pays you.", "Public Beta · Devnet", "Liqback for Phoenix" | `src/lib/config.ts` |
| "Try it now — no wallet needed" | `src/components/Hero.tsx` |
| "New here? 20-second tour" | `src/components/tour/steps.ts` |
| "Get Covered", "Earn Yield", "Connect Solflare" | `src/components/TopBar.tsx` |
| KEEPER / LIVE, SOL / NORMAL | `src/components/StatusStrip.tsx`, `src/lib/home/strip.ts`, `src/lib/engine/keeper-status.ts` |
| "LATEST PHOENIX LIQUIDATIONS · MAINNET" | `src/components/LiquidationTape.tsx` |
| "Demo position", "Try a real trader", "Simulated", "On-chain · Mainnet read", "25x Long SOL", "Finding a real trader…", "A public Phoenix trader, read live from mainnet. Read-only.", "Simulated wick", "POSITION LIQUIDATED", "Simulated trigger", the locked-pills line | `src/components/PositionCard.tsx` |
| The two "you are on the simulated position" notes, "Receipt", "Your liquidation just paid you." | `src/components/ProtectView.tsx` |
| "Crash cover", "SANDBOX", "You get if touched", "You pay", "Estimate", "Adjust", "Window", "50%", "Activate Liqback" and its four stage labels, "Accept $X and activate", "Paused by circuit breaker", "Policy page", "Demo tool", "Simulate -4% Scam Wick", "Sending wick…", "Claim in", "Claim $", "Keeper is resolving on-chain…", "claimed to your wallet for a", "Cover another position", "cover tx", "claim tx", the real-pool note, the sandbox-in-crisis badge and price line, "The keeper is not answering right now.", "Retry now" | `src/components/CoverCard.tsx`, `src/lib/cover-face.ts`, `src/lib/policy-face.ts` |
| "5m Fast" | `src/lib/engine/strikes.ts` |
| "LIQBACK ARMED", "LIQBACK TRIGGERED — PAYOUT LOCKED" | `src/lib/engine/policy.ts` |
| "Download PNG", "Post to X", "SIMULATED WICK" | `src/components/ShareCard.tsx`, `src/lib/share-card.ts` |
| The circuit-breaker banner title, "Try the full flow in the sandbox", "See what happened", "Covers already bought keep tracking and settle as usual.", "New SOL cover is paused (market volatility)", 20 calm minutes | `src/lib/risk/breaker.ts`, `src/lib/risk/regime.ts`, `src/lib/risk/config.ts`, `src/components/CircuitBreaker.tsx` |
| "Predict's test-money faucet is busy.", "Get test funds from Liqback", "Retry funding", the 100 test mUSDC + 0.02 SOL message, once per wallet per 24 hours, "This wallet already claimed its test funds today." | `src/lib/funding.ts`, `src/lib/test-funds.ts`, `src/components/FundingNotice.tsx` |
| "Waiting for faucet", "Copy address", "Reset wallet", "Export key (devnet only)" | `src/components/WalletPill.tsx` |
| 1,000 test mUSDC from Predict's faucet | `src/lib/pmamm-kit/burner.ts`, `src/components/tour/steps.ts` |
| "Cover pool", "Resolves from recorded prices", "Will SOL touch", "Resolution proof", "Open — watching the price", "Closed — keeper is resolving", "Resolved NO — not touched", "Resolved YES — touched", "Resolved on-chain at expiry", "resolveMarket" | `src/app/cover/[market]/policy-page.tsx` |
| "Check it yourself.", "Markets created and settled", "Real events on the explorer", "A live pool, real prices only", "One pool end to end", "pool open", "touch receipt", "settlement", "payout claim", the "Simulated" block | `src/app/proof/ProofView.tsx`, `src/config/proof.ts` |
| "Every cover is its own funded pool. Check it, then crash it.", "FULLY BACKED" and the other badges, "Open pools", "Backing", "Owed if all touch" | `src/app/safety/SafetyView.tsx`, `src/lib/safety/ledger.ts`, `src/lib/safety/report.ts` |
| "Judging Liqback? Sixty seconds, in this order." | `src/app/guide/guideContent.ts` |
| "How a payout happens", "Illustration · example values" | `src/lib/home/story.ts`, `src/components/PayoutStory.tsx` |
| The cover card beside the headline from 1024 px | `src/components/Hero.tsx`, `src/app/page.tsx` |
