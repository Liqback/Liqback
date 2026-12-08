> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag competitor scan — Solana Perps & Prediction Markets hackathon
Scanned Sat Dec 5, 2026 (~10:45–11:30 AM CST). Files/evidence in `/workspace/hackathon-scout/scan/`.

## 1. Coverage / what could NOT be retrieved
- **Official submission list: 0 of 210 retrieved.** The hackathon page shows "Submissions 210" (up from 209), but `/hackathons/perps-and-prediction-markets/projects` says *"No public projects yet. Projects become visible after the submission period ends."* The guessed API routes (`/api/hackathons/.../submissions`, `/api/submissions/hackathon/...`) return 404. No sitemap. Showcase/leaderboard only list past hackathons. **The list cannot be fetched until Dec 8 3 PM CST.**
- **Workaround used:** (a) GitHub repo search (created after Nov 27 with pm-AMM / Phoenix / perps / liquidation / insurance / hackathon keywords) → **205 repos surfaced, ~174 look like hackathon entries** (list in `scan/gh_repos.json`); keyword-screened descriptions, read READMEs of every candidate. (b) X full-archive search (x namespace) Nov 25–Dec 5. This catches only teams that pushed public repos / posted — likely well over half of the 210, but NOT all. Treat "no one else" as unproven.

## 2. Verdict
**Nobody has shipped an identical product, but there are two HIGH-overlap projects and about six MEDIUM ones. The concept is crowded.** "Liquidation cover as a barrier-touch / binary market on pm-AMM" has been independently built at least 3–4 times.

## 3. Closest competitors (ranked)

