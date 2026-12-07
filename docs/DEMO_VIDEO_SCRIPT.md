# Airbag demo video script — record-ready

For Nathan. Screen recording + voiceover. Hand the finished file (or an unlisted YouTube / Streamable / Google Drive link) to the dev **before Tuesday, Dec 8, 2026, 1:30 PM CST**, so it can go in the README. Hackathon submissions close **Tue Dec 8, 2026, 3:00 PM CST**.

| | |
|---|---|
| URL | [https://airbag-seven.vercel.app/](https://airbag-seven.vercel.app/) |
| Full cut | **1:50** (hard cap 2:00) |
| Hook (first line) | *“Watch this 25x SOL long get wicked. One tap, and the liquidation pays you.”* |
| Hero moment | Tap **Simulate -4% Scam Wick** → **AIRBAG DEPLOYED — PAYOUT LOCKED** → payout share card |
| X cut | 30 seconds, same hook and hero, at the bottom of this file |
| Cluster | Devnet cover (test mUSDC). Phoenix prices/positions are mainnet read-only. Say that once, plainly. |

All times below are **America/Chicago (CST)**.

---

## 1. Recording setup

Do this once, then leave the browser alone until you hit record.

**Picture**

- Resolution: **1920×1080** (preferred) or **1440×900**. 16:9 either way.
- Browser zoom: **100%**. If type looks small on a 1080p capture, **110%** is fine — do not go past 125% or the Crash cover card will clip.
- Window width: wide enough that the instrument (chart) and the **Crash cover** card sit side by side. The app maxes out at 1240px.
- Full-screen the browser, or at least hide the bookmark bar, extra toolbars, and any extension popups. A clean profile or a dedicated window is best.
- Dark dock / hidden desktop icons if you can. The site is bone paper (`#F4F1EA`); a busy wallpaper around it looks messy.
- OS notifications off. Phone on silent if it is in the shot.

**Sound**

- Record voiceover in a quiet room, slightly closer to the mic than feels natural.
- You can narrate live or record VO after and lay it on the timeline. Live is faster. If you flub a line, keep rolling and do a clean pickup — easier than restarting the on-chain flow.
- Speak a little slower than conversation. Leave a half-beat after you click, so the UI can land.

**What to preload (this matters more than the camera)**

1. Open [https://airbag-seven.vercel.app/](https://airbag-seven.vercel.app/) in the recording window. Stay on the **Protect** tab (it should already be selected in the header: **Protect** | **Underwrite**).
2. Wait until the header wallet pill says **Burner** and shows an **mUSDC** balance — not **Creating wallet…**, **Funding…**, **Not funded**, or **Needs fee SOL**. If it is stuck on funding, wait or hard-refresh once and wait again. Do **not** click **Connect Solflare** for this video.
3. Under the instrument, **Demo position** should be selected (not **Paste Phoenix wallet**). The title should read **25x Long SOL**.
4. Wait until the chart is past **Waiting for the Phoenix price…** and a live mark is ticking. You should see a crimson dashed **LIQ PRICE** line and a hatched **AIRBAG PAYOUT ZONE**.
5. On the **Crash cover** card, set (or confirm):
   - **Window:** **5m Fast** (leftmost pill). Do not use 15m / 1h / 24h — the demo wick is built for the short demo pool, and a long window also delays on-chain settlement.
   - **Pays when price hits:** **Liquidation** if it is available. If that chip is disabled, use the nearest **−%** chip that is enabled (live options are **−1% / −2% / −3% / −5% / −8%**, filtered by how close the demo liq line is).
   - **Cover:** leave the default, or tap **100%** if you want the largest “You receive if touched” number on camera.
   - **Stay covered — auto-renew:** **Off**.
6. Wait until **You pay** and **You receive if touched** show real dollar amounts — not the placeholder *“Cover is priced as soon as a position is loaded.”* Read those two numbers out loud once before you record, so the voiceover matches the screen. **Do not** use leftover example figures like $14.50 or $400; the quote moves with the pool.
7. Confirm the honest line under the quote is visible: **Payout locks in on touch, claimable at settlement.**
8. Optional but strongly recommended, in a **second window you will not record until a fallback**:
   - A resolved demo policy, already loaded: [https://airbag-seven.vercel.app/cover/8g1o5NjXaxKA6sxwWLDY5SWxxGjFz7KX6dsn9eSSL93g](https://airbag-seven.vercel.app/cover/8g1o5NjXaxKA6sxwWLDY5SWxxGjFz7KX6dsn9eSSL93g)
   - After the page finishes loading (it starts on **Loading…**), you should see **Resolution proof** with pool-opened, barrier-touch, and resolved signatures, plus **market account on Solscan ↗**.
   - Use this only if a live activate or wick hangs. See §4.

**Rehearse once, then reset**

Run Activate → Simulate wick once off-camera so you know the timing. Then click **Insure another position** (or reload Protect) and wait for a fresh quote before the real take. Do not start recording on a policy that is already locked or expired.

**Do not do these on camera**

- Do not paste a Phoenix wallet unless you already finished the core flow and still have time (you probably will not).
- Do not try to **Claim** a brand-new 5-minute cover in this video. Cash is claimable only at window expiry, which will not land inside 2 minutes. The hero is the *locked* payout, not the later claim.
- Do not present the wick simulator as a mainnet or Phoenix-verified trigger. The live UI badges it **Demo tool** / **Demo trigger** / **SIMULATED · DEMO**. That honesty helps with judges.

---

## 2. Full cut — 1:50 shot list

Read the **You pay** / **You receive if touched** amounts off the screen wherever the script says `$PREMIUM` and `$PAYOUT`.

| Time | On screen | Click / action | Voiceover (say exactly) |
|---|---|---|---|
| **0:00–0:08** | Full page just after load: logo, headline **One tap and your liquidation pays you.**, then the **25x Long SOL** chart with mark, oracle, dashed liq line, and hatched payout zone. Cursor idle, no clicking yet. | None. Start talking immediately. | **Watch this 25x SOL long get wicked. One tap, and the liquidation pays you.** |
| **0:08–0:20** | Hold on the instrument + **Crash cover** card. Point (don’t click) at **You pay $PREMIUM** and **You receive if touched $PAYOUT**. Let the sponsor strip be visible if it is on screen: **Phoenix · Predict Spark**, with Pyth shown as "supported, off on this beta" and Helius / OrbitFlare as RPC sponsors "not used on this beta" (do not say Pyth settlement or a private RPC is live: neither is). | Slow cursor point only. | **Airbag is one-click crash cover for Phoenix perps. This premium is priced live by Predict’s pm-AMM. A keeper watches the Phoenix price, and if it touches your strike in the window, the payout locks in.** |
| **0:20–0:28** | Same card. Cursor on the orange **Activate Airbag** button. | Click **Activate Airbag**. Leave the cursor there so the label changes can be read: **Opening cover pool…** → **Pricing on pm-AMM…** → **Arming…** → **Confirming…** | **No wallet popup — the demo burner is already funded on devnet. I tap Activate Airbag.** |
| **0:28–0:42** | Armed policy on the same card / **Your policy** panel. Look for a **tx ↗** link, and the chart now showing an armed state. Status line should still say payout locks on touch. | Click **tx ↗**. A Solscan tab opens at `solscan.io/tx/…?cluster=devnet`. Stay on it for about three seconds, long enough to show the signature and **Devnet**, then jump back to Airbag. | **That’s a real Solana devnet transaction. You can open the signature and check it yourself.** |
| **0:42–0:50** | Back on Protect, armed policy. The **Demo tool** badge is visible, with **demo pools only · cannot resolve early**. Cursor on the ink button **Simulate -4% Scam Wick**. | Pause a beat so the button can be read. Then click **Simulate -4% Scam Wick**. It may flip to **Sending wick…**. | **Now the labelled demo tool. I simulate a four percent scam wick.** |
| **0:50–1:08** **← hero** | On **#wick-stage**: the chart shakes, a crimson candle punches through the liq line, then the flash **SOL −4% WICK** with a red loss amount, then the orange stamp **AIRBAG DEPLOYED — PAYOUT LOCKED** with the **Demo trigger** badge, then the emerald **+$PAYOUT USDC** counter. | Do not click. Let the three-second sequence play. If the share card is below the fold, start a slow scroll the moment the emerald payout appears. | **Price smashes the liquidation line… Airbag deployed. Payout locked.** |
| **1:08–1:22** | The in-page payout card (1200×675 bone-paper receipt): logo, **AIRBAG DEPLOYED**, a line like **My 25x SOL long got wicked.**, the big emerald **+$PAYOUT USDC**, and a mode badge **SIMULATED · DEMO**. Under the card: **Download PNG** and **Post to X**. | Hover **Download PNG**, then **Post to X**. You do **not** need to click Post — do not leave the recording for the X compose window. Optional: click **Download PNG** if you want the file to appear in the dock. | **Here’s the share card, ready for X. The payout is parametric: it locks when price touches the strike, and each cover is fully funded in its own pool.** |
| **1:22–1:38** | Click the header tab **Underwrite**. Headline: **Earn estimated yield insuring degens.** Point at the line about funding Predict pm-AMM pools, and at any open or settled pool card if one is listed. If the page says **No open pools right now**, that is fine — the copy still tells the business story. | Click **Underwrite**. Scroll just enough to show the intro paragraph and a pool card or the empty state. | **Underwriters fund those pools and earn when a window expires untouched. Swap fees go to the protocol. The trader’s Phoenix position never leaves their wallet.** |
| **1:38–1:50** | Click **Protect** to return. End on the hero headline, or on the share card if it is still on screen — whichever looks stronger. Cursor still. | Click **Protect**. Hold the last frame for a second after you finish the line. | **Airbag. One tap and your liquidation pays you. Follow @airbagtrade.** |

**If a section runs long:** cut the Underwrite tab (1:22–1:38) and say the business line over the share card instead, then close. Do not drop the wick, the share card, the Solscan proof, or the Phoenix / pm-AMM mention.

**If a section runs short:** after the close, you may add one sentence over the footer trust note, without new clicks: *“Prices come from Phoenix mainnet. Cover is bought and settled on Solana devnet with test mUSDC.”*

---

## 3. Thirty-second cut for X

Same preload. Film this as a second take, or cut it from the full video. On-screen text is optional; the voiceover should stand alone with captions later.

| Time | On screen | Click / action | Voiceover |
|---|---|---|---|
| **0:00–0:05** | **25x Long SOL** chart, liq line, hatched zone, headline visible if possible. | None. | **Watch this 25x SOL long get wicked. One tap, and the liquidation pays you.** |
| **0:05–0:10** | Crash cover card, live **You pay** / **You receive** numbers. | Click **Activate Airbag**. Jump-cut if confirmation takes more than a couple of seconds. | **Phoenix perps, priced by Predict’s pm-AMM.** |
| **0:10–0:22** | Armed policy, then the wick sequence through **AIRBAG DEPLOYED — PAYOUT LOCKED** and the emerald payout. | Click **Simulate -4% Scam Wick**. Hold through the animation. | **A scam wick hits the liq line — payout locked, fully funded.** |
| **0:22–0:28** | Share card, big **+$PAYOUT USDC**. | No click, or a quick hover on **Post to X**. | **One tap and your liquidation pays you.** |
| **0:28–0:30** | Last frame of the card or the hero headline. | Hold. | **@airbagtrade** |

For the X post itself, the in-app **Post to X** button already drafts:

> My 25x SOL long got wicked. Airbag deployed: +$[PAYOUT] for $[PREMIUM].
>
> One tap and your liquidation pays you.

You can use that, and attach this 30-second clip, once the account and the launch-day plan are ready. Do not post before launch day.

---

## 4. Fallbacks if devnet is slow

Devnet and pool creation can stall. None of these change the story; they keep the video under 2:00.

**A. Activate hangs on Opening / Pricing / Arming / Confirming (more than ~20 seconds)**

Keep a straight face, stay on the button, and do not start apologizing on mic. Stop the take. Hard-refresh, wait for **Burner** + a live quote, and go again. If it fails twice, skip a live buy on the next take: use **Fallback C** for proof, and (if a policy from rehearsal is still **active** and still a **demo** pool) go straight to **Simulate -4% Scam Wick**.

**B. The wick button never appears**

It only shows on an **active demo** policy, and only while the keeper has demo sim enabled (it was on when this script was written). If you armed a non-demo pool, the UI will say: *“This is a real pool: it resolves from recorded Phoenix prices only. There is no simulator on it.”* Start over with **5m Fast** on the **Demo position**. If the button is missing on a demo policy, use **Fallback C** and show a policy that already has a **demo trigger** proof.

**C. You need on-chain proof without waiting on a new transaction**

Cut to the preloaded policy page:

[https://airbag-seven.vercel.app/cover/8g1o5NjXaxKA6sxwWLDY5SWxxGjFz7KX6dsn9eSSL93g](https://airbag-seven.vercel.app/cover/8g1o5NjXaxKA6sxwWLDY5SWxxGjFz7KX6dsn9eSSL93g)

Wait for **Resolution proof** to finish loading (the first paint says **Loading…** / **Not touched so far** — do not film that). Then click **market account on Solscan ↗**, or the signature links on steps 1–3. Voiceover:

*“Here’s a cover pool that already ran: opened by the keeper, touched, and resolved on-chain. Every step is on Solscan, on devnet.”*

This pool was a demo-sim touch that later resolved **YES**. Say that if you use it, so it is not confused with a live Phoenix print.

**D. Solscan is slow to load**

Do not sit on a spinner. Either (1) click **tx ↗** and immediately come back, saying the link is there, or (2) jump to the preloaded Solscan tab if you opened one after rehearsal, with `?cluster=devnet` visible in the URL.

**E. Burner is not funded**

Do not record. Wait until the pill shows an mUSDC balance. If it still says **Not funded** or **Needs fee SOL** after a refresh, stop and ping the dev — the faucet or keeper gas sponsorship is down, and a recorded error state will not help.

**F. You want a claim on camera**

Only possible if you pre-armed a **5m Fast** cover, triggered the wick, and then waited out the window **before** the take (about five minutes). Then the policy should move to **Claimable** and a **Claim** button appears. This is optional polish, not required. If you do it, say: *“The payout locked on the touch. The USDC is claimed at settlement — here it is landing.”* Never imply the claim happened at the moment of the wick.

---

## 5. What I could not confirm on the live site

Fetched Dec 5, 2026, from [https://airbag-seven.vercel.app/](https://airbag-seven.vercel.app/), the `/cover/[market]` route, `/api/price`, `/api/keeper/tick`, `/api/keeper/state`, and the shipped JS. There is no desktop browser in this environment, so I could not click the live Activate → wick path myself. Everything in the shot list is a control or screen that exists in the current UI or in that JS. These items still need a human check on the recording machine:

- **Exact premium and payout** — live quotes only. Do not memorize a number from this doc.
- **Which cover-% and trigger chips are pre-selected** after a cold load. Confirm **5m Fast** and a usable trigger before you record.
- **The painted share-card canvas** (headline, sparkline, **SIMULATED · DEMO** vs **ON-CHAIN · DEVNET** badge). The card, **Download PNG**, **Post to X**, and the tweet template are in the client code and mount after a touch; I did not see a rendered PNG.
- **Claim / early-exit on a fresh policy** — buttons exist on the policy and `/cover/[market]` pages (**claim**, **exit**, **Keep it**, **Early exit: sell this cover back to the pool**), but a new 5m window cannot be claimed inside this video. Do not script a live claim unless you pre-settled one (Fallback F).
- **Solana Explorer** — the live UI does **not** link to `explorer.solana.com`. Proof links are **View on Solscan (devnet) ↗**, **tx ↗**, and **market account on Solscan ↗**, all to `solscan.io/…?cluster=devnet`. There is also **open in Predict reference app ↗** (`pm-amm-devnet.vercel.app/market/…`) on the policy page. Use Solscan in the video; do not promise a Solana Explorer button that is not there.
- **Paste Phoenix wallet** and **Read my connected Solflare wallet** — implemented, not used in this script. Skip unless the core flow is already in the can and you have a mainnet pubkey with an open SOL/BTC/ETH perp.
- **How it works** — it is a section on the Protect page (three bullets, why-pm-AMM table, **Who resolves it**, **What is real here**), not a separate URL. `/how-it-works`, `/underwrite`, `/protect`, and `/demo` are 404s. Underwrite is a header tab on `/`, not its own route. You do not need the How it works section if Underwrite and the hero moment are clean.
- **The anti-gaming / solvency addendum** (halt zone, utilization stop, crash caps) may not all be visible as UI chrome yet. The script only claims what the live product already says: parametric lock on price touch, and each cover in its own funded pool. Do not ad-lib unaudited guarantees.

If the build changes between now and Tuesday morning, walk the preload checklist once and retake anything whose button label moved. The keeper still had **demoSimEnabled: true** and a funded keeper wallet when this was written; Tuesday’s planned 8 AM CST smoke test and 11 AM CST keeper check are the last chance to catch a broken demo path before you record for real.
