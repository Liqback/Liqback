# Liqback launch kit v2 (Public Beta · Devnet)

Six cards, one silent clip (MP4 and WebM), real product footage, a 37-second launch cut (silent and narrated) and the narrated demo, drawn in the look of the site as it is now: the dark "control room" home page, one price / one payout / one key, `#FF4D00` as the only accent. Built Mon Dec 7, 2026; every file here was made again on Tue Dec 8, 2026, after the rename: the cards and the clip from the sources of train 10 (main `d1550c1`), the product footage and the demo take from takes on a local build of train 11 (main `0e872bd`), and the product shots of the launch cut and the demo from a 2x take on main `7480e11` (see "Takes at twice the pixels"). Nothing has been posted. The first kit (`launch-assets/*.png`, the light "bone" look) is untouched and still shows the earlier name.

Every card and every frame of the three videos carries **Public Beta · Devnet** and **Test money**.

**Renamed Dec 7, 2026; rendered again Dec 8.** The product's name changed at 10:19 PM CST on Dec 7. Every PNG and video in this folder was made after that, from sources that say Liqback, with the chosen mark (logo C, "Return"), and the six video files under the earlier name are removed. The live numbers on card 05 were read at 12:39 AM CST on Dec 8 from the live site, then at its Vercel address; both takes of the product were recorded between 1:50 and 2:05 AM CST on Dec 8. They are the second pair of that night: the first pair (1:04 to 1:19 AM, on the train 10 build) read "unavailable" where the page shows Phoenix liquidations, and its videos are replaced.

## The assets

Each PNG also exists at `@2x` (same name + `@2x`). A light ("bone") set with the same names is in `light/`, for a light page or a printed sheet; the site's default is dark, so post the dark set.

