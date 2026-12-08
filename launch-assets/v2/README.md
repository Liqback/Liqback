# Liqback launch kit v2 (Public Beta · Devnet)

Six cards and one silent clip (MP4 and WebM), drawn in the look of the site as it is now: the dark "control room" home page, one price / one payout / one key, `#FF4D00` as the only accent. Built Mon Dec 7, 2026. Nothing has been posted. The first kit (`launch-assets/*.png`, the light "bone" look) is untouched.

Every card and every frame of the clip carries **Public Beta · Devnet** and **Test money**.

**Renamed Dec 7, 2026.** The product's name changed at 10:19 PM CST and the sources in `src/` now say Liqback. The PNGs and videos in this folder were rendered before that and still show the earlier name: do not post them. They are replaced, and the old video files removed, when the kit is rendered again on the renamed build; the file names in the table below are the ones that render writes, and the figures in the footage rows are still the Dec 7 take's.

## The assets

Each PNG also exists at `@2x` (same name + `@2x`). A light ("bone") set with the same names is in `light/`, for a light page or a printed sheet; the site's default is dark, so post the dark set.

| File | Size | Use it for | Headline on the card | Alt text | Suggested post line |
|---|---|---|---|---|---|
| `01-promise-1200x675.png` | 1200×675 | Thread post 1: the promise | Liquidated by a wick? Liqback pays you. | Headline "Liquidated by a wick? Liqback pays you." beside an illustrated candle chart: a wick touches a dashed liquidation line marked "payout locked". Example: pay $14.56, get $400.00 if touched. Public Beta, Devnet, test money. | Liquidated by a wick, then price bounces without you? Liqback is cover at your own liquidation price on Phoenix perps. Public beta on devnet, test money only. |
| `02-same-wick-1200x675.png` | 1200×675 | Post 2: why a trader wants it | Same wick. Different ending. | Two panels with the same candle chart. Without Liqback: margin lost −$400.00, you end up −$400.00. With Liqback: margin lost −$400.00, Liqback payout +$400.00, cover cost −$14.56, you end up −$14.56. Labelled illustration and example. | Same wick, two endings. An example with our own pricing code: a $400 margin, a 1-hour cover, $14.56. Not a quote; devnet test money. |
| `03-how-it-works-1200x675.png` | 1200×675 | Post 3: how it works | How a payout happens | A candle chart with three markers (01 Activate, 02 Wick · payout locked, 03 Claim · window ends) over three steps: one tap arms cover at your liquidation price; price touches your line and the payout locks, recorded on-chain; when the window ends, claim your payout. | Three steps: one tap arms cover at your liquidation price. A wick touches the line and the payout locks. When the window ends, you claim it. |
| `04-try-it-1200x675.png` | 1200×675 | Tester call to action | Try it in a minute. Free test money. | "Try it in a minute. Free test money." with the site address and four steps: open the site and tap Try it now; tap Activate Liqback; run the simulated wick; claim when the window ends. | Try it in a minute, no wallet to install: liqback.vercel.app. Free test mUSDC on devnet; the wick in the sandbox is simulated and labelled so. |
| `05-proof-1200x675.png` | 1200×675 | Judges: proof by numbers | Check it yourself. | Two blocks kept apart. Live, read from Solana devnet with the read time: pm-AMM markets created, settled on-chain, average settle lag, outside wallets and policies (0 · 0), Phoenix liquidation fills in 24 hours. Simulated: 0 underfunded pools and 0 losses beyond seed in 840 runs per rule set, marked "not a test of the rules live today". Where to verify: /proof, /stats, /safety. | For judges: live numbers and simulated numbers, kept apart, each with where to check it. liqback.vercel.app/proof |
| `06-promise-square-1080x1080.png` | 1080×1080 | Square placements (the strongest card, 01) | Liquidated by a wick? Liqback pays you. | Same as card 01, square. | Same as card 01. |
| `liqback-clip-1920x1080.mp4` | 1920×1080, 26 s, 30 fps, H.264 MP4, no audio track, 1.5 MB | Thread post 2 or the pinned post on X | Captions, in order: "You're long. That line is your liquidation price." / "One tap arms cover at that line." / "Then a wick hits it." / "The payout locks at the touch." / "When the window ends, you claim it." / end card "One tap and your liquidation pays you." | Animated illustration: candles drift down to a dashed liquidation line, a tap arms cover, a wick touches the line and "payout locked $400.00" appears, the window ends and the payout is claimed. Ends on the site address. Labelled illustration with example values, Public Beta, Devnet. | One wick, start to finish, in 26 seconds. An illustration with example values; the real thing runs on devnet with test money at liqback.vercel.app |
| `liqback-clip-1080x1080.mp4` | 1080×1080, 26 s, 30 fps, H.264 MP4, no audio track, 1.2 MB | Square placements on X | Same captions | Same as above, square. | Same as above. |
| `liqback-clip-1920x1080.webm`, `liqback-clip-1080x1080.webm` | The same two clips as VP9 WebM, 1.8 MB and 1.6 MB | The recordings the MP4s are made from; for a web page that plays WebM | Same captions | Same as above. | Same as above. |
| `liqback-product-1920x1080.mp4` | 1920×1080, 59.7 s, 30 fps, H.264 MP4, no audio track, 3.3 MB. Nothing is cut but the 5-minute wait; one word is covered (the local build's address on the share receipt, 20.5 s to 25.2 s, under a plain box) | The real product after the clip's illustration: a reply in the thread, or for judges | Captions, in order: "The real page, on a sandbox position." / "One tap: Activate Liqback." / "Cover is armed at the liquidation price." / "A simulated wick hits the line." / "The payout locks at the touch." / "The claim opens when the window ends." / card "5 minutes later" / "The window ended. Claim." / "Claimed: $500.29 in test mUSDC." | Screen recording of the Liqback home page on a local build, framed with "Real product footage", "Public Beta · Devnet" and "Test money": a simulated 25x SOL long on a sandbox pool, one tap on Activate Liqback, the simulated wick, "LIQBACK TRIGGERED — PAYOUT LOCKED" at +$500.29, a card for the 5-minute window, then $500.29 claimed for a $19.03 premium. | The real page, not an illustration: one tap arms cover, a simulated wick locks a $500.29 payout, and it is claimed when the 5-minute window ends. Devnet, test mUSDC. |
| `liqback-product-1080x1080.mp4` | 1080×1080, 59.7 s, 30 fps, H.264 MP4, no audio track, 2.4 MB. The same cut and the same cover | Square placements | Same captions | Same as above, square. | Same as above. |

## The name and the logo: one place

`src/config.json` holds the name (`name`: Liqback), the wordmark (`wordmark`: LIQBACK), the tagline (`tagline`: "Liqback, liquidation cover for Phoenix perps.", the line over the clip's end card), the long form (`displayName`), the X handle (`handle`), the site address printed on the assets (`siteUrl`) and the address the live numbers are read from (`liveBase`). Change a value and render again; every card, the clip and the footage frame pick it up, and the video file names start with the name in lower case.

The logo is drawn in one function (`lockup` in `src/common.js`), used by every card's header, the clip and the footage frame. The mark is `src/brand/mark.svg`: logo C, "Return" (the Return-key arrow, white on the `#FF4D00` square), chosen Dec 7, 2026. The wordmark beside it is set by the page in Space Grotesk 700, the same proportions as the logo's own lockup drawing (mark 36, letters 20, 0.08em apart), so it is light on the dark set and dark on the light one. To change the logo, replace that one file and render again; no other file changes:

- `src/brand/mark.svg`: the mark alone, square.
- `src/brand/lockup.svg` (not there today): mark and wordmark as one drawing. If present it takes the place of both; draw the letters in `currentColor` so they follow the theme.

`mark.svg` holds the same outline as the site's own mark (`LOGO_MARK_PATH` in `src/lib/logo.ts`); if the site's mark changes, change this file too. With no `mark.svg` the kit draws the site's mark from that module instead.

The words on the cards that quote the page (`Activate Liqback`, and `LIQBACK ARMED` in the take script) are typed as the page prints them.

## Where every number comes from

No number is typed into a card. Each is one of three kinds, and a card never mixes two kinds in one figure.

| Number | Kind | Source | Read |
|---|---|---|---|
| 373 pm-AMM markets created · 365 settled on-chain · 22.7 s average settle lag (card 05) | **Live** | `https://airbag-seven.vercel.app/api/stats`: `pools.created`, `pools.settled`, `pools.avgSettleLagSecs` | 11:44 AM CST, Mon Dec 7, 2026 (the response's own `now`, printed on the card) |
| 318 of those pools are sandbox pools (card 05, fine print) | **Live** | `/api/stats`: `pools.demo` | Same read |
| 0 outside wallets · 0 policies (card 05) | **Live** | `/api/stats`: `traction.wallets`, `traction.policies` (the site's own traction count, which leaves out the team's and the tests' wallets) | Same read |
| 176 liquidation fills · $322.9K on Phoenix mainnet in the last 24 h (card 05) | **Live** | `https://airbag-seven.vercel.app/api/health`: `tape.fills`, `tape.notionalUsd` ($322,944.76, shortened on the card); used only when the tape is `fresh` and `complete` | Same read; the tape itself is as of 11:40 AM CST |
| 0 underfunded pools · 0 losses beyond seed · 840 runs per rule set · 2 rule sets (card 05) | **Simulated** | `src/config/proof.ts` (`SIM_RULE_SETS`, which `tests/proof.test.ts` checks against `docs/pause-study/results-final-lp.txt`). The card says "Not a test of the rules live today", as `/proof` does (`simScopeNote`), and names both rule sets. | At render, from the repo |
| $400.00 payout, $14.56 cost, 1-hour window, liquidation 5% below price, $400 margin (cards 01, 02, 06, the clip) | **Example** | Computed by `src/repo-data.ts` with the repo's pricing functions, the same chain the cover card uses for its indicative quote: `chooseStrike` → `seedPriceBps` (SOL base volatility 0.85 × `PRICE_MULT` 1.3, floored at 3%) → `syntheticMarket` (5,000 seed, the devnet default) → `quoteCover` (2% fee and price impact included). A made-up SOL long at a made-up $60 price. Labelled "example" beside each figure and "not a quote" in the footer. | At render, from the repo |
| "Windows start at 5 min", "The demo window is 5 min" (cards 03, 04) | Product constant | `src/lib/cover-face.ts` (`ADJUST_DEFAULTS.duration`, `WINDOW_WORDS`) | At render, from the repo |

The colours are read from `src/styles/globals.css` at render time, the fonts are the three files in `src/assets/webfonts`, the logo is `src/brand/mark.svg` (see "The name and the logo: one place"), and the candle chart is the home page's own illustration (`src/lib/home/story.ts`), stretched vertically on some cards.

## Refresh the live numbers on launch morning

Only card 05 carries live numbers. From the repo root:

```powershell
node launch-assets/v2/src/render.mjs
```

That reads `/api/stats` and `/api/health` from the live site, writes `src/data/live.json` and `src/data/data.js`, and renders every card at 1x and @2x with the new read time printed on card 05. Then look at `05-proof-1200x675.png` before posting. Other forms:

```powershell
node launch-assets/v2/src/render.mjs proof
```

```powershell
node launch-assets/v2/src/render.mjs --theme=light
```

```powershell
node launch-assets/v2/src/render.mjs --offline
```

`proof` renders only card 05; `--theme=light` writes the light set into `light/`; `--offline` reuses the last read (the card keeps that read's time). The run fails if a card's content leaves its frame, if a font does not load, or if the simulated rule sets stop agreeing with what the card says. If the keeper's tape is not fresh and complete, the Phoenix row is left off the card. The run needs the repo's `node_modules` (it uses the repo's own Playwright and tsx); in a worktree without one, Node finds the main checkout's. If Playwright's browser build is not installed, the newest headless Chromium already on the machine is used; nothing is downloaded.

If outside wallets and policies are no longer 0 by then, the card shows the new counts by itself.

## The clip

`src/clip.html` is the clip as a page: every frame is drawn from a time, so `src/record.mjs` steps the clock one frame at a time, screenshots each frame and pipes them to the ffmpeg that Playwright ships (it only writes WebM: VP9 in the build on this machine). Open `src/clip.html` in a browser to watch it loop in real time.

```powershell
node launch-assets/v2/src/record.mjs
```

It is an illustration with the worked example, labelled "Illustration · example values" on screen for the whole animation; it shows no live data and no real product footage.

**MP4 for X.** `src/mp4.mjs` makes the two MP4s from the two WebMs with a full ffmpeg (give it the path to `ffmpeg.exe`, or leave it off when ffmpeg is on PATH), one encode at a time, and prints what ffprobe reads from each file:

```powershell
node launch-assets/v2/src/mp4.mjs "E:/Claude/tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe"
```

The MP4s are H.264 High, yuv420p, a constant 30 fps (780 frames, 26.00 s), with faststart and no audio track. The script also takes care of colour: the WebM holds BT.601 colour (the recorder feeds it JPEG screenshots), so the script marks each WebM as BT.601 without re-encoding it and converts to BT.709 for the MP4, which is what players expect of HD video. Without that step the orange plays slightly yellow (#FE5800 for #FF4D00). What it runs for each clip, should you need it by hand:

```powershell
ffmpeg -i liqback-clip-1920x1080.webm -an -vf "scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv" -c:v libx264 -preset slow -crf 18 -profile:v high -level:v 4.2 -r 30 -fps_mode cfr -movflags +faststart liqback-clip-1920x1080.mp4
```

After a new recording (`record.mjs`), run `mp4.mjs` again.

## Real product footage

Recorded on Dec 7, 2026, in one take from 15:21 to 15:27 CST, on a local e2e build running as the test keeper: the first real run of both scripts, clean the first time. The cover, the keeper's resolution and the claim are devnet transactions; their Solscan links and the figures the page showed are in `src/data/product-take.json`. One thing is covered. From 20.5 s to 25.2 s into the video the page's share receipt ("Your liquidation just paid you.") is in frame, and the first word of its footer is the host the page is served from, which on this build was the build's own address (`localhost:3100`) and not the site's. A plain box in the frame's colour, 91×15 px at the bottom edge of the footage, covers that one word for those 4.6 s; nothing is written in its place and nothing else of the page is covered or cut. The box is the `covers` entry in `src/data/product-edit.json`, with its reason. The video was cut again from the same take for this (Dec 7, same length, no new recording). To take it again:

1. A local e2e build on port 3100, running as the test keeper (never the live site, never the live keeper), with the suite's burner funded by the suite's own setup project (`playwright test --project=setup`). This needs the e2e lock.
2. The take, on that build:

```powershell
node launch-assets/v2/src/product-take.mjs --state=.data/e2e/burner.json --keeper=<test keeper address> --out=E:/Claude/scratch/liqback-product-take
```

It refuses any address but `http://localhost:3100` and any keeper but the one named. It opens the sandbox position, taps Activate Liqback, waits for LIQBACK ARMED, sends the simulated wick, waits for the "LIQBACK TRIGGERED — PAYOUT LOCKED" banner (found by its part name, `data-part="payout-locked"`, not by its words; the words it showed go into the take's record as `shown.lockedBanner`), waits out the 5-minute window and claims: real devnet transactions with test mUSDC. It records the page as the browser drew it, in real time, and draws nothing onto it. Since the first take it leaves 60 px more of the page above the chart after the wick, so that the receipt's footer and its host stay below the screen; that change has not been run yet, so look at the receipt seconds of a new take before posting it.

3. The cut, which needs no server:

```powershell
node launch-assets/v2/src/product-cut.mjs --take=E:/Claude/scratch/liqback-product-take --ffmpeg="E:/Claude/tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe"
```

It writes `liqback-product-1920x1080.mp4` and `liqback-product-1080x1080.mp4` (H.264, the same settings and colour handling as `mp4.mjs`): the footage inside the kit's frame with "Real product footage", "Public Beta · Devnet" and "Test money", captions, a ring on each tap and the take's clock. Every piece plays at the speed it was recorded; the wait for the window is cut, and the cut is a card that says how long was skipped. The page's own "SANDBOX", "Simulated" and "Simulated wick" labels stay in frame because the browser window is shown whole, never cropped. The only thing the cut can draw over the footage, besides the tap ring, is a plain box listed under `covers` in the edit (the take's clock from and to, a rectangle in the take's pixels, and why); a new edit has none. The edit is written to `src/data/product-edit.json` and the take's marks, figures and transaction links to `src/data/product-take.json`; after a new take, commit both with the MP4s and update their rows in the table above. An edit belongs to one take (its `take` is the take's start time): delete `src/data/product-edit.json` before cutting a new take, or the cut stops and says whose edit it is.

## The captioned demo, no voice

`liqback-demo-captioned-1920x1080.mp4` is a stand-in for the narrated demo video: the full cut of `docs/DEMO_VIDEO_SCRIPT.md`, row by row and in the script's order, with the script's spoken lines as captions beside the footage (shortened to read in the time on screen) and no sound. **It has not been made yet: the sources below were written on Dec 8, 2026 and checked without a browser; nothing here has been recorded or rendered.**

It is cut from two takes of the same local e2e build (test keeper, the suite's funded burner), one after the other:

- rows 3 to 5 (activate, the simulated wick, the claim) come from the product take above;
- every other row comes from a second take, `demo-take.mjs`: the home page, the simulated position, "Try a real trader" with the 5-minute window and one tap of Activate Liqback (a real devnet purchase with test mUSDC on a real pool), the pool's page open and then resolved, `/proof` as far as "Real events on the explorer" (the block badged "Simulated" stays off screen, or the scene is left out), `/safety`, and `/guide#judges`. The three pages are recorded while the real pool's 5-minute window runs out.

```powershell
node launch-assets/v2/src/demo-take.mjs --state=.data/e2e/burner.json --keeper=<test keeper address> --out=E:/Claude/scratch/liqback-demo-take
```

```powershell
node launch-assets/v2/src/demo-cut.mjs --product=E:/Claude/scratch/liqback-product-take --demo=E:/Claude/scratch/liqback-demo-take --ffmpeg="E:/Claude/tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe"
```

Run the demo take after the product take has ended (same build, same burner), and cut the product video first, so that a cover added to its edit is used here too. `--plan` in place of `--ffmpeg` prints the cut list and stops; `--stills=<folder>` writes a PNG of every caption, card and cut to look at before the encode.

What the cut does and does not do:

- Every piece plays at the speed it was recorded. A wait is cut, never sped up. The two long waits (the cover window running out, rows 5 and 8) are a card that says how long was skipped, measured from the take ("5 minutes later" only if that is what it was). A wait trimmed inside a row (finding a trader, the activate stages) shows a chip beside the caption with the seconds cut. Rows 9 to 11 were recorded during row 8's wait, and a chip says so.
- The script's [PREMIUM] and [PAYOUT] are the amounts the page showed in the take. Row 8's caption follows what the pool did (resolved NO, or YES), and row 10's follows the badge `/safety` showed.
- A row whose scene could not be recorded is left out and the cut prints why: no public Phoenix trader held a position, cover was not on sale for it, its premium was more than the take may spend (150 test mUSDC, then half the cover is tried), or the pool had not resolved 14 minutes later. Nothing stands in for a missing row.
- The frame carries "Public Beta · Devnet" and "Test money" throughout, the script row, the take and its clock, and the labels the script asks to burn in ("Devnet · test money", "Simulated wick", the time skipped). The end card is the site's headline, `liqback.vercel.app` and "Public Beta · Devnet"; no X handle appears anywhere in this video, as the script asks.
- Nothing is drawn on the footage but the tap ring and the plain boxes listed as covers (the product take's from `src/data/product-edit.json`, the demo take's from an optional `src/data/demo-covers.json`).
- It stops rather than write a video longer than the script's 2:00 cap, one that prints the earlier name or a local address in the frame, or a caption with a word the kit never uses.

What a viewer should know, and the frame says: this is a local build with its own test keeper, so `/proof` and `/safety` show that keeper's pools, not the live site's, and on this build the liquidation tape on the home page reads "unavailable" (the test keeper keeps no tape). The real position is read from mainnet; its cover pool is on devnet.

## What the kit does not claim

- No users, volume or traction: the live site counts 0 outside wallets and 0 policies, and card 05 prints both zeros. The 373 markets are the system's own activity (sandbox pools and our tests), and the card says so.
- The simulated result is not presented as a test of today's rules; the card says it is not.
- The example price is not a quote and is not the price a trader will see: a live quote reads the live price, today's volatility and the real pool.
- "Liqback pays you" means the payout locks when price touches your line and is claimable when the window ends. The cards say "locks" and "claim when the window ends", and card 03's footer says Liqback pays on a price touch.
- "Try it in a minute" covers arming cover and seeing the payout lock in the sandbox; the claim opens when the 5-minute window ends, and card 04's step 4 says so.
- Words not used anywhere: token, airdrop, reward, "money is safe", instant, guaranteed, risk-free, insurance. No personal names.
- The product footage is not the live site and not real money: one take on a local build with the test keeper, on a sandbox pool, so the wick is simulated and the payout is test mUSDC. Every frame carries "Public Beta · Devnet" and "Test money", the page's own "Sandbox" and "Simulated" labels stay in frame, and the local build's address on the share receipt is under a plain box (see "Real product footage" above).

## Files

```
launch-assets/v2/
  01..06 *.png, *@2x.png        the dark set (post these)
  light/                         the same six on the light theme
  liqback-clip-1920x1080.mp4, liqback-clip-1080x1080.mp4     the clip for X (H.264)
  liqback-clip-1920x1080.webm, liqback-clip-1080x1080.webm   the recordings (VP9)
  liqback-product-1920x1080.mp4, liqback-product-1080x1080.mp4   real product footage (H.264)
  liqback-demo-captioned-1920x1080.mp4                           the captioned demo, no voice (not made yet)
  src/
    config.json                  the name, wordmark, tagline, X handle, site address
    brand/mark.svg               the mark: logo C, "Return" (a lockup.svg here would replace mark and wordmark)
    render.mjs                   the one render command (cards)
    record.mjs                   the clip recorder (WebM)
    mp4.mjs                      WebM to H.264 MP4, with a full ffmpeg
    product-take.mjs             one take of the real product on the local e2e build (first run Dec 7, 2026)
    product-cut.mjs, product.html  the take framed, captioned and encoded as H.264 MP4
    demo-take.mjs                a second take for the captioned demo: home, a real trader and its pool, the three pages (not run yet)
    demo-plan.mjs                the demo's cut list and caption track, from the two takes' marks
    demo-cut.mjs, demo.html      the two takes as the script's full cut, captioned, H.264 MP4 (not run yet)
    lib.mjs                      builds data/data.js: config + site colours + repo data + live read
    repo-data.ts                 words, logo, candles, simulated result and the worked example, from the repo's code
    base.css, common.js          the shared look and the chart
    01..06 *.html, clip.html     the sources
    data/live.json               the last live read (what card 05 shows)
    data/data.js                 everything the pages read; written by lib.mjs
    data/product-take.json       the take's marks, the figures the page showed and its Solscan links
    data/product-edit.json       the cut of that take: pieces, captions, the card for the wait and the one cover
    data/demo-take.json, data/demo-cut.json   written by demo-cut.mjs: the demo take's record and the cut list of the video it made
```
