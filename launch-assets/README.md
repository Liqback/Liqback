# Liqback launch assets (Public Beta · Devnet)

Liqback was called Airbag until Dec 7, 2026.

- **The current kit is in [`v2/`](v2/README.md).** It holds the 37-second launch cut (`v2/liqback-launch-1920x1080.mp4`, and `v2/liqback-launch-1080x1080.mp4` for square placements, both silent; `v2/liqback-launch-voiced-1920x1080.mp4` and `v2/liqback-launch-voiced-1080x1080.mp4` are the same cuts with a computer-made voice and quiet music) and the judge demo, 1:37, voiced (`v2/liqback-demo-voiced-1920x1080.mp4`, a computer-made voice and quiet music, each line also shown as a caption), with the cards, the clip and the real product footage. [`v2/README.md`](v2/README.md) says what each file is and where every number comes from.
- **The files at this level are the earlier kit,** made Dec 6, 2026, before the Dec 7 rename. They still show the old name, the old site address and the old X handle, and their figures were read on Dec 6. They are kept as history, unchanged. Use the `v2/` kit instead.

## Earlier kit (pre-rename)

The notes below are as they were written on Dec 6, before the rename.

Built Sun Dec 6, 2026 (box time, CST). Nothing has been posted. Source = HTML in `src/`, rendered with headless Chromium (`python3 src/render.py`). Every PNG also exists at `@2x`.
Live site read: https://airbag-seven.vercel.app (palette/fonts/logo copied from the site's own CSS: bone #F4F1EA / orange #FF4D00 / Space Grotesk + Inter + JetBrains Mono).

**X handle = one variable:** `src/config.json` → `"handle": "@AirBagTrade"` (display name `Airbag for Phoenix` is stored there too). Change it, re-run `python3 src/render.py`, every card updates (cards show it via `data-handle`).

### PRIORITY 1: before the Tue Dec 8 ~1:45 PM CST thread
| File | Size | Use | Alt text | Pair with |
|---|---|---|---|---|
| `09-avatar-400x400.png` (+`09-avatar-48px-circle-preview.png`) | 400×400 | X profile image. #FF4D00 (site accent) airbag mark on obsidian #0B0E14, no text/symbols, mark is 240px so it sits well inside the circle crop; checked at 400/96/48px circle. Older amber versions archived as `*-ff7a00.png` | Airbag logo: an orange rounded square with a dark inflated dome and bar | Profile |
| `02-x-header-1500x500.png` | 1500×500 | X header. Obsidian + #FF4D00 to match the avatar, same mark. Bottom-left (under the avatar) and top/bottom 60px are kept clear. Older amber version archived as `*-ff7a00.png` | "One tap and your liquidation pays you." Airbag logo mark, Public Beta Devnet pill | Profile |
| `10-launch-card-1200x675.png` | 1200×675 | Launch card for post 1 (also `01-launch-card-1600x900.png` as a 16:9 hi-res alt) | Headline "One tap and your liquidation pays you" over an illustrated price wick crossing a liquidation line, labelled "Illustration · not live data" | Thread post 1 |
| `11-tester-cta-5-steps-1200x675.png` | 1200×675 | Tester CTA: 1 Open the site · 2 Try a real trader · 3 Pick 5m Fast · 4 Activate Airbag · 5 Claim | Five numbered steps to try Airbag on devnet with free test money | Tester-CTA post |
| `airbag-launch-clip-1920x1080.mp4` / `airbag-launch-clip-1080x1080.mp4` | 1920×1080 / 1080×1080, 28.8s / 29.0s, H.264, no audio | Launch clip, captions burned in, "PUBLIC BETA · DEVNET" pill throughout | Screen recording of trying Airbag on devnet: open the site, load a real Phoenix trader, pick a 5m cover window, activate, claim | Thread post 2 |
| `03-og-link-preview-1200x630.png` | 1200×630 | OG / link preview (meta snippet below) | Airbag for Phoenix, liquidation cover priced by Predict's pm-AMM | Site `<head>` |

Clip: steps 1-3 are a **real Playwright recording of the live site** (a 1080×1080 viewport recording for the square, not a crop). Steps 4 and 5 are **captioned stills** because the live "Activate Airbag" button was disabled at record time (see "Findings"): step 4 is a real crop of the live Activate card (labelled "UI still"), step 5 is the "payout locks at the touch" explainer (labelled "illustration"). Re-record on launch day once cover is live: `python3 src/video_record.py 1920 1080 vid169` (and `1080 1080 vid11`) from `_work/`, then `src/vid_cards.py`, `src/build_video.sh 169|11`.