| File | Size | Use it for | Headline on the card | Alt text | Suggested post line |
|---|---|---|---|---|---|
| `01-promise-1200x675.png` | 1200×675 | Thread post 1: the promise | Liquidated by a wick? Liqback pays you. | Headline "Liquidated by a wick? Liqback pays you." beside an illustrated candle chart: a wick touches a dashed liquidation line marked "payout locked". Example: pay $14.56, get $400.00 if touched. Public Beta, Devnet, test money. | Liquidated by a wick, then price bounces without you? Liqback is cover at your own liquidation price on Phoenix perps. Public beta on devnet, test money only. |
| `02-same-wick-1200x675.png` | 1200×675 | Post 2: why a trader wants it | Same wick. Different ending. | Two panels with the same candle chart. Without Liqback: margin lost −$400.00, you end up −$400.00. With Liqback: margin lost −$400.00, Liqback payout +$400.00, cover cost −$14.56, you end up −$14.56. Labelled illustration and example. | Same wick, two endings. An example with our own pricing code: a $400 margin, a 1-hour cover, $14.56. Not a quote; devnet test money. |
| `03-how-it-works-1200x675.png` | 1200×675 | Post 3: how it works | How a payout happens | A candle chart with three markers (01 Activate, 02 Wick · payout locked, 03 Claim · window ends) over three steps: one tap arms cover at your liquidation price; price touches your line and the payout locks, recorded on-chain; when the window ends, claim your payout. | Three steps: one tap arms cover at your liquidation price. A wick touches the line and the payout locks. When the window ends, you claim it. |
| `04-try-it-1200x675.png` | 1200×675 | Tester call to action | Try it in a minute. Free test money. | "Try it in a minute. Free test money." with the site address and four steps: open the site and tap Try it now; tap Activate Liqback; run the simulated wick; claim when the window ends. | Try it in a minute, no wallet to install: liqback.fun. Free test mUSDC on devnet; the wick in the sandbox is simulated and labelled so. |
| `05-proof-1200x675.png` | 1200×675 | Judges: proof by numbers | Check it yourself. | Two blocks kept apart. Live, read from Solana devnet with the read time: pm-AMM markets created, settled on-chain, average settle lag, outside wallets and policies (0 · 0), Phoenix liquidation fills in 24 hours. Simulated: 0 underfunded pools and 0 losses beyond seed in 840 runs per rule set, marked "not a test of the rules live today". Where to verify: /proof, /stats, /safety. | For judges: live numbers and simulated numbers, kept apart, each with where to check it. liqback.fun/proof |
| `06-promise-square-1080x1080.png` | 1080×1080 | Square placements (the strongest card, 01) | Liquidated by a wick? Liqback pays you. | Same as card 01, square. | Same as card 01. |
| `liqback-launch-1920x1080.mp4` | 1920×1080, 37.4 s, 60 fps, H.264 High (CRF 14, faststart), no audio track, 14.0 MB. Real footage from two Dec 8 takes, cut for length, never sped up; the product shots recorded at twice the pixels | The launch post on X, built for a muted autoplay feed; the pinned post | On-screen lines, in order: "You were right about the trade." / "One wick liquidated you anyway." / "116 liquidation fills on Phoenix in the last 24 hours." / "One tap." / "One tap. $19.03 covers your position." / "Then the wick hits." / "Liquidated." / "Liquidated. But your Liqback locks $500.42." / "The window ends. Claim." / "$19.03 in. $500.42 claimed." / "Works on real Phoenix positions." / "Cover your position for just $5.00." / end card "One tap and your liquidation pays you." | Two type cards ("You were right about the trade.", then on orange "One wick liquidated you anyway."), a card with Phoenix mainnet's 116 liquidation fills in 24 hours as the Liqback page showed them, then real screen footage punched in: one tap on Activate Liqback ($19.03 premium), a simulated wick and "LIQBACK TRIGGERED — PAYOUT LOCKED" at +$500.42, the claim after the 5-minute window, and a real 24x Long BTC position from Phoenix mainnet with cover armed on a devnet pool for $5.00. Ends on the site address. Public Beta, Devnet, test money. | You were right about the trade. One wick liquidated you anyway. Liqback is one-tap cover at your liquidation price on Phoenix perps. Public beta on devnet: try it with free test money at liqback.fun |
| `liqback-launch-1080x1080.mp4` | 1080×1080, 37.4 s, 60 fps, H.264 High (CRF 14, faststart), no audio track, 10.8 MB. The same cut, with the footage above the caption | Square placements on X | Same lines | Same as above, square. | Same as above. |
| `liqback-launch-voiced-1920x1080.mp4`, `liqback-launch-voiced-1080x1080.mp4` | The same two cuts with a narration track: 10 computer-made lines (Kokoro, voice af_heart, speed 1.0, generated locally from the launch script as revised on Dec 8, `src/audio/launch-lines-v4.json`, read by `src/audio/say2.py` with pauses at its commas and stops and its own pace per line; the voice says "Lickback" so the name is pronounced right, and the screen says Liqback), with quiet background music under it (see "Music" below), one AAC track, 48 kHz stereo, at −16 LUFS; 14.9 MB and 11.7 MB. No pause between two lines is longer than 2 s. The silent files stay the default | Where sound plays: a reply, a page, a pitch | Spoken: "You were right about the trade." / "One wick, liquidated you anyway." / "One hundred and sixteen liquidation fills on Phoenix, in the last twenty-four hours." / "One tap. Nineteen dollars and three cents covers your position." / "Then, the wick hits." / "Your position? Liquidated. But your Liqback locks five hundred dollars and forty-two cents." / "The window ends, and you claim it." / "And it works on real Phoenix positions." / "Liqback lets you cover your position, for just five dollars." / "Come try Liqback! One tap, and your liquidation pays you." | Same as above, with each line starting on what it names. | Same as above. |
| `liqback-launch-poster-1920x1080.png`, `liqback-launch-poster-1080x1080.png` | One PNG per size: the orange "One wick liquidated you anyway." card | The video's cover image where a platform asks for one | "One wick liquidated you anyway." | The orange type card from the cut. | — |
| `liqback-clip-1920x1080.mp4` | 1920×1080, 26 s, 30 fps, H.264 MP4, no audio track, 1.2 MB | Thread post 2 or the pinned post on X | Captions, in order: "You're long. That line is your liquidation price." / "One tap arms cover at that line." / "Then a wick hits it." / "The payout locks at the touch." / "When the window ends, you claim it." / end card "One tap and your liquidation pays you." | Animated illustration: candles drift down to a dashed liquidation line, a tap arms cover, a wick touches the line and "payout locked $400.00" appears, the window ends and the payout is claimed. Ends on the site address. Labelled illustration with example values, Public Beta, Devnet. | One wick, start to finish, in 26 seconds. An illustration with example values; the real thing runs on devnet with test money at liqback.fun |
| `liqback-clip-1080x1080.mp4` | 1080×1080, 26 s, 30 fps, H.264 MP4, no audio track, 1.1 MB | Square placements on X | Same captions | Same as above, square. | Same as above. |
| `liqback-clip-1920x1080.webm`, `liqback-clip-1080x1080.webm` | The same two clips as VP9 WebM, 1.7 MB and 1.4 MB | The recordings the MP4s are made from; for a web page that plays WebM | Same captions | Same as above. | Same as above. |
| `liqback-product-1920x1080.mp4` | 1920×1080, 57.6 s, 30 fps, H.264 MP4, no audio track, 2.5 MB. Nothing is cut but the 5-minute wait, and nothing is covered | The real product after the clip's illustration: a reply in the thread, or for judges | Captions, in order: "The real page, on a sandbox position." / "One tap: Activate Liqback." / "Cover is armed at the liquidation price." / "A simulated wick hits the line." / "The payout locks at the touch." / "The claim opens when the window ends." / card "5 minutes later" / "The window ended. Claim." / "Claimed: $500.42 in test mUSDC." | Screen recording of the Liqback home page on a local build, framed with "Real product footage", "Public Beta · Devnet" and "Test money": a simulated 25x SOL long on a sandbox pool, one tap on Activate Liqback, the simulated wick, "LIQBACK TRIGGERED — PAYOUT LOCKED" at +$500.42, a card for the 5-minute window, then $500.42 claimed for a $19.03 premium. | The real page, not an illustration: one tap arms cover, a simulated wick locks a $500.42 payout, and it is claimed when the 5-minute window ends. Devnet, test mUSDC. |
| `liqback-product-1080x1080.mp4` | 1080×1080, 57.6 s, 30 fps, H.264 MP4, no audio track, 1.9 MB. The same cut | Square placements | Same captions | Same as above, square. | Same as above. |
| `liqback-demo-voiced-1920x1080.mp4` | 1920×1080, 97.2 s (1:37), 60 fps, H.264 High (CRF 14, faststart), AAC 192 kb/s at −16 LUFS, 70.5 MB. All 11 rows of the demo script, narrated (21 computer-made lines) and captioned, with quiet original music under the voice; waits are cut and each cut says how long; the frame closes in on the part of the page each row talks about | The demo video; for judges | The script's spoken lines as captions, shortened, from "You were right about the trade. One wick liquidated you anyway." to "Judges: the guide has a sixty-second tour."; cards "5 minutes later" and "7 min 35 s later"; end card "One tap and your liquidation pays you." | Screen recording of Liqback on a local build, narrated, with captions beside it: the home page; a simulated 25x SOL long; one tap on Activate Liqback; a simulated wick and "LIQBACK TRIGGERED — PAYOUT LOCKED" at +$500.42; the claim after the 5-minute window; then a real Phoenix position read from mainnet (24x Long BTC), cover bought on a devnet pool for $5.00, the pool resolved NO after its window; the proof, safety and guide pages. Public Beta, Devnet, test money. | The whole product in under two minutes: a payout on a simulated wick, then a real Phoenix position whose 5-minute cover resolves NO. Devnet, test mUSDC, recorded on a local test build. |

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
| 382 pm-AMM markets created · 376 settled on-chain · 24.7 s average settle lag (card 05) | **Live** | `https://liqback.fun/api/stats`: `pools.created`, `pools.settled`, `pools.avgSettleLagSecs` | 12:39 AM CST, Tue Dec 8, 2026 (the response's own `now`, printed on the card) |
| 321 of those pools are sandbox pools (card 05, fine print) | **Live** | `/api/stats`: `pools.demo` | Same read |
| 0 outside wallets · 0 policies (card 05) | **Live** | `/api/stats`: `traction.wallets`, `traction.policies` (the site's own traction count, which leaves out the team's and the tests' wallets) | Same read |
| 118 liquidation fills · $164.0K on Phoenix mainnet in the last 24 h (card 05) | **Live** | `https://liqback.fun/api/health`: `tape.fills`, `tape.notionalUsd` ($164,024.74, shortened on the card); used only when the tape is `fresh` and `complete` | Same read; the tape itself is as of 12:30 AM CST |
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

## The launch cut

`liqback-launch-1920x1080.mp4` and `liqback-launch-1080x1080.mp4` are the 37-second marketing cut: two type cards, one real figure, then the product itself, punched in so the numbers fill the frame. It is made from the same two takes as the demo (below), so it needs no site server and no new take:

```powershell
node launch-assets/v2/src/launch-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe> --voice=<launch voice folder>
```

`--plan` prints the beats and stops; `--stills=<folder>` writes a PNG of every beat, caption and close-up in both sizes without encoding; `--size=1920x1080` makes one size. `--voice=<folder>` (a folder of narrated lines with its `durations.json`) also writes `liqback-launch-voiced-*.mp4`: each line starts on what it names ("One tap" on the tap, the locked amount as its figure lands, "you claim it" on the claim, the last line once the end card's mark has landed), the lines are mixed into one track and brought to −16 LUFS (two-pass loudnorm, true peak −1.5 dB), AAC 192 kb/s, and the video stream is copied, not encoded again. Without `--voice` only the silent files are made. Both sizes also get a poster PNG, the orange card. The cut is drawn at 60 frames a second and encoded H.264 High at CRF 14 with faststart.

Which take each shot comes from is the `--product` and `--demo` folders, nothing else. A take recorded at 1x (its record has no `scale`) is never enlarged more than 1.6 times its own pixels: a close-up of it widens around its middle until it holds, and the strip on the stakes card is drawn at most 1.6 times its size. The cut prints and records (`capped` in `launch-cut.json`) every shot that was widened. A take at 2x keeps every close-up as drawn. In this cut the product shots are from the 2x product take and the stakes strip and real-position shots from the 1x demo take, so those are the widened ones. Two of those are kept tighter on purpose and marked `exact` (the cut prints the enlargement and the reason): the real position's cover card and the pool's armed policy. Widened to 1.6x, each would bring in part of the column beside it (the home page's headline, the pool's resolution proof), so each is framed on its card alone, at about 2x (landscape) and 1.8x (square), with no word cut at any edge. `src/launch.html` is the page: a top bar with the lockup and the "Public Beta · Devnet" and "Test money" chips and a bottom bar with the handle and the site address stay on every frame; between them a beat is either full-screen type or a crop of a take's frames beside (landscape) or above (square) one large caption.

What it shows, and where each thing comes from:

- **The hook** (4.25 s): "You were right about the trade." then, on orange, "One wick liquidated you anyway." The demo script's own opening lines.
- **The stakes** (5.8 s): "116 liquidation fills on Phoenix in the last 24 hours.", under the eyebrow "Phoenix perps · mainnet". The figure is the one the site's status strip shows in the demo take ("PHOENIX LIQUIDATIONS 24H · 116 FILLS · $156.6K"), and the strip and one row of the home page's tape are cropped from that take's frames under the headline, so the number on the card and its source are in one picture. The line under them says what it is: Phoenix mainnet data as the Liqback page shows it in this recording, read 1:43 AM CST, Dec 8, 2026 (the test keeper's read; see "Real product footage" for how it got there). The take's JSON record does not hold this figure, only its frames do, so the script carries it with the start time of the take it belongs to and stops on any other take: after a new demo take, read the strip in its frames and change `STRIP` in `launch-cut.mjs`.
- **One tap** (5.6 s): the cover card, the tap on "Activate Liqback" and the page opening the pool, then "LIQBACK ARMED". Captions "One tap." then "One tap. $19.03 covers your position." The caption's $19.03 is the premium paid in the product take (`shown.premiumPaid`); the card on screen before the tap shows its estimate, $19.01, marked ESTIMATE by the page.
- **The wick** (7.0 s): captions "Then the wick hits.", "Liquidated." as the wick lands and "Liquidated. But your Liqback locks $500.42." on the banner, while the spoken line runs over both. The key that sends it, the whole chart as the wick falls (the page's "SIMULATED WICK" and "POSITION LIQUIDATED" labels on it), a close shot of the wick itself at the liquidation line, then "LIQBACK TRIGGERED — PAYOUT LOCKED" and "+$500.42 USDC" punched in. The wick is the sandbox's simulated one: the page's own "SIMULATED WICK" label is in the shot and the caption's tags say "Simulated wick" and "Sandbox position". The caption says the payout locks at the touch and is claimed when the window ends.
- **The claim** (3.9 s): a chip says "5 minutes later" (the wait measured from the take's marks; it is cut, not sped up), then the tap on Claim and the page's line "+$500.42 claimed to your wallet for a $19.03 premium." The caption is those two figures and no multiple: "$19.03 in. $500.42 claimed." It holds 1.3 s on that line, so the next line of the voice follows within about 1.4 s.
- **A real Phoenix position** (5.5 s): the demo take's "Try a real trader" pick, a public trader's 24x Long BTC read from Phoenix mainnet, its cover card ("Crash cover", $152.91 if touched, $5.00 to pay, marked ESTIMATE), then the pool page's policy panel ("LIQBACK ARMED", payout if touched $152.94, premium $5.00), with the caption "Cover your position for just $5.00." on the card (its $5.00 is the premium the take then paid, `shown.realPremiumPaid`, the same as the card's estimate) The card and the panel are each framed on their own, clear of the headline and the resolution proof beside them. The tags say which half is which: "Position: Phoenix mainnet, read-only" and "Cover pool: devnet · test money".
- **The end card** (5.4 s, long enough for the last spoken line): the lockup, "One tap and your liquidation pays you.", the site address, "Try it with free test money. No wallet needed." and both chips.

Every piece plays at the speed it was recorded. Pieces join by a dissolve, a camera move within the same footage, or (into the real position) an orange wipe; a caption leaves about 0.2 s before the picture changes and the next arrives with it. Over a hold the camera closes in slowly; it never freezes. The script reads every amount from the takes' records and stops if the claimed line does not hold both figures, if the banner does not say TRIGGERED, if the take did not record its wick as simulated, if a caption has a word the kit never uses, or if the cut is shorter than 28 s or longer than 40 s; with `--voice` it also stops if two lines would overlap; before encoding it opens each beat in both sizes and stops if the type does not fit, or if the earlier name or a local address is on the page. `src/data/launch-cut.json` is the record of the cut it made.

## The clip

`src/clip.html` is the clip as a page: every frame is drawn from a time, so `src/record.mjs` steps the clock one frame at a time, screenshots each frame and pipes them to the ffmpeg that Playwright ships (it only writes WebM: VP9 in the build on this machine). Open `src/clip.html` in a browser to watch it loop in real time.

```powershell
node launch-assets/v2/src/record.mjs
```

It is an illustration with the worked example, labelled "Illustration · example values" on screen for the whole animation; it shows no live data and no real product footage.

**MP4 for X.** `src/mp4.mjs` makes the two MP4s from the two WebMs with a full ffmpeg (give it the path to `ffmpeg.exe`, or leave it off when ffmpeg is on PATH), one encode at a time, and prints what ffprobe reads from each file:

```powershell
node launch-assets/v2/src/mp4.mjs <path to ffmpeg.exe>
```

The MP4s are H.264 High, yuv420p, a constant 30 fps (780 frames, 26.00 s), with faststart and no audio track. The script also takes care of colour: the WebM holds BT.601 colour (the recorder feeds it JPEG screenshots), so the script marks each WebM as BT.601 without re-encoding it and converts to BT.709 for the MP4, which is what players expect of HD video. Without that step the orange plays slightly yellow (#FE5800 for #FF4D00). What it runs for each clip, should you need it by hand:

```powershell
ffmpeg -i liqback-clip-1920x1080.webm -an -vf "scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv" -c:v libx264 -preset slow -crf 18 -profile:v high -level:v 4.2 -r 30 -fps_mode cfr -movflags +faststart liqback-clip-1920x1080.mp4
```

After a new recording (`record.mjs`), run `mp4.mjs` again.

## Real product footage

Recorded on Dec 8, 2026, in one take from 1:58 to 2:04 AM CST, on a local e2e build of train 11 (main `0e872bd`) running as the test keeper. The cover, the keeper's resolution and the claim are devnet transactions; their Solscan links and the figures the page showed are in `src/data/product-take.json` (the card's estimate before the tap was $19.01 to pay and $500.00 if touched; the premium paid was $19.03, the policy read "Pays $500.42 if SOL touches $57.75", and the payout locked and claimed was $500.42). Nothing is covered in this take: the page's share receipt ("Your liquidation just paid you.") is in frame after the wick, drawn flat as the site draws it since train 11, and its footer, which prints the host the page is served from (on this build `localhost:3100`), stays below the screen.

The status strip at the top of the page reads "PHOENIX LIQUIDATIONS 24H · 116 FILLS · $156.6K" and SOL, BTC and ETH "NORMAL" in every frame, and the home page shows liquidation chips. Those are the test keeper's own read of Phoenix mainnet, as of 1:43 AM CST: one pass of the keeper's tape job, run by hand before the takes. Card 05's 118 fills · $164.0K is the live site's read at 12:39 AM; the two were read by different keepers at different times, and neither is drawn from the other.

Earlier takes, all replaced: the Dec 7 take, the first run of both scripts, showed the earlier name and needed a plain box over that one word; the first Dec 8 take (1:04 to 1:10 AM CST, on the train 10 build) read "unavailable" in the status strip and on the home page's tape, and its receipt card still had the faint grid of that build. To take it again:

1. A local e2e build on port 3100, running as the test keeper (never the live site, never the live keeper), with the suite's burner funded by the suite's own setup project (`playwright test --project=setup`). This needs the e2e lock. The e2e server's in-process keeper never reads the liquidation tape (only the keeper worker, `keeper/index.ts`, starts that timer), so on this build the tape reads "unavailable" until the test keeper's store has one pass of the keeper's own tape job (`runTapeJob` in `keeper/tape.ts`), run with the test keeper's settings while the server is stopped. That read goes stale 30 minutes later, and a keeper that has just started reads "MEASURING" on every asset for about six minutes: take in the window between the two.
2. The take, on that build:

```powershell
node launch-assets/v2/src/product-take.mjs --state=.data/e2e/burner.json --keeper=<test keeper address> --out=<product take folder>
```

It refuses any address but `http://localhost:3100` and any keeper but the one named; with `--need-tape` added it also refuses to start while the home page's liquidation tape reads "unavailable" (the Dec 8 takes in this folder ran with it; it does not look for "MEASURING", so look at the status strip of a new take). It opens the sandbox position, taps Activate Liqback, waits for LIQBACK ARMED, sends the simulated wick, waits for the "LIQBACK TRIGGERED — PAYOUT LOCKED" banner (found by its part name, `data-part="payout-locked"`, not by its words; the words it showed go into the take's record as `shown.lockedBanner`), waits out the 5-minute window and claims: real devnet transactions with test mUSDC. It records the page as the browser drew it, in real time, and draws nothing onto it. Since the first take it leaves 60 px more of the page above the chart after the wick, so that the receipt's footer and its host stay below the screen; in the Dec 8 take that held. Look at the receipt seconds of any new take before posting it.

3. The cut, which needs no server:

```powershell
node launch-assets/v2/src/product-cut.mjs --take=<product take folder> --ffmpeg=<path to ffmpeg.exe>
```

It writes `liqback-product-1920x1080.mp4` and `liqback-product-1080x1080.mp4` (H.264, the same settings and colour handling as `mp4.mjs`): the footage inside the kit's frame with "Real product footage", "Public Beta · Devnet" and "Test money", captions, a ring on each tap and the take's clock. Every piece plays at the speed it was recorded; the wait for the window is cut, and the cut is a card that says how long was skipped. The page's own "SANDBOX", "Simulated" and "Simulated wick" labels stay in frame because the browser window is shown whole, never cropped. The only thing the cut can draw over the footage, besides the tap ring, is a plain box listed under `covers` in the edit (the take's clock from and to, a rectangle in the take's pixels, and why); a new edit has none. The edit is written to `src/data/product-edit.json` and the take's marks, figures and transaction links to `src/data/product-take.json`; after a new take, commit both with the MP4s and update their rows in the table above. An edit belongs to one take (its `take` is the take's start time). Cutting another take writes a new edit from that take's marks and says so: the earlier take's times, captions and cover boxes are never carried over (they stay in git), so look at a new take's receipt seconds again.

## Takes at twice the pixels

The product videos above are cut from the 1:58 AM take, recorded at 1280×900. The launch cut and the demo take their product shots from a later take recorded at twice the pixels, so their close-ups are drawn from real pixels: `product-take.mjs` and `demo-take.mjs` take `--scale` (2 by default). The page keeps its 1280×900 CSS layout at a device scale of 2, and frames come out 2560×1800, so every mark, tap and crop stays in CSS pixels. How the frames are made, and why:

- Each frame is a `Page.captureScreenshot` of the visible page at scale 2, one at a time (the screencast sends 1280×900 whatever the scale, and two grabs in flight return the same frame twice): 15 to 18 a second on this machine. Its time is 15 % into its grab.
- The grab's rectangle is in document coordinates, so it starts at the page's scroll offset, read before and after each grab; a grab the page scrolled under is taken again (up to four tries, then left out). The take's record counts both (`grabs`).
- Every scroll during a take is stepped between grabs: the take's own scrolls glide over about 0.7 s, and the site's smooth scrolls (`scroll-behavior: smooth`, `scrollIntoView` and `scrollTo` with `behavior: "smooth"`) are turned into the same glide by a script the take adds to the page. This changes only how the page moves between two positions, never what it shows; the record's `notes` say so.
- Stills are taken by the same grab. Playwright's `page.screenshot`, taken while the grabs run, leaves the page laid out 2560 px wide; every tap checks that the page is still 1280 px wide and stops the take if not.
- Between grabs the page reports a pixel ratio of 1 (Chrome puts back its own metrics after a clipped grab); each grab is still drawn at 2x, so text and SVG are real 2x pixels. Only a canvas sized by `devicePixelRatio` would not be.
- At scale 2 the takes run in the newest full Chromium already installed (new headless). Before any page opens, a take grabs one frame and stops unless it is 2560×1800.

Before cutting a new take, check every frame for the site's sticky top bar (its orange logo square in the top-left corner): a frame grabbed at the wrong place has none.

The 2x product take used here: Dec 8, 2026, 8:46 to 8:52 AM CST, on main `7480e11` with the take scripts of this kit, test keeper, `--need-tape`. 858 frames at 2560×1800, two grabs taken again and none left out. The card's estimate was $19.01 to pay and $500.00 if touched ("Pays if SOL touches $57.56 by 08:51"), the premium paid $19.03, the policy "Pays $500.42 if SOL touches $57.52", the payout locked and claimed $500.42 ("+$500.42 claimed to your wallet for a $19.03 premium."). The market chips on its cover card read "SOL ◆ OPEN · 24H COVER PAUSED" and the same for ETH: the keeper's own read of rising volatility a few minutes before it paused new cover; the close-ups start below them. A 2x demo take could not be made that morning: from 8:55 the keeper read SOL and ETH in CRISIS and new cover paused, so the demo take of 1:50 AM (1x) is still the one used for the home page, the real position and the three pages.

## The demo, voiced and captioned

`liqback-demo-voiced-1920x1080.mp4` is the demo video: the full cut of `docs/DEMO_VIDEO_SCRIPT.md`, row by row and in the script's order, narrated (21 computer-made lines, Kokoro voice af_heart, generated locally from the approved lines in `src/audio/demo-lines-v3.json`, read by `src/audio/say2.py` with pauses at their commas and stops and their own pace per line), with each line as a caption beside the footage. `--captions-only` makes the same cut with the captions and no sound; that file (68 MB) is not kept in the repo. Made on Dec 8, 2026: 1:37.2, all 11 rows, no row left out, no cover box. The picture is cut to the voice: each line's caption comes in with it and stays for the line plus about 0.35 s, and the footage under it is placed so that what the line names is on screen as it is said ("One tap" on the tap, "Armed" with LIQBACK ARMED, "Price hits…" on the wick at the line, "$500.42 locked" on the counter, "I claim it" on the Claim tap, "Activate" on the real position's tap, "resolved NO" on the pool's outcome). Where the footage runs out before the line does, the last frame holds while the camera closes in slowly; waits are trimmed, never sped up. While a row talks about one thing, the frame closes in on that part of the page (see "Close-ups" below). Its cut list, with every row's and every line's seconds, is `src/data/demo-cut.json` (and `demo-cut-captions.json` for the captions-only cut).

```powershell
node launch-assets/v2/src/demo-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe> --voice=<demo voice folder>
```

Add `--captions-only` for the file without sound (the voice folder still sets the timing). The captions are the voice folder's caption text; every dollar figure in one is checked against the take that shows it ("about $19" by rounding the estimate), and "resolved NO/YES" against the pool's outcome, and the cut stops on any mismatch. The track is mixed and measured as for the launch cut (−16 LUFS, AAC 192 kb/s), and the encode is H.264 High at CRF 14, 60 fps, faststart.

It is cut from two takes of the same local e2e build (test keeper, the suite's funded burner), one at a time:

- rows 3 to 5 (activate, the simulated wick, the claim) come from the 2x product take (see "Takes at twice the pixels");
- every other row comes from a second take, `demo-take.mjs`: the home page, the simulated position, "Try a real trader" with the 5-minute window and one tap of Activate Liqback (a real devnet purchase with test mUSDC on a real pool), the pool's page open and then resolved, `/proof` as far as "Real events on the explorer" (the block badged "Simulated" stays off screen, or the scene is left out), `/safety`, and `/guide#judges`. The three pages are recorded while the real pool's 5-minute window runs out.

```powershell
node launch-assets/v2/src/demo-take.mjs --state=.data/e2e/burner.json --keeper=<test keeper address> --out=<demo take folder>
```

```powershell
node launch-assets/v2/src/demo-cut.mjs --product=<product take folder> --demo=<demo take folder> --ffmpeg=<path to ffmpeg.exe>
```

The Dec 8 demo take ran from 1:50 to 1:58 AM CST, just before the product take. "Try a real trader" loaded a 24x Long BTC from the site's short list of public Phoenix accounts; with the 5-minute window the card's estimate was $5.00 to pay and $152.91 if touched, the take bought that cover for $5.00 ("Pays $152.94 if BTC touches $46,434"), and the pool resolved NO, 7 min 35 s after its open page was last on screen in this cut (the card says exactly that). `/safety` showed "FULLY BACKED". The record is `src/data/demo-take.json`.

The frame names the takes in the order the video shows them: "Take 1 · sandbox run" is the product take (rows 3 to 5), "Take 2 · pages and real pool" the demo take. In this pair take 2 was recorded first; the clock beside each name is that take's own.

Run the two takes one at a time, never together (same build, same burner); either order works, and both have been used. Cut the product video first, so that a cover added to its edit is used here too. `--plan` in place of `--ffmpeg` prints the cut list and stops; `--stills=<folder>` writes a PNG of every caption, card and cut to look at before the encode.

What the cut does and does not do:

- Every piece plays at the speed it was recorded. A wait is cut, never sped up. The two long waits (the cover window running out, rows 5 and 8) are a card that says how long was skipped, measured from the take ("5 minutes later" only if that is what it was). A wait trimmed inside a row (finding a trader, the activate stages) shows a chip beside the caption with the seconds cut. Rows 9 to 11 were recorded during row 8's wait, and a chip says so.
- The script's [PREMIUM] and [PAYOUT] are the amounts the page showed in the take. Each is named for what it is. Row 3 first gives the card's estimate, before the tap ("The card's estimate: I pay … and I get … if SOL touches my liquidation price …"), then, once the cover is armed, the premium paid and what the policy pays ("Armed. Premium paid: …, for … if touched."); row 5 ends with the premium paid. The pool's own price can differ from the estimate by cents: in the Dec 8 take the estimate was $19.01 and $500.00, the premium paid $19.03 and the payout $500.42, and the video says both ("Two numbers. The card's estimate: I pay $19.01, and I get $500.00 if SOL touches my liquidation price in the next five minutes. One tap.", then "Armed. Premium paid: $19.03, for $500.42 if touched."; row 5 ends "Claimed: $500.42 in test mUSDC, for a $19.03 premium."). Row 8's caption follows what the pool did (resolved NO, or YES), and row 10's follows the badge `/safety` showed.
- A row whose scene could not be recorded is left out and the cut prints why: no public Phoenix trader held a position, cover was not on sale for it, its premium was more than the take may spend (150 test mUSDC, then half the cover is tried), or the pool had not resolved 14 minutes later. Nothing stands in for a missing row.
- **Close-ups.** The footage stands in the frame at the size the browser drew it (1280×900). While a row talks about one thing, the frame shows only that part of the same footage, enlarged: the position card (rows 2 and 6), the cover card with its two numbers and then the armed policy (row 3), the policy with the wick key, then the whole position card as the wick falls (the page's own SIMULATED WICK and POSITION LIQUIDATED labels on it), then the "LIQBACK TRIGGERED — PAYOUT LOCKED" banner with its counter (row 4), the claim (row 5), the real position's cover card with 5m Fast, then the same card with Activate Liqback once the page scrolls to it (row 6), the pool's resolution proof (row 7) and its outcome (row 8), the counts and the explorer links on `/proof` (row 9), the ledger on `/safety` (row 10) and the judges' tour on `/guide` (row 11). A close-up is a crop: nothing is drawn or added, a "Close-up" chip stands beside the caption while one is on, and each row still opens on the whole page. The parts are named in `demo-plan.mjs` (`LOOK`, in the take's pixels) with the seconds of the take each stands for; `--plan` lists them on the video's clock, and `--stills` writes a PNG at the start and the end of each. Every close-up is framed so that no line of text is sliced at an edge and no column shows in part, the camera's slow close-in included: an edge falls between two lines or two columns, never through one. A column that does not fit is left out whole: on `/safety` the last two columns of the pool table are outside the close-up and in the wide shot before it, and the explorer links on `/proof` are shown at the page's full width because their notes run across it. Footage from a take recorded at 1x is never enlarged more than 1.6 times its own pixels, with two exceptions marked `exact` in `LOOK`: the real position's cover card (before and after the page scrolls to Activate Liqback) and the pool's resolution proof each stand beside another column, and widened to 1.6x they would show part of it, so each is framed on its card alone at about 2.2x. `--plan` and `capped` in `demo-cut.json` list both, with the reason. The 2x product take's close-ups are drawn as named.
- The frame carries "Public Beta · Devnet" and "Test money" throughout, the script row, the take and its clock, one line of provenance beside the footage ("Recorded Dec 8, 2026 · local test build"), and the labels the script asks to burn in ("Devnet · test money", "Simulated wick", the time skipped). The full provenance (the two takes and the test wallet, devnet and test mUSDC, the simulated wick, the mainnet position with its devnet pool, whose keeper `/proof` and `/safety` show) stands on the title card and again on the end card. The end card is the site's headline, the site's Vercel address (rendered before the move to liqback.fun; that address still serves the site) and "Public Beta · Devnet"; no X handle appears anywhere in this video, as the script asks.
- Nothing is drawn on the footage but the tap ring and the plain boxes listed as covers (the product take's from `src/data/product-edit.json`, the demo take's from an optional `src/data/demo-covers.json`).
- It stops rather than write a video longer than the script's 2:00 cap, one that prints the earlier name or a local address in the frame, or a caption with a word the kit never uses.

What a viewer should know, and the frame says: this is a local build with its own test keeper, so `/proof` and `/safety` show that keeper's pools, not the live site's. The real position is read from mainnet; its cover pool is on devnet. The liquidation figures in the status strip and the chips on the home page are the test keeper's read of Phoenix mainnet (116 fills · $156.6K in 24 h, as of 1:43 AM CST), not the live site's count on card 05; see "Real product footage" above for how that read is made on a local build. In the first pair of Dec 8 takes that line read "unavailable", because nothing on the e2e build reads the tape by itself. Both take scripts accept `--need-tape`: with it a take does not start, and buys nothing, while that line reads "unavailable"; both takes of this pair ran with it.

## Music

Music: original, generated for this video (src/audio/music_bed.py); no samples.

Only the narrated files carry it (`liqback-launch-voiced-*.mp4` and `liqback-demo-voiced-1920x1080.mp4`); the silent launch cuts stay silent. It is added last, to the sound only: the picture is copied as it was encoded (`-c:v copy`, the same frames to the bit). The music is `src/audio/music_bed.py`, made at each cut's exact length, synthesised in code. The mix: voice lightly compressed, music ducked under the voice. The voice track is compressed gently (threshold −24 dB, ratio 2.5) and set to −22 LUFS. The music is set 20 dB down and ducked by the voice through a sidechain compressor (threshold 0.02, ratio 4, attack 30 ms, release 600 ms). The two are mixed, raised to −16 LUFS by one gain, and held under −3 dBFS by a limiter.

Measured on the final files. The launch cut (both sizes): −16.1 LUFS, true peak −2.9 dBFS, the music alone −33.1 LUFS in the mix. The demo: −16.0 LUFS, true peak −2.6 dBFS, the music alone −34.0 LUFS. These are the files submitted.

## What the kit does not claim

- No users, volume or traction: the live site counts 0 outside wallets and 0 policies, and card 05 prints both zeros. The 382 markets are the system's own activity (sandbox pools and our tests), and the card says so.
- The simulated result is not presented as a test of today's rules; the card says it is not.
- The example price is not a quote and is not the price a trader will see: a live quote reads the live price, today's volatility and the real pool.
- "Liqback pays you" means the payout locks when price touches your line and is claimable when the window ends. The cards say "locks" and "claim when the window ends", and card 03's footer says Liqback pays on a price touch.
- "Try it in a minute" covers arming cover and seeing the payout lock in the sandbox; the claim opens when the 5-minute window ends, and card 04's step 4 says so.
- Words not used anywhere: token, airdrop, reward, "money is safe", instant, guaranteed, risk-free, insurance. No personal names.
- The product footage is not the live site and not real money: one take on a local build with the test keeper, on a sandbox pool, so the wick is simulated and the payout is test mUSDC. Every frame carries "Public Beta · Devnet" and "Test money", the page's own "Sandbox" and "Simulated" labels stay in frame, and the share receipt's footer, which prints the local build's address, stays below the screen (see "Real product footage" above).
- The demo is the same build and the same test wallet in two takes, not the live site, and its voice is computer-made: its `/proof` and `/safety` rows show the test keeper's pools, and the frame says so; the liquidation figures in its status strip are the test keeper's read of Phoenix mainnet (116 fills in 24 h), not the live site's. The real Phoenix position in it is read from mainnet; the cover bought on it is a devnet pool paid in test mUSDC, and it resolved NO.

## Files

```
launch-assets/v2/
  01..06 *.png, *@2x.png        the dark set (post these)
  light/                         the same six on the light theme
  liqback-launch-1920x1080.mp4, liqback-launch-1080x1080.mp4   the launch cut: real footage, 37 s, no sound (H.264)
  liqback-launch-voiced-1920x1080.mp4, liqback-launch-voiced-1080x1080.mp4   the same with the narration
  liqback-launch-poster-1920x1080.png, liqback-launch-poster-1080x1080.png   a cover image per size
  liqback-clip-1920x1080.mp4, liqback-clip-1080x1080.mp4     the clip for X (H.264)
  liqback-clip-1920x1080.webm, liqback-clip-1080x1080.webm   the recordings (VP9)
  liqback-product-1920x1080.mp4, liqback-product-1080x1080.mp4   real product footage (H.264)
  liqback-demo-voiced-1920x1080.mp4                              the demo, narrated and captioned (H.264, AAC)
  src/
    config.json                  the name, wordmark, tagline, X handle, site address
    brand/mark.svg               the mark: logo C, "Return" (a lockup.svg here would replace mark and wordmark)
    render.mjs                   the one render command (cards)
    record.mjs                   the clip recorder (WebM)
    mp4.mjs                      WebM to H.264 MP4, with a full ffmpeg
    product-take.mjs             one take of the real product on the local e2e build (first run Dec 7, 2026; this take Dec 8)
    product-cut.mjs, product.html  the take framed, captioned and encoded as H.264 MP4
    demo-take.mjs                a second take for the demo: home, a real trader and its pool, the three pages (first run Dec 8, 2026)
    demo-plan.mjs                the demo's cut list, caption track and close-ups, from the two takes' marks
    demo-cut.mjs, demo.html      the two takes as the script's full cut, captioned, H.264 MP4
    launch-cut.mjs, launch.html  the launch cut: the same two takes, punched in, H.264 MP4
    lib.mjs                      builds data/data.js: config + site colours + repo data + live read
    repo-data.ts                 words, logo, candles, simulated result and the worked example, from the repo's code
    base.css, common.js          the shared look and the chart
    01..06 *.html, clip.html     the sources
    data/live.json               the last live read (what card 05 shows)
    data/data.js                 everything the pages read; written by lib.mjs
    data/product-take.json       the take's marks, the figures the page showed and its Solscan links
    data/product-edit.json       the cut of that take: pieces, captions and the card for the wait (no cover in the Dec 8 edit)
    data/demo-take.json, data/demo-cut.json, data/demo-cut-captions.json   written by demo-cut.mjs: the demo take's record and the cut lists of the two files it made
    data/launch-cut.json         written by launch-cut.mjs: the beats, pieces and lines of the launch cut it made
    audio/                       the narration scripts (launch-lines-v4.json, demo-lines-v3.json), say2.py that voiced them, music_bed.py that made the music
```