### HIGH
**1. Tripwire — "Liquidation cover for Solana perps"** — @0xBaqi (Baronal Labs) · app https://tripwire.baronal.xyz · repo https://github.com/0xBaqi/tripwire · X post https://x.com/0xBaqi/status/2128805293756657908
- Near-identical core: trader enters/imports a Phoenix position → liquidation price → buys YES on a pm-AMM "will SOL touch barrier" market → payout if touched; long + short; keeper resolves; "Import my position from Phoenix" (Phoenix's own liq price); 2:16 demo video; /stats traction page; /evidence page of every resolution; share card; shipped on devnet since Dec 2; 3 outside wallets, a real $286.99 payout. Built explicitly for the main track **and the pm-AMM bounty** (so it competes directly with us for the $1,000 and the traction criterion). MIT, 55 core tests, Supabase + Cloudflare sampler + GitHub Actions keeper.
- Differences vs Airbag: **shared daily ladder** (6 fixed barriers ±5/10/15%, one daily expiry 16:00 UTC, SOL only) — payout only at expiry, not at touch; **no Underwrite/LP product** (keeper is the sole LP; "underwriting side not built yet" in their own README); no per-position custom barrier; no instant demo ("Simulate wick"); own admission "closer to buying a put than an airbag". Their keeper ran out of budget Dec 3 and pools drifted (overpriced cover).
- Also: pre-hackathon code committed 1 Dec (disclosed on a `pre-hackathon` branch).

**2. "Airbag" — "Wick insurance for Solana perp traders"** — GitHub user `oxelmour` · repo https://github.com/oxelmour/airbag (created Dec 2, active daily through Dec 5) · decisions doc `docs/airbag-decisions.md` (Indonesian)
- **Same name and same pitch.** Custom Pinocchio program (not pm-AMM — doc says "main track only, no pm-AMM or PREDICT"), own aUSDC, **LP vault (underwrite side)**, 5–15m to 7d durations, long/short covers, import positions from Jupiter/Pacifica/Phoenix, "Simulate wick" demo button, keeper health indicator, cover ≤100% margin, 25% per-asset exposure cap, Pyth + Chainlink oracles. Pitch line: "One Airbag for every perp on Solana." SvelteKit mobile-first app. Devnet deploy was "reserved for the owner" — as of Dec 5 07:00 UTC no public URL found (homepage empty), but it is clearly racing to ship.
- Differences: no pm-AMM (can't win the pm-AMM bounty, and can't claim "priced by Predict's pm-AMM"); no Phoenix-first focus; vault/shared-liquidity model with formula-priced premiums (barrier-touch Φ formula ×1.25), not market-priced. **Brand/name collision is the real risk** — judges will see two "Airbag" entries; Airbag needs a visible differentiator, and consider whether to rename or at least lead with a sub-brand (e.g., "Airbag for Phoenix").

### MEDIUM
**3. Halley — "insure the liquidation in one tap"** — https://halley.live · https://github.com/grov442-cyber/halley. Risk layer (liq-touch probability 4h/1d/7d, safe-leverage, Telegram alerts, Pacifica/Hyperliquid trading, funding carry). Insurance = pm-AMM policy market seeded at their engine price; users buy cover on liquidation price, **underwriters sell cover (buy NO)**; Halley resolves from CoinGecko highs/lows. Reads Jupiter/Pacifica/Hyperliquid (no Phoenix). Much broader product; closed pre-hackathon risk engine. Overlaps on both Protect and Underwrite and on the pm-AMM bounty.

**4. ShieldPerp — "One-click crash insurance for Solana perp traders"** — https://shield-perp.onrender.com · https://github.com/amazing200guy1-a11y/shield-perp. Phoenix + Solflare + pm-AMM bounty; custom devnet program; "flight-delay insurance for leverage"; flash-crash $1,000 10x long story (same narrative as Airbag). Sold as "hedge" with before/after liq price. Looks thinner (Render hosting, generic copy) but same pitch + same sponsors.

**5. STRIKE (Solana) — "Perp-implied binary barrier markets & liquidation shield"** — https://strike-solana.vercel.app · https://github.com/xharshvardhan/strike-solana. 115 Phoenix markets → oracle-resolved binary barrier markets on pm-AMM, "one-tap wick-liquidation hedging". Math-heavy; liquidation shield is one feature of a bigger market engine.

**6. Liqline — "Crash cover for SOL perp traders"** — https://liqline-rose.vercel.app · https://github.com/Diam0naz/liiqline. Own on-chain perp DEX + 1-day "SOL touches −5%" YES shares, Pyth-settled by program, Jupiter Perps import, AI assistant, analytics, proof pages. Heavy build; overlaps on "crash cover" but is a full exchange.

**7. Abhaya — "Perps with protection in the same margin account"** — https://abhayafi.vercel.app · https://github.com/tamaa13/abhaya. Own perp venue where "protect" binary contracts lower margin/move liq price; auto-renew. Medium.

### LOW (adjacent; same judges' shelf)
- **GaussPerp** (ngominhtam1998) – pm-AMM liquidation-free event perps + risk hedge engine; **DeltaShield/PerpShield/SolPulse/GaussHedge/Aegis** cluster – pm-AMM × perp delta-hedging dashboards, no liquidation payout.
- **hedgehog / @hogmarkets** (augustesirois) – 2× on pm-AMM outcomes with SOL delta hedged on Phoenix; liquidated test position, real mainnet hedge.
- **Ballastline**, **Oddsay** (15-min price protection), **Spagero763/brake** (loss-limited account), **Lossle** (Phoenix reduce-only trim, "not insurance"), **Tilt** & **reins** & **Mandate/gatekeeper** (risk guardrails/mandates for Phoenix accounts/agents), **Covered** (Phoenix native stop-loss helper, mainnet), **GapGuard**, **Lifeline/liq-autopsy/liqwatch/liquidation-wall/perp-guard** family (liquidation radars, no payout).
- **Outside the hackathon but same concept:** **Phoenix Cover** (@phoenixcover_, launched today: "Liquidation cover for every Hyperliquid position… up to 75% of margin back", settled on Elysium, **$PHNX token coming**) and `usevelque/novard`. Not Solana/Phoenix-Trade, but (a) validates the idea, (b) the name "Phoenix" risks confusion with Phoenix perps — worth saying "for Phoenix Trade (Solana)" clearly.

## 4. How to sharpen Airbag's pitch
1. **Own "Phoenix + pm-AMM + per-position custom cover + both sides of the market."** Tripwire = one daily SOL ladder with expiry-only payout; Halley = giant risk suite; oxelmour = custom vault, no pm-AMM. Airbag's unique stack: cover struck at *your* liq price (±1.5%), 5m–24h expiries, Phoenix keyless import, and an Underwrite page for LPs *shipped today* (Tripwire says theirs is "not built yet").
2. **Lead with speed + the payout moment.** Tripwire pays at 16:00 UTC next day; Airbag's short windows + "AIRBAG DEPLOYED — PAYOUT LOCKED" is the demo hero. State it as "pays minutes after the wick, not tomorrow".
3. **Beat them on proof and traction (pm-AMM bounty weights traction first).** Tripwire already has a /stats page, evidence page, demo video, and outside users. Airbag needs: a Devnet proof strip on the home screen, a public `/stats` with real (non-demo) wallets/trades/volume/fees, a `/proof` page with first-touch receipts and the independent verify script, and a 2-minute video. Get 10–20 real wallets trading before Dec 8 3 PM CST (launch posts are in the plan).
4. **Fix the solvency story out loud.** Tripwire's own README admits its keeper ran dry and mispriced. Airbag's isolated per-cover vaults, bounded seed, global caps and "pauses on vol/stale data" (SOLVENCY_ANTIGAMING_SPEC) are a differentiator — ship them and show the crash simulation (−30%/1h).
5. **Name collision with oxelmour/airbag.** Decide now: keep "Airbag" but always add "for Phoenix" in titles/video/X handle bio, put the A-logo + Swiss Safety Manual brand front and centre, and make sure the submission title is distinctive (e.g., "Airbag — liquidation cover for Phoenix perps, priced by pm-AMM"). If oxelmour deploys first, judges may assume ours is the copy; ship a public live URL + commit history early. Also keep our repo history clean (commits dated Dec 1+).
6. **Be honest about parametric payout** (pays on price touch, not account liquidation) — Tripwire does the same and says it plainly; judges like that candor, and it's already in our spec.
7. **Don't claim "first" or "only".** Say "the one-tap liquidation cover for Phoenix traders, with a market on both sides."

## 5. Scan caveats
- Submission status unverified for every project above (some repos may not have been submitted; hackathon says 210 submissions exist).
- Tripwire's pre-hackathon code (commit 00121b3) may count against it with judges; Halley's risk engine is closed and pre-existing — both disclose this.
- I did not test any app UIs (no browser); judgments are from READMEs, X posts, one fetched landing page and screenshots.