### X post images (1200×675 unless noted)
| File | Use | Stats | Alt text |
|---|---|---|---|
| `04-wick-tape-1200x675.png` | Wick Tape stat card | **LIVE**, read 7:33 AM CST Dec 6 (223 fills, $308.8K, SOL 67 / BTC 153 / ETH 3). Stale by launch: run `python3 src/refresh.py` morning-of | Wick Tape: 223 Phoenix liquidation fills in 24 hours, split SOL 67, BTC 153, ETH 3 |
| `05-locked-at-the-touch-1200x675.png` | "Payout locks at the touch" explainer | none | Three steps: arm cover, wick touches your line and the payout locks, claim at window end |
| `06-safe-boost-yield-and-max-loss-1200x675.png` | Safe/Boost, max loss as big as yield | Backtest estimates copied from /earn, labelled estimates | Safe and Boost tranches with estimated yield and max loss shown side by side |
| `07-crash-test-safety-1200x675.png` | /safety Crash Test | 42,048 simulated runs / -6.3% worst case copied from /safety; devnet proof strip **LIVE** 7:36 AM CST Dec 6 (327 of 339 pools settled) | Crash Test card: 42,048 simulated runs, every cover is its own funded pool |
| `08-how-it-works-1200x675.png` | How it works | none | Two sides of one market: get covered, priced by pm-AMM, earn the premiums |

### PRIORITY 2: editable templates + sample PNG (render with `src/render_template.py <tpl.html> <data.json> <out>`)
| Template (src/) | Sample PNG | Data | Notes |
|---|---|---|---|
| `04-wick-tape.html` (recurring; also the optional Sun Dec 13 recap) | `P2-wick-tape-TEMPLATE-sample-placeholders-1200x675.png` | `data/wick-tape.placeholder.json` = [N] / [$X] placeholders. Live fill: `src/refresh.py` | Footer "Source: Phoenix fills API, mainnet." |
| `12-traction.html` | `P2-live-traction-TEMPLATE-sample-placeholders-1200x675.png` | all `[N]`. Keys: wallets, covers, volume, fees, asOf | Fill only from /stats or /api/health that morning |
| `13-payout-card.html` | `P2-payout-card-TEMPLATE-sample-placeholders-1200x675.png` | all placeholders. `mode:"DEVNET"` big badge, or `"SIMULATED"` for the demo wick (no tx shown) | Add the policy tx signature |
| `14-replay.html` | `P2-replay-result-HUBy-T1WU-1200x675.png` | `data/replay.json`: REAL /replay read, 7:31 AM CST Dec 6 (6 liquidations, -$125.73 lost, pays up to $125.73, modelled 1h cost $38.84, 24h $113.39) | "Modelled, not a quote" |
| `15-quote-card.html` | `P2-quote-card-sample-1200x675.png` | `data/quote-ui.png` = real crop of the cover card. Re-capture with `src/capture_quote.py` when cover is live | Sample was captured while cover was paused |
| Sun Dec 13 | none (reciprocal-testing cut) | | Reuse `04-wick-tape.html` if a recap is wanted |

### Meta tags for the dev
The live site **already ships** og:title/description/site_name/image (1200×630, via a generated `/opengraph-image` route), `twitter:card=summary_large_image` and `noindex, nofollow` (correct until submission; remove at launch). To use our image: drop `03-og-link-preview-1200x630.png` in as `app/opengraph-image.png` (Next.js file convention, replaces the generated route) and add the one tag it lacks:
```html
<meta name="twitter:site" content="@AirBagTrade">
```
Current live values (fine to keep): og:title "Airbag for Phoenix (Public Beta · Devnet) — liquidation cover priced by pm-AMM", twitter:card summary_large_image, og:image:alt same as title. Full snippet if starting fresh:
```html
<meta property="og:title" content="Airbag for Phoenix (Public Beta · Devnet) — liquidation cover priced by pm-AMM">
<meta property="og:description" content="Liquidation cover for Phoenix perp traders, priced by Predict's pm-AMM. Devnet test funds only.">
<meta property="og:image" content="https://airbag-seven.vercel.app/opengraph-image.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:site" content="@AirBagTrade">
<meta name="twitter:image" content="https://airbag-seven.vercel.app/opengraph-image.png">
```

### Findings on the live site (for the dev, before launch)
- `/api/health` returns **HTTP 503, status "red"** (Dec 6 7:35 AM CST: `standingPoolsOk:false`, standing 0 of 6 filled). The cover card shows **"New SOL cover is paused (market volatility)"** and **Activate Airbag is disabled** with a Predict devnet faucet rate-limit error for the burner wallet. A tester following the 5-step card would hit this today. Re-record the clip and re-check the CTA once cover is live.
- Header copy says "Mainnet coming soon": fine, but keep "Public Beta · Devnet" next to it.
- Hero: "Pays minutes after the wick, not tomorrow" next to "Cash is claimable at expiry, from 5 minutes": consistent with our cards, never say "instant".
- Sponsor line on the site credits Helius as "keeper RPC · live" (the keeper reads through Helius's devnet RPC; the site and visitors' browsers use the public devnet RPC), OrbitFlare as "RPC sponsor, not used on this beta" and Pyth as "supported, off on this beta". Our cards only name Phoenix and Predict.
- Accent locked Dec 6: the owner kept the site's `#FF4D00` as the one accent. The avatar and X header use that orange on obsidian `#0B0E14` (picked so the mark stays bold at 48px). All other cards already used `#FF4D00` on the site's bone `#F4F1EA`. Earlier `#FF7A00` avatar/header exports are archived as `*-ff7a00.png`.
- Never used: token mentions, "instant payout", "guaranteed", "risk-free", "insurance".
