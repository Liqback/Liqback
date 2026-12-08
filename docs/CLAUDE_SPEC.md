> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# AIRBAG — Master Build Spec for Claude

**Brand (LOCKED):** `Airbag` · wordmark `AIRBAG` · Logo concept #4 (rescue-orange app icon, white geometric **A** cradling a circular cushion core).
**Headline / tagline (LOCKED):** `One tap and your liquidation pays you.`
**Visual theme (LOCKED):** Option D — **Swiss Safety Manual** (Braun / Teenage Engineering safety instrument). Bone paper `#F4F1EA`, jet-black ink `#111111`, international rescue orange `#FF4D00`. **Do not invent a dark "obsidian DeFi" theme.** There is no `#0B0E14`, `#131823`, or `#FF7A00` anywhere in this product.

**Product 1-liner:** One-click liquidation insurance for Phoenix perps, priced by Predict's pm-AMM and automatically settled by a keeper watching Phoenix oracle/mark (and Pyth when a key is set).

Hand this file to Claude as the single source of truth. It merges live SDK verification (`/workspace/airbag/sdk-reference.md`), Soren's architecture (`/workspace/airbag-tech-spec.md`), locked designs from Vex (mechanism), Nova (UX), Cole (judge/pitch), and Milo/Roxy (brand). If anything elsewhere disagrees with this file — including `/workspace/airbag/brand-and-web-spec.md` if it still shows the older amber/obsidian tokens — **this file wins**.

| | |
|---|---|
| Deadline | **Tuesday, Dec 8, 2026, 3:00 PM CST** (UTC−6). Submit by **1:30 PM CST**. |
| Calendar | Today is Wed Dec 2 evening. Days: Thu 3, Fri 4, Sat 5, Sun 6, Mon 7, Tue 8 buffer. Dec 8 is a **Tuesday**, not Monday. |
| Build rules | 100% TypeScript. **Zero custom Rust.** No new on-chain programs. **v1 is 100% token-free** (no Souvenir / companion coin in the Dec 8 submission). |
| Cluster | **Devnet cover only** for v1. Phoenix positions are **read-only from mainnet**. Label this in the UI at all times. |
| Kit copies already on disk | `/workspace/airbag/burner.ts`, `useBurnerWallet.ts`, `pm-amm-helpers.ts`, `hackathon.md`, `sdk-reference.md` |

---

## 0. Non-negotiable constraints (read first — zero contradictions)

1. **Price feed (zero keys required).** Primary stream is Phoenix's public, keyless REST:
   `GET https://perp-api.phoenix.trade/v1/market/{SOL|BTC|ETH}/stats/latest` → `oracle_price`, `mark_price`.
   Optional: if `PYTH_HERMES_API_KEY` is set, also subscribe to Hermes for SOL/BTC/ETH (IDs in §4). The app and keeper must work **100% out of the box with no API keys**. Pyth is an enhancement, not a Day-0 blocker.
2. **Phoenix position reads are public.** `GET https://perp-api.phoenix.trade/v1/trader/state/{authority}?traderPdaIndex=0` works from US IPs with **no auth**. Do **not** ship `@ellipsis-labs/rise` (it declares `engines: bun>=1.4.4`). Use a thin `fetch` adapter.
3. **Margin / price fields are objects, not strings.** Live responses use `{ value, decimals, ui }`. Parse with `Number(x.ui)` (or `value / 10^decimals`). `liquidationPrice.ui === "-1"` (or `value === -1`) means **no boundary** — do not quote cover. Leverage is **not a field**: `leverage = notional / collateral`.
4. **pm-AMM has no oracle and no barrier-touch market type.** `send.resolveMarket(market, "yes" | "no")` can be called **only by `market.authority` and only after `endTs`** (min `durationSecs = 300`). The keeper wallet **creates** every cover pool so it is the authority. It tracks running min/max of mark + oracle (and Pyth if keyed) in memory + JSON/SQLite, stamps a proof receipt on first touch, and resolves at `endTs`.
5. **Payout locks on touch, cash is claimable at expiry.** On touch, UI immediately shows **`AIRBAG DEPLOYED — PAYOUT LOCKED`**. Holders may **early-exit** by selling YES via `send.swap(..., "yesToUsdc", ...)` or wait and `send.claimWinnings` after resolution for **$1.00 per YES**. Never imply that `claimWinnings` works before `endTs`.
6. **Quote only with `pm-amm-helpers.ts`.** Use `quoteSwap` + `minOutput` and a 15-step binary search for target YES shares `Y* = α · M`. Never size with raw `estimateSwapOutput` (fee-unaware) — that causes `SlippageExceeded (6007)`.
7. **Units.** `send.swap` and `send.redeemPair` take **raw 6-dp micro-units** (`5_000_000` = 5). `createMarket.depositUsdc` and `depositLiquidity` take **human USDC** (`50` = 50).
8. **Pin `@solana/web3.js@^1.98.4` (v1).** npm latest 3.x breaks `@pm-amm/sdk`. One copy only. Add an npm/pnpm override if needed.
9. **No custom `/api/faucet`.** Predict already hosts a CORS-enabled faucet: `POST https://pm-amm-devnet.vercel.app/api/faucet`. Burner kit uses `{"wallet","role":"player"}` → 1,000 mUSDC + 0.02 SOL, 1 claim/wallet/hour.
10. **LP yield is not swap-fee APR.** The 2% fee (`SWAP_FEE_BPS = 200`) is split **50% protocol DAO / 50% market creator** (the keeper), not LPs. Underwrite UI shows `simulateLpDeposit().estDailyYield` and `expectedDailyLvr` clearly labeled **"estimate"** — never "fee APR" or "you keep the premiums."
11. **Sponsors & credits** in footer + README: **Helius**, **OrbitFlare**, **Predict Spark (pm-AMM)**, **Phoenix**, **Pyth**. Configurable `SOLANA_RPC_URL` (Helius Developer or OrbitFlare 7-day Dev RPC). Nathan has Fable 5.2 access to these sponsorships.
12. **Do not fake traction.** Live counts come from on-chain Airbag markets only. CoinGecko Long Tail is a **Dec 9–15 v2** follow-on — do not bolt it onto the Dec 8 build.

---

# 1. Project Overview & Judge Positioning

**1-liner (marketing headline — use this everywhere):** `One tap and your liquidation pays you.`
**Product subtitle:** One-click liquidation insurance for Phoenix perp traders — priced by Predict's pm-AMM and automatically settled by a keeper watching Phoenix oracle/mark (and Pyth when a key is set).

**Elevator:** A trader opens (or pastes) a Phoenix perp. Airbag reads entry, leverage, margin, and liquidation price, maps it onto a shared short-dated YES/NO cover pool ("Will SOL touch $K before T?"), and quotes a fixed premium for a fixed payout. If the wick hits, the policy pays. If it doesn't, underwriters keep the residual. Judges can complete the full buy → wick → lock → claim flow in under 60 seconds with a 1-tap burner wallet and a clearly badged demo wick.

### Why Solana
Liquidation insurance only works if a trader can buy coverage the second they open a leveraged position and have it settle when a wick hits their liquidation price. Solana's sub-second finality and sub-cent fees make micro-sized, short-dated binary policies economically viable — something high-fee chains kill immediately. Airbag composes three native Solana primitives in one flow: live perp state from Phoenix, expiry-aware binary liquidity on Predict's pm-AMM, and an automated high-frequency breach resolver.

### Why pm-AMM over stop-losses, options, or CPMMs
Show this in the UI (one short comparison), not only in the README:

| Alternative | Why it fails for short-dated liq cover |
|---|---|
| Stop-loss | Closes the perp on a wick and **kills rebound upside**. Airbag pays the lost margin and the position can still exist / be re-entered. |
| Options / order book | Short-dated, exact-strike insurance is illiquid; spreads eat the hedge. |
| CPMM (Uniswap-style) | LPs bleed to LVR as expiry nears and volatility explodes. |
| **pm-AMM** | Time-decaying invariant `L_eff = L0 · √(T − t)` withdraws liquidity uniformly (uniform LVR), so underwriters aren't wiped at expiry and traders get instant, fixed-cost cover with no book. |

This is also PREDICT Spark's "#2" criterion (interesting use of the curve). Shipping the **automated resolver** closes the gap Predict itself flags: "resolution is manual — building an oracle is a great hackathon project."

### Dual-prize targets
- **Solana Foundation Perps & Prediction Markets — Main Track Top 6** ($9,900 … $7,100). Deadline **Tue Dec 8, 3:00 PM CST**. Judges include **Phoenix, World, and Solflare**. Core question: *"Could this be a real product that people will actually use?"*
- **PREDICT Spark pm-AMM bounty** ($1,000 + Backable path up to $25K). Weights a real use of `pm-AMM` and on-chain usage. Devnet-first with burner wallets so judges can transact immediately.
- **Do not** add CoinGecko for Dec 8. Eligible later: CoinGecko Long Tail Trading track, deadline **Dec 15, 5:59 PM CST**, only if CoinGecko data becomes **core** to premium pricing (v2, Dec 9–15). Claim the Analyst key before Dec 12.
- **Do not** launch a token or Souvenir coin in v1.

### Three judge objections — already designed out
1. **"Thin wrapper?"** — Live Phoenix position → auto-structured policy; automated keeper-resolver (missing pm-AMM primitive); Solflare + 1-tap burner + 25x SOL demo so any judge can run the flow.
2. **"Why not a stop?"** — In-app comparison + Underwrite tab so judges see both sides.
3. **"Geo-block / devnet?"** — Never depend on phoenix.trade UI. Public REST reads work from the US. Demo position mode needs no Phoenix account. Cover is devnet mUSDC with a faucet. Persistent label: `Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`.

**Trust note (README + footer, judges will ask):** On devnet the Airbag keeper is the market authority and resolves from recorded Phoenix (and optional Pyth) prices. pm-AMM has no on-chain oracle. Airbag *is* that oracle adapter for one-touch barrier markets. Resolution proofs (touch price, time, min/max path) are published on the policy page.

---

# 1A. Locked Brand System — Option D: Swiss Safety Manual

Claude: treat this section as a design contract. Copy the tokens, typography, logo component, and share-card layout exactly. Do not "improve" it into a dark dashboard.

**References:** Braun instrument panels, Teenage Engineering manuals, airline safety cards. Light paper, heavy black ink, one rescue-orange accent, tabular mono numbers, tactile hardware details. High contrast, generous whitespace, few words.

## 1A.1 Tokens (`src/styles/globals.css` + Tailwind theme)

| Role | Token | Hex / value | Use |
|---|---|---|---|
| Canvas / page | `--bone` | `#F4F1EA` | App background. Overlay a subtle technical grid: `1px` lines `#E5E0D5` at 24px (or 16px) spacing, very light, not busy. |
| Grid line | `--grid` | `#E5E0D5` | Graph paper only. |
| Card surface | `--card` | `#FAF8F3` | Instrument cards. |
| Card border | `--ink` | `#111111` | **`1.5px solid #111111`**, corners **`rounded-xl` (12px)** only — no heavy drop shadows, no glassmorphism, no glow. |
| Primary ink | `--ink` | `#111111` | Headlines, wordmark, borders, icons, primary text. |
| Secondary ink | `--ink-2` | `#525252` | Body, labels. |
| Muted ink | `--ink-3` | `#78716C` | Hints, captions, sponsor names, footers. |
| Rescue orange (brand / CTA) | `--orange` | `#FF4D00` | Logo field, primary buttons, `AIRBAG DEPLOYED` stamp, armed shield, hatched zone, focus rings. |
| Orange hover | `--orange-hover` | `#E04300` | CTA hover / active. |
| CTA text | `#111111` or `#FFFFFF` | Use **jet black** on orange when the fill is large and solid; use **white** only when needed for a compact high-contrast glyph (logo is white-on-orange). Never gray-on-orange. |
| Payout / verified green | `--green` | `#059669` | Payout figures, ARMED / CLAIMABLE success, verified ticks. |
| Green tint | `--green-tint` | `#ECFDF5` | Success washes, claimable chips. |
| Danger / liq red | `--red` | `#DC2626` | Dashed `LIQ PRICE` line, liquidation flash, demo wick candle. |
| Payout-zone hatch | `--hatch` | `rgba(255, 77, 0, 0.14)` | Diagonal rescue-orange hatch **below** the red dashed liq line for longs, **above** it for shorts. |

**CSS variables (paste):**

```css
:root {
  --bone: #F4F1EA;
  --grid: #E5E0D5;
  --card: #FAF8F3;
  --ink: #111111;
  --ink-2: #525252;
  --ink-3: #78716C;
  --orange: #FF4D00;
  --orange-hover: #E04300;
  --green: #059669;
  --green-tint: #ECFDF5;
  --red: #DC2626;
  --hatch: rgba(255, 77, 0, 0.14);
}
```

**Forbidden:** `#0B0E14`, `#131823`, `#222B3B`, `#FF7A00`, `#10B981`, `#EF4444`, neon lime, cyan Solana-glass, dark "fintech cockpit" backgrounds.

## 1A.2 Typography

Load with `next/font/google` in `layout.tsx`. Apply as CSS variables / Tailwind families. No other display fonts.

| Face | Role |
|---|---|
| **Space Grotesk** (bold / 700) | Display and wordmark `AIRBAG` (tracked slightly, e.g. `tracking-wide` or `0.06em` on the wordmark). Section titles, hero headline. |
| **Inter** (400 / 500 / 600) | All UI labels, body, buttons, tabs, helper text. |
| **JetBrains Mono** (500 / 700) | **Every** price, strike, leverage, countdown, serial (`S/N: AB-SOL-25X`), tx hash snippet, payout figure, traction counts. Tabular lining figures. |

Tone: tight, instrumental, few words. No meme typography on the trading surface (the share card may be punchier, still on-brand).

## 1A.3 Tactile hardware details (use on every major card)

- Crisp **hardware-style pill toggles** for `Protect | Underwrite`, duration (`5m Fast / 15m / 1h / 24h`), and cover (`50% / 80% / 100%`): selected = rescue-orange fill + black or white label; unselected = bone/card with `1.5px` ink border.
- Technical **corner `+` crosshairs** (4–6px ink strokes) at the four corners of the main instrument card and the chart card — like a manual registration mark, not a decoration flood.
- **Serial-number pill** in JetBrains Mono, e.g. `S/N: AB-SOL-25X` (encode asset + leverage preset; live positions can use `AB-SOL-12X` etc.). Small, muted or ink, top-right of the position card.
- Subtle **bottom safety-manual footer strip** on the app shell, Inter/Mono, muted ink:
  `AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`
- Hairline rules, not shadows. 12px radii. Buttons feel like physical keys (solid fill, ink border optional, slight `active:translate-y-px`).

## 1A.4 Logo #4 — `src/components/AirbagLogo.tsx` (copy-paste)

Rescue-orange rounded square (`rx="20"` on a 128² viewBox), crisp white geometric **A** (angled legs + short crossbar) cradling a white circular cushion core in the lower center, with a thin orange inner ring so the cushion reads as an inflated cell.

Use it in the navbar (32–40px + `AIRBAG` wordmark), favicon / apple-touch (`app/icon.tsx` can render the same SVG), Activate button leading mark, and the share-card canvas (draw the equivalent paths — or rasterize this SVG to the canvas).

```tsx
// src/components/AirbagLogo.tsx
export function AirbagLogo({
  size = 32,
  className,
  title = "Airbag",
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={title}
    >
      <title>{title}</title>
      <rect width="128" height="128" rx="20" fill="#FF4D00" />
      {/* Geometric A — left leg, right leg, short crossbar */}
      <polygon fill="#FFFFFF" points="64,16 20,110 40,110 64,48" />
      <polygon fill="#FFFFFF" points="64,16 108,110 88,110 64,48" />
      <polygon fill="#FFFFFF" points="48,58 80,58 82,70 46,70" />
      {/* Circular cushion core, cradled in the lower A */}
      <circle cx="64" cy="88" r="18" fill="#FFFFFF" />
      <circle cx="64" cy="88" r="10" fill="none" stroke="#FF4D00" strokeWidth="3.5" />
    </svg>
  );
}
```

**Wordmark lockup (navbar):** `[AirbagLogo 36px]  AIRBAG` in Space Grotesk 700, ink `#111111`, letter-spacing `0.08em`, no tagline in the nav (the headline carries it). Favicon = the rounded square alone, no wordmark.

## 1A.5 Hero landing copy (top of `page.tsx`, above the instrument)

```
[Logo #4]  AIRBAG

One tap and your liquidation pays you.

One-click crash cover for Solana perps. Arm your position before a
wick hits your liquidation line — if the price touches your strike
during the window, your payout locks in. Claimable at settlement.

[ Try the demo — no wallet needed ]    [ How it works ]
```

Primary CTA (`Try the demo — no wallet needed`) is rescue orange; it scrolls to / focuses the pre-loaded `25x Long SOL` instrument (burner funds automatically — no wallet modal). Secondary `How it works` is ink-outlined on bone and scrolls to the three bullets + why-pm-AMM comparison.

**Three value-prop bullets** (Inter, under the CTAs or in How it works):

1. **One-touch wick protection.** Pick a window and cover size in one click. If mark or oracle (and Pyth, when keyed) touches your strike during the window, your payout locks in.
2. **Priced by live on-chain markets.** Premiums and payouts run on Predict pm-AMM pools backed by underwriter liquidity — no black-box spreads.
3. **Verifiable settlement, zero custody.** Your Phoenix perp stays in your wallet. The keeper publishes a price-proof receipt. Shareable payout cards are ready for X.

**Honest settlement line** (always visible near the quote / ARMED state, never promise "instant cash"):
`Payout locks in on touch, claimable at settlement.`

**Sponsor credit strip** (footer of the hero and the site footer; Inter muted, logos or names as text is fine for v1):

`Powered by:` **Phoenix** (perp markets) · **Predict Spark** (pm-AMM risk pricing & settlement) · **Pyth** (optional price-feed verification) · **Helius** (RPC) · **OrbitFlare** (RPC)

Mark Helius / OrbitFlare as wired only once `SOLANA_RPC_URL` points at them; until then you may still credit the hackathon sponsorship but do not imply a live integration that is not configured. Never invent extra sponsors.


---

# 2. Tech Stack & Repo Layout

## 2.1 Stack

| Layer | Choice | Notes |
|---|---|---|
| App | **Next.js App Router** (15 or 16) + **TypeScript strict** + **Tailwind CSS** + **Lucide** icons | One repo, one Vercel deploy. Fonts: **Space Grotesk**, **Inter**, **JetBrains Mono** via `next/font/google`. |
| Chart | **Custom animated SVG** (no heavy charting lib) | Required to choreograph the 3-second demo wick. |
| Wallets | Predict **`useBurnerWallet.ts`** (default, zero popup, devnet) + **Solana Wallet Adapter with Solflare first** (judge) | Burner is the judged 10-second path. Solflare is first-class, not a blocker. Phantom optional. |
| Solana | `@solana/web3.js@^1.98.4` **(v1, pinned)**, `@anchor-lang/core@^1.0.1`, `@solana/spl-token@^0.4.14`, `bs58`, `buffer` | Peer deps of `@pm-amm/sdk`. **Do not install web3.js v2/v3.** |
| pm-AMM | `@pm-amm/sdk@0.2.0` + copied kit files | Node/keeper: CJS or bundler (`tsx` / Next). Raw Node ESM breaks on `BN`. |
| Phoenix | Thin `fetch` to `https://perp-api.phoenix.trade` | **Do not add `@ellipsis-labs/rise`.** |
| Prices | Phoenix `stats/latest` (primary, keyless). Optional `@pythnetwork/hermes-client@3.1.0` server-side when key present. | Browser talks only to our `/api/price`. |
| RPC | `SOLANA_RPC_URL` — Helius devnet primary, OrbitFlare fallback, public `https://api.devnet.solana.com` last resort | Public RPC 429s hard. Poll ≥ 15 s, batch reads, pause hidden tabs. |
| Keeper | Node 20+ TypeScript worker in `keeper/` (`tsx`) + **`/api/keeper/tick` Next.js fallback** | Single replica. `node:http` `/health` + `/state`. |
| Hosting | Vercel (web). Railway / Fly / Render for keeper (or tick fallback + external 1-min ping if the host sleeps). | |
| Share card | **HTML Canvas PNG** in the browser, **1200×675** (Option D receipt) | Downloads must work. Optional bonus: `next/og` 1200×675 at `/api/og/payout`. |
| Validation / data | `zod`, `swr` or TanStack Query | Shared React context + `localStorage` for burner / policies. |
| Tests | `vitest` for pure engine (`barrier`, `quote`, `liq`, `market-name`) | No e2e framework required. |

## 2.2 `.env.example` (no secrets)

```bash
# Cluster guard — app MUST refuse to start if this is not devnet
NEXT_PUBLIC_SOLANA_CLUSTER=devnet

# Browser RPC (Helius masked/secure URL or OrbitFlare devnet). Never put a secret key in NEXT_PUBLIC_ if you can avoid it.
NEXT_PUBLIC_RPC_URL=https://api.devnet.solana.com
NEXT_PUBLIC_PM_AMM_PROGRAM_ID=GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
NEXT_PUBLIC_USDC_MINT=3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ
NEXT_PUBLIC_PM_AMM_FAUCET_URL=https://pm-amm-devnet.vercel.app/api/faucet
NEXT_PUBLIC_PHOENIX_API_URL=https://perp-api.phoenix.trade
NEXT_PUBLIC_DEMO_MODE=true
NEXT_PUBLIC_KEEPER_URL=          # blank → use /api/keeper/*
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Server / keeper
SOLANA_RPC_URL=                  # keyed Helius or OrbitFlare devnet (preferred)
HELIUS_RPC_URL=
ORBITFLARE_RPC_URL=
KEEPER_SECRET_KEY=               # fresh DEVNET-ONLY keypair (base58 or JSON array). Never a mainnet wallet.
KEEPER_ADMIN_TOKEN=              # guards /sim/* when demo is off
DEMO_SIM_ENABLED=true
KEEPER_POLL_MS=2000
COVER_MAX_PAYOUT_USDC=500
COVER_SEED_USDC=25

# Optional. App and keeper work without this.
PYTH_HERMES_API_KEY=
PYTH_HERMES_URL=https://hermes.pyth.network
```

`config.ts` throws if `NEXT_PUBLIC_SOLANA_CLUSTER !== "devnet"` or if the mint is not the devnet mUSDC mint (same program ID exists on mainnet with real USDC).

## 2.3 Repo layout

```
airbag/
├─ CLAUDE_SPEC.md
├─ README.md                         # Cole: 1-liner, why Solana, why pm-AMM, trust note, credits, how to demo
├─ .env.example
├─ package.json                      # scripts: dev, build, keeper, test, smoke
├─ src/
│  ├─ app/
│  │  ├─ layout.tsx                  # shell, Option D tokens, Space Grotesk / Inter / JetBrains Mono, providers
│  │  ├─ icon.tsx                    # favicon = AirbagLogo #4
│  │  ├─ page.tsx                    # Protect (default) + Underwrite via top-bar tabs
│  │  ├─ cover/[market]/page.tsx     # one policy: timeline, claim / early exit, share
│  │  ├─ api/
│  │  │  ├─ price/route.ts           # GET ?symbols=SOL,BTC,ETH  (Phoenix primary, Pyth if keyed)
│  │  │  ├─ phoenix/position/route.ts# GET ?authority=
│  │  │  ├─ cover/market/route.ts    # POST find-or-create (keeper-signed)
│  │  │  ├─ keeper/tick/route.ts     # GET/POST idempotent resolve pass (fallback)
│  │  │  ├─ keeper/state/route.ts    # GET touches / min-max / health (proxies worker or in-process)
│  │  │  ├─ sim/wick/route.ts        # POST demo wick (DEMO_SIM_ENABLED)
│  │  │  └─ og/payout/route.tsx      # optional 1200×630
│  ├─ components/
│  │  ├─ TopBar.tsx                  # Protect | Underwrite + burner pill + traction counts
│  │  ├─ PositionCard.tsx
│  │  ├─ PriceChart.tsx              # SVG: mark vs red dashed liq + shaded Airbag zone
│  │  ├─ CoverCard.tsx               # duration + cover % + Activate Airbag
│  │  ├─ SimulateWickButton.tsx      # badged DEMO TOOL
│  │  ├─ ShareCard.tsx               # 1200×675 Option D Canvas PNG + Download + Post to X
│  │  ├─ AirbagLogo.tsx              # LOCKED Logo #4 SVG (copy from §1A.4)
│  │  ├─ SponsorStrip.tsx
│  │  ├─ UnderwriteView.tsx
│  │  ├─ PolicyFeed.tsx
│  │  ├─ WhyPmAmm.tsx                # one-line comparison
│  │  └─ WalletPill.tsx
│  ├─ lib/
│  │  ├─ types.ts
│  │  ├─ config.ts
│  │  ├─ format.ts
│  │  ├─ market-name.ts              # ABG:… encode/decode, ≤64 bytes
│  │  ├─ adapters/pmamm.ts | phoenix.ts | price.ts
│  │  ├─ engine/barrier.ts | quote.ts | liq.ts | policy.ts | strikes.ts
│  │  └─ pmamm-kit/                  # COPIED VERBATIM: burner.ts, useBurnerWallet.ts, pm-amm-helpers.ts
│  └─ styles/globals.css             # Option D tokens: #F4F1EA, #111111, #FF4D00, #059669, #DC2626 + bone grid
├─ keeper/
│  ├─ index.ts                       # loop + http server
│  ├─ core.ts                        # tick() — also imported by /api/keeper/tick
│  ├─ watcher.ts                     # poll Phoenix stats (and Hermes SSE if keyed); running min/max
│  ├─ resolver.ts                    # resolveMarket after endTs; idempotent
│  ├─ store.ts                       # JSON or SQLite: touches, proofs, min/max
│  └─ server.ts                      # GET /health, GET /state, POST /sim/wick
├─ scripts/smoke-devnet.ts | fund-keeper.ts | seed-markets.ts
└─ tests/                            # vitest + one recorded Phoenix fixture JSON
```

Copy the three kit files from `/workspace/airbag/` or `https://predict-pm-amm.dev/burner/` and `.../helpers/pm-amm-helpers.ts`. Do not rewrite the quote math.

---

# 3. Exact Mechanism & Pricing Math

## 3.1 What a policy is
Cover = **YES tokens** of a binary pm-AMM market named as a one-touch barrier:

> "Will `{ASSET}` touch `{K}` before `{endTs}`?"

- Long (down barrier): YES if the path minimum ≤ `K`.
- Short (up barrier): YES if the path maximum ≥ `K`.
- Winning YES redeems **1 mUSDC** via `claimWinnings` after `endTs`. Complete-set escape: `redeemPair`.

Policy identity is the user's YES balance in an `ABG:` market (plus a localStorage receipt for premium paid). Discover markets with `fetchAllMarkets(443)` filtered by `authority === KEEPER_PUBKEY` and name prefix `ABG:` — or track PDAs the keeper created (preferred; 4,000+ leftover test markets exist on devnet).

**Market name (1..64 bytes):**

```
ABG:{SYM}:{DN|UP}:{K}:{endTs}[:D]
# example: ABG:SOL:DN:67.5900:1765238400
# :D  = demo/simulator-eligible (5m Fast and judge demo pools)
```

`market-name.ts` must encode/decode losslessly and stay ≤ 64 bytes.

## 3.2 Standardized strike buckets (do not fragment liquidity)

Shared pools per `(Asset, Direction, Offset, Expiry bucket)`:

| Side | Offsets from current spot `S0` | Extra |
|---|---|---|
| Long (DN) | **−3%, −5%, −8%, −12%** | **5m Fast** at **−0.25%** |
| Short (UP) | **+3%, +5%, +8%, +12%** | **5m Fast** at **+0.25%** |

Expiry chips (UI): **`5m Fast` (300 s, on-chain minimum) / `15m` / `1h` / `24h`**.

Cover ratio chips: **`50%` / `80%` / `100%`** of margin (`α ∈ {0.5, 0.8, 1.0}`, default 100%).

### Strike selection (0.5% pre-liq safety buffer)
Let `P_liq` be the position's liquidation price (null / −1 → cannot insure).

- **LONG:** pick the **highest** active strike `K` such that `K ≥ 1.005 · P_liq` (triggers at or slightly **before** Phoenix maintenance liquidation, so mark-vs-oracle spread cannot rug the user).
- **SHORT:** pick the **lowest** active strike `K` such that `K ≤ 0.995 · P_liq`.
- If no existing pool is within **1.5%** of `P_liq`, the keeper wallet creates a custom-strike market in one `send.createMarket` tx and seeds it with `COVER_SEED_USDC` (default 25). Prefer joining a shared bucket whenever one qualifies.

Keeper should **pre-seed** the standard buckets (at least SOL 5m Fast ±0.25% and SOL −5%) so the judge demo never waits on `createMarket`.

## 3.3 Share sizing & premium (15-iteration `quoteSwap` search)

Target YES shares (human): `Y* = α · M`  (100% of a $200 margin → 200 YES → $200 payout).

**Do not** multiply `Y*` by spot. Do not use `estimateSwapOutput` alone.

```ts
// YstarRaw = α * marginUsdc * 1_000_000
// Binary search usdcInRaw (15 steps) until quoteSwap(m, "usdcToYes", usdcInRaw).out >= YstarRaw
import { quoteSwap, minOutput } from "@/lib/pmamm-kit/pm-amm-helpers";

function solvePremiumUsdc(marketAccount, yStarRaw: number): {
  premiumRaw: number; outRaw: number; feeRaw: number; minOutRaw: number;
} {
  let lo = yStarRaw;              // lower bound: at least the payout, usually more because of fee+impact
  let hi = yStarRaw * 8;          // widen if needed
  let best = { premiumRaw: hi, outRaw: 0, feeRaw: 0, minOutRaw: 0 };
  for (let i = 0; i < 15; i++) {
    const mid = Math.floor((lo + hi) / 2);
    const q = quoteSwap(marketAccount, "usdcToYes", mid); // 2% fee included, reserves rescaled to now
    if (q.out >= yStarRaw) { best = { premiumRaw: mid, outRaw: q.out, feeRaw: q.fee, minOutRaw: minOutput(q) }; hi = mid; }
    else lo = mid + 1;
  }
  return best;
}

// Execute (raw units):
// await client.send.swap(market, "usdcToYes", premiumRaw, minOutRaw);
```

UI metrics:

- **All-in premium:** `premiumUsdc = premiumRaw / 1e6`
- **Headline:** `premiumPct = (premiumUsdc / M) * 100` → e.g. `6.8% of margin ($13.60) to insure $200`
- **Payout multiple:** `Y* / premiumUsdc`
- **Effective leverage:** `notional / (M + premiumUsdc)`
- Slippage: `minOutput(quote)` default **1%** (`slippageBps = 100`)

Quotes expire quickly (~20 s) because `L_eff` and price move. Re-quote on Activate.

## 3.4 Seeding a new pool (`initialPriceBps`)

When the keeper creates a market, set the seed from the reflection-principle one-touch probability, then clamp to **`300..9500`** (3% floor so LPs never underprice tail risk; on-chain allowed range is 100..9900):

```
p_touch = 2 * Φ( − |ln(S0 / K)| / (σ * sqrt(T_years)) )
initialPriceBps = clamp(round(p_touch * 10_000), 300, 9500)
```

Default annualized vol: `σ_SOL = 0.85`, `σ_BTC = 0.55`, `σ_ETH = 0.65`. `Φ` = `capitalPhi` from `@pm-amm/sdk/math`. `durationSecs ≥ 300`. `depositUsdc` = seed (human). Name 1..64 bytes.

## 3.5 Keeper / resolution lifecycle

```
QUOTED → ACTIVE (user holds YES)
      → TRIGGERED   (path touched K; proof stored; UI: AIRBAG DEPLOYED — PAYOUT LOCKED)
      → SETTLING    (waiting for endTs; optional early exit yesToUsdc)
      → CLAIMABLE   (resolveMarket("yes") landed; claimWinnings → $1/YES)
      → CLAIMED
  or ACTIVE → EXPIRED (resolveMarket("no"); YES worth 0; LPs claim residuals)
```

Watcher loop (every `KEEPER_POLL_MS`, default 2 s):

1. Load open `ABG:` markets the keeper owns (`resolved === false`).
2. Pull latest prices (Phoenix `stats/latest` for SOL/BTC/ETH; plus Hermes if keyed).
3. Update `minPx` / `maxPx` per market (persist so a restart cannot lose a touch).
4. **Touch rule (conservative, protects the insured):** LONG/DN is touched if `min(mark, oracle[, pyth]) ≤ K`. SHORT/UP if `max(mark, oracle[, pyth]) ≥ K`. Phoenix liquidates on **mark**; using both mark and oracle plus the 0.5% buffer avoids basis rugs. If `conf/price > 2%` on a Pyth tick, skip that Pyth sample (still use Phoenix).
5. On first touch: persist `{ price, source, timestamp, mark, oracle, pyth?, min, max }` and expose it on `/state`. UI flips to TRIGGERED immediately. **Do not** call `resolveMarket` yet.
6. When `now ≥ endTs + 2s` and not resolved: `send.resolveMarket(market, touched ? "yes" : "no")`. Retry on RPC/blockhash errors. Idempotent: skip if `fetchMarket` already `resolved`.
7. **`/api/keeper/tick`** runs the same `tick()` so resolution still completes if the worker host sleeps. Guard with a cheap shared lock / "already resolving" flag. Health: `GET /health`. One replica preferred.

**Demo wick:** `POST /api/sim/wick` (or keeper `/sim/wick`) is allowed only for markets flagged `:D` and only when `DEMO_SIM_ENABLED=true`. It records a simulated touch proof and drives the 3-second UI sequence. It still cannot resolve before `endTs`. For the 60-second judge demo, use a live **5m Fast** market so claim is only minutes away, **and** the choreographed demo sequence so judges *see* the payout instantly (badge it `DEMO TOOL` / `Demo Settlement` if the on-chain claim is still pending). Never pretend a pre-expiry `claimWinnings` landed.

## 3.6 Underwriter / LP flow

- `send.depositLiquidity(market, amountUsdcHuman)` — add USDC, receive LP shares (1 USDC ≈ 1 share on first deposit).
- `send.withdrawLiquidity(market, sharesToBurn)` — **raw Q64.64 bits** of `LpPosition.shares` (use `fetchLpPosition`). Returns proportional YES+NO. **Rejected after resolution.**
- After resolution: `send.claimLpResiduals(market)` then `send.claimWinnings(market)` (or `redeemPair` for pairs).
- UI yield: `simulateLpDeposit(...).estDailyYield` and `expectedDailyLvr` from `@pm-amm/sdk/math`, labeled **Estimate**. Copy: *"Earn estimated yield underwriting liquidation risk. Swap fees go to the protocol and market creator, not LPs. LP return comes from pm-AMM liquidity release (dC_t)."*

Creator fee (50% of the 2% USDC-leg swap fee) accrues to `market.authority` = the keeper. That is Airbag protocol revenue, not LP APY.

---

# 4. Verified API & SDK Integration Contract

Full evidence: `/workspace/airbag/sdk-reference.md` (verified Dec 2, 2026). Do not invent methods.

## 4.1 Predict pm-AMM

| Item | Value |
|---|---|
| Package | `@pm-amm/sdk@0.2.0` |
| Program ID (devnet **and** mainnet) | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Devnet mUSDC (6 dp) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Mainnet USDC (do not use in v1) | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| Devnet RPC default | `https://api.devnet.solana.com` (rate-limited) |
| Faucet | `POST https://pm-amm-devnet.vercel.app/api/faucet` |
| Reference app | https://pm-amm-devnet.vercel.app/market/`<numeric marketId>` (not the PDA) |
| Docs | https://predict-pm-amm.dev/hackathon.md and `/llms.txt` (authoritative). GitHub `doc/api-reference.md` is **stale**. |
| Fee | **2%** USDC leg only (`SWAP_FEE_BPS = 200`). YES↔NO free. 50/50 DAO `4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph` / creator. Settlement 1 winning token = 1 USDC, no fee. |
| Limits | `durationSecs ≥ 300`; `endTs ∈ [now+300, now+50y]`; `initialPriceBps` 100..9900 (0 = 50%); names 1..64 bytes; vault commit ≥ 60 s / min 1 USDC. No documented min trade size. Solvency guard can revert a swap. |

Client:

```js
// Keeper / scripts: CommonJS or tsx. Next.js may ESM-import (bundler).
const { PmAmmClient } = require("@pm-amm/sdk");
const { priceFromReserves, i80f48ToNumber, capitalPhi, simulateLpDeposit, expectedDailyLvr } = require("@pm-amm/sdk/math");
const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT); // signing
const ro = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
```

Methods to use (`send.*` auto-creates ATAs + compute budget):

| Action | Call |
|---|---|
| Create + seed | `send.createMarket({ name, durationSecs, initialPriceBps, depositUsdc })` → `{ marketId, marketPda, signature }` |
| Buy / sell YES | `send.swap(market, "usdcToYes" \| "yesToUsdc", amountInRaw, minOutRaw)` |
| Other swaps | `"usdcToNo" \| "noToUsdc" \| "yesToNo" \| "noToYes"` |
| Add / remove LP | `send.depositLiquidity(market, amountUsdcHuman)` / `send.withdrawLiquidity(market, sharesToBurn)` |
| Resolve | `send.resolveMarket(market, "yes" \| "no")` |
| Claim / residuals / pair | `send.claimWinnings(market)` / `send.claimLpResiduals(market)` / `send.redeemPair(market, amountRaw)` |
| Reads | `fetchMarket(pda)`, `fetchLpPosition(market, owner)`, `fetchAllMarkets(443)`, `fetchMarkets(client, pdas)` in helpers |
| PDAs | `client.yesMint(market)`, `noMint`, `marketVault`, `lpPosition(market, owner)` |

`MarketAccount.winningSide`: 0 unresolved, 1 YES, 2 NO. Reserves are I80F48 — never price them raw; use `marketState()` / `quoteSwap()` from the helpers (they rescale from `lastAccrualTs` to now). `ix.swap` (raw builders) requires **both** YES and NO ATAs or `AccountNotInitialized (3012)` — prefer `send.swap`.

Burner: `useBurnerWallet({ storageKey: "airbag", rpc: NEXT_PUBLIC_RPC_URL })` → `{ client, publicKey, balances, status, error, refresh, exportKey, importKey, reset }`. Status `loading → funding → ready | error`. Devnet only (`localStorage` secret). Creating markets is the **keeper** wallet's job, not the burner (~0.04–0.05 SOL rent each).

## 4.2 Phoenix (thin HTTP, no Rise SDK)

| | |
|---|---|
| REST | `https://perp-api.phoenix.trade` |
| WS (optional later) | `wss://perp-api.phoenix.trade/v1/ws` |
| Network | **Mainnet only** (no devnet documented). Reads: no auth. Writes/trading: app geo-blocks US/UK — v1 is **read + paper/demo**, not live Flight orders. |
| Status | `GET /v1/view/exchange/status` — may return `gated: true`; does not block public reads. |

**Positions (verified live):**

```
GET /v1/trader/state/{authority_pubkey}?traderPdaIndex=0
```

Parse `snapshot.subaccounts[]` (0 = cross, >0 = isolated). Each may have `positions[]` (**omit the field when empty** — use `sa.positions ?? []`):

- `symbol`, `basePositionLots` (signed string, `+` long / `−` short), `entryPriceUsd` (string)
- `margin.effectiveCollateral`, `margin.portfolioValue`, `margin.unrealizedPnl`, `margin.riskTier`, `margin.riskState`
- `margin.positions[SYMBOL].liquidationPrice` → **`{ value, decimals, ui }`**. `ui === "-1"` → no boundary.

```ts
const ui = (x: { ui?: string; value?: number; decimals?: number } | string | number | undefined): number => {
  if (x == null) return NaN;
  if (typeof x === "number") return x;
  if (typeof x === "string") return Number(x);
  if (x.ui != null) return Number(x.ui);
  return Number(x.value) / 10 ** (x.decimals ?? 0);
};
const liq = ui(sa.margin?.positions?.[p.symbol]?.liquidationPrice);
const liqPrice = !Number.isFinite(liq) || liq < 0 ? null : liq;
const collateral = ui(sa.margin?.effectiveCollateral) || Number(sa.collateral) / 1e6;
const sizeBase = Math.abs(Number(p.basePositionLots)) / 10 ** (market?.baseLotsDecimals ?? 0);
const notional = sizeBase * markPrice;
const leverage = collateral > 0 ? notional / collateral : 0;
```

Market metadata / prices:

- `GET /v1/view/exchange/markets` — `tickSize`, `baseLotsDecimals`, fees, leverage tiers
- `GET /v1/market/{SYM}/stats/latest` — **`mark_price`, `oracle_price`**, funding, OI (keyless; verified SOL/BTC/ETH)
- `GET /v1/market/{SYM}/mark-price` — `{ markPrice: { price, slot } }`
- `GET /v1/view/orderbook/{SYM}` — optional chart depth

Honor `429` + `Retry-After`. Do not poll trader state faster than needed; cache in the API route.

## 4.3 Pyth (optional)

Feed IDs (verified):

| Pair | Hermes ID (hex, optional `0x`) |
|---|---|
| SOL/USD | `ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` |
| BTC/USD | `e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43` |
| ETH/USD | `ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace` |

Since **2026-08-26**, `GET /v2/updates/price/*` returns **401** without `Authorization: Bearer $PYTH_HERMES_API_KEY`. Metadata `GET /v2/price_feeds` is open. Alternate host: `https://pyth.dourolabs.app/hermes`. Key stays **server-only** (never `NEXT_PUBLIC_`, never in the browser). Free trial via https://app.pyth.com/signup.

If keyed:

```
GET /v2/updates/price/latest?ids[]=...&parsed=true
GET /v2/updates/price/{publish_time}?ids[]=...     # first update ≥ T
GET /v2/updates/price/stream?ids[]=...             # SSE, reconnect (closes ~24h)
```

Price = `Number(price) * 10**expo` (expo usually −8). Hermes history cache ~10 min; do not reconstruct a long path after the fact — **record min/max while running**.

⚠️ Shard-0 on-chain Pyth push accounts: SOL was fresh; **BTC/ETH were hours stale**. Do not use on-chain Pyth BTC/ETH.

## 4.4 The seven SDK gotchas (checklist)

1. `@solana/web3.js` **v1 only** (`^1.98.4`). v3 breaks the SDK. Single copy (`PublicKey instanceof`).
2. Node ESM + `@anchor-lang/core` CJS → `BN` import fails. Use Next bundler, `tsx`, or `.cjs` / `require` in the keeper.
3. Browser `Buffer`: Next usually has it; Vite-like setups need `polyfills.ts` imported first, then dynamic app import.
4. `send.swap` / `redeemPair` = raw 6-dp; other `send.*` amounts = human USDC. `withdrawLiquidity` = raw share bits.
5. Always `quoteSwap` + `minOutput` after rescaling reserves. Idle markets quoted naively over-promise 15–80% → error 6007.
6. `fetchAllMarkets(443)` + `fetchMarkets` batching; poll ≥ 15 s on public RPC; `send.*` for ATA/CU (not raw `ix.*` unless you prepend both ATAs and a 1.4M CU budget).
7. Resolve only after `endTs`, only as `market.authority`. `winningSide` 0/1/2. Live Phoenix margin fields are `{value,decimals,ui}`, not bare strings.

---

# 5. Screen-by-Screen UX & 60-Second Judge Demo

The entire product — landing hero, Protect, Underwrite, wick animation, and payout PNG — is **Option D: Swiss Safety Manual**. Bone paper canvas, jet-black instrument cards, rescue-orange CTAs. See §1A for tokens, logo, and typography. Do not ship a dark theme.

## 5.1 Shell
- Full-page canvas `#F4F1EA` with subtle `#E5E0D5` technical grid.
- **No login wall.** Opening the URL creates/funds a burner automatically.
- Top bar on a hairline ink rule: **Logo #4 + `AIRBAG` wordmark** (left) · hardware pills **`Protect | Underwrite`** (center) · auto-funded **burner pill** (JetBrains Mono truncated address, mUSDC, SOL, export/reset) + optional **Connect Solflare** (right).
- Persistent cluster label in muted mono: `Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`.
- Live **on-chain traction bar** (mono figures): distinct wallets, policies bought, notional covered, volume — computed from keeper-owned `ABG:` markets and txs. **If zero, show zero.** No placeholders like "18 policies" unless real.
- App footer strip: `AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT` plus the sponsor credit strip (§1A.5).

## 5.2 Landing hero (above the instrument, same page)
Lockup, headline, subhead, CTAs, bullets, and sponsor strip **exactly as §1A.5**. Headline is always:

> One tap and your liquidation pays you.

Primary CTA: `Try the demo — no wallet needed`.

## 5.3 Protect (default instrument)
Two sharp `#FAF8F3` cards with `1.5px solid #111111` and `rounded-xl`, each with corner `+` crosshairs.

**Left — Position card**

- Serial pill, top-right, JetBrains Mono: `S/N: AB-SOL-25X` on the demo preset.
- Pre-load **`25x Long SOL`** simulated perp (visible mode badge `SIMULATED · DEMO`): collateral $500, ~25x, liq line ~4% below mark, ticking with live Phoenix SOL mark/oracle.
- Alternate: paste a real Phoenix **authority pubkey** → `/api/phoenix/position` lists open SOL/BTC/ETH perps (entry, size, leverage, margin, liq, distance-to-liq %, all mono). Skip rows with `liqPrice === null`. Live rows badge `ON-CHAIN · MAINNET READ`.
- **SVG chart** on bone/grid: live mark (solid ink) and oracle (thinner muted). **Signal-crimson `#DC2626` dashed `LIQ PRICE` line.** **Hatched Airbag Payout Zone** in `rgba(255, 77, 0, 0.14)` diagonal stripes — below the liq line for longs, above it for shorts — from `K` through the danger side. After arming, a rescue-orange shield / inflating-circle mark sits on `K` (use Logo #4's cushion circle, not a generic amber glow).

**Right — Activate Airbag card**

- Duration hardware pills: `5m Fast / 15m / 1h / 24h`
- Cover hardware pills: `50% / 80% / 100%`
- Live quote in Mono: `Pay $P (X% of margin) → receive $Y if {ASSET} touches $K before {time}` + payout multiple.
- Honest line: `Payout locks in on touch, claimable at settlement.`
- One-line why-pm-AMM (see §1).
- CTA **`Activate Airbag`** — solid `#FF4D00`, hover `#E04300`, Space Grotesk/Inter semibold, high-contrast label. Burner `send.swap` (silent, no popup) → status **`AIRBAG ARMED`** (orange) + devnet tx link in mono.
- Directly under the card, clearly badged **`DEMO TOOL`**: **`Simulate -4% Scam Wick`** (a lightning bolt Lucide icon is fine; keep the type Swiss, not sticker-y). Hidden until a policy is armed (or always visible on the 25x preset with a tooltip that it is a demo).

**3-second choreographed wick (demo only):**

1. `0.0–1.2s` — chart badge `SIMULATED WICK`, crimson candle through the dashed liq line, light shake, flash `POSITION LIQUIDATED −$500` in `#DC2626`.
2. `1.2–2.0s` — rescue-orange shield / cushion expands: `AIRBAG DEPLOYED — PAYOUT LOCKED` (copy may say "Phoenix/Pyth trigger verified" only if that source actually produced the tick; on a pure demo, say `Demo trigger`).
3. `2.0–3.0s` — technical-emerald `#059669` counter on `#ECFDF5`, JetBrains Mono, **`+$400.00 USDC`** (example numbers must match the actual quote: 80% of $500 = $400, or 100% = $500). If the 5m market has not reached `endTs`, tag **`Demo Settlement`** and keep a real **Claim at {countdown}** button for the on-chain path. Update the burner pill when a real claim or `yesToUsdc` lands.

## 5.4 Payout share card — HTML Canvas PNG 1200×675 (Option D receipt)

Render in-browser to PNG so **Download PNG** actually works. This is a Swiss safety-manual receipt, not a dark flight-recorder or neon HUD.

| Element | Spec |
|---|---|
| Size | **1200×675** |
| Background | Bone paper `#F4F1EA` (optional faint `#E5E0D5` grid) |
| Frame | `3px` (or 1.5px scaled) solid jet-black `#111111` inset ~24px; corner `+` crosshairs |
| Top-left | **Logo #4** at ~64–72px (same paths as `AirbagLogo`) + wordmark `AIRBAG` in Space Grotesk bold / ink |
| Stamp | Bold **`AIRBAG DEPLOYED`** in rescue orange `#FF4D00`, Space Grotesk, straight (not a crooked rubber stamp) |
| Headline | **`My 25x SOL long got wicked.`** (bind side, asset, leverage) in Space Grotesk / ink |
| Hero readout | Oversized JetBrains Mono **`+$400.00 USDC`** in technical emerald `#059669` (bind real payout). Subline mono: `Cost $14.50 · 27.6x save` |
| Sparkline | Mini price path with crimson dashed liq line and **hatched orange payout zone**; the wick crosses `K` |
| Mode badge (mandatory) | `SIMULATED · DEMO` or `ON-CHAIN · DEVNET` — small ink-outlined pill, Mono. Never omit. |
| Serial | Optional `S/N: AB-SOL-25X` muted mono |
| Footer | `airbag.trade · One tap and your liquidation pays you.` (or the real deploy host + the locked tagline) in muted Inter/Mono |

Actions under the card (UI, not printed on the PNG): **`Download PNG`**, **`Post to X`** (intent with headline + URL), **`Insure Another Position`**.

Policy page also offers **Early exit (sell YES)** after TRIGGERED and **Claim $1.00/YES** once CLAIMABLE.

## 5.5 Underwrite
Same Option D cards, grid, pills, and footer — not a dark "yield farm" panel.

Header (Space Grotesk): *"Earn estimated yield insuring degens."* Sub (Inter): *"Fund Predict pm-AMM cover pools. Liquidity-release yield is an estimate — not swap-fee APR."*

Pool cards (SOL / BTC / ETH, at least the active demo pools): estimated daily yield in Mono `#059669`, active policies (real count), utilization as an ink-outlined bar with orange fill, your deposit.

1-click row: hardware chips `$50 | $100 | $250 | Max` + **`Deposit USDC`** (rescue-orange, one burner tx) → updates deposit, estimate, and a **Withdraw** control (ink outline).

Live policy feed (last 3 events, Mono timestamps), including the judge's own Protect purchase (`Just now · 25x SOL Long · $14.50 premium → SOL −5% 5m pool`).

## 5.6 60-second judge demo (script this)

| Time | Action |
|---|---|
| 0:00–0:08 | Open URL. Bone-paper hero: Logo #4 + **`One tap and your liquidation pays you.`** Zero login. Burner funds. `25x Long SOL` ticking vs the crimson dashed liq line and hatched orange zone. |
| 0:08–0:22 | Point at the live quote (`$14.50 → $400` or whatever the pool actually quotes). Tap **Activate Airbag**. Show **AIRBAG ARMED** + tx link. |
| 0:22–0:38 | Tap **Simulate -4% Scam Wick**. Candle, orange cushion/shield, `AIRBAG DEPLOYED — PAYOUT LOCKED`, emerald counter. |
| 0:38–0:48 | Option D share card: *"My 25x SOL long got wicked."* + `+$400.00 USDC`. Download PNG / Post to X. |
| 0:48–0:60 | Switch to **Underwrite**. Point at the judge's premium in the feed. Tap `$100 → Deposit USDC`. Two-sided market in under a minute. |

If time remains in the 2-minute video, paste a real Phoenix pubkey and show a live position mapping onto a strike.


---

# 6. 5-Day Sprint Plan (Dec 3 – Dec 8, 3:00 PM CST)

## 6.1 Day-0 checklist for Nathan (tonight, Wed Dec 2)

Do these so Claude is not blocked Thursday morning. **Pyth is optional.**

1. **Helius Developer and/or OrbitFlare 7-day Dev RPC** (devnet). Put the keyed URL in `SOLANA_RPC_URL`. Browser may use a masked/secure URL. Credit whichever is wired. (Public `api.devnet.solana.com` is a last resort — it 429s.)
2. **Fresh devnet-only keeper keypair.** Never reuse a mainnet wallet. Fund with ~2–3 devnet SOL + a few hundred mUSDC (faucet + `solana airdrop` / faucet.solana.com). This wallet creates and resolves all `ABG:` markets.
3. **Optional:** Pyth Hermes key at https://app.pyth.com/signup. Server-side only as `PYTH_HERMES_API_KEY`. If skipped, Phoenix `stats/latest` is the sole price stream — that is the intended default.
4. **Nice to have:** one real Phoenix mainnet authority with an open perp, for a recorded fixture. Not a blocker (a live public trader snapshot was already verified).
5. Empty GitHub repo + Vercel project (and a keeper host, or rely on `/api/keeper/tick` + a 1-minute cron/ping).

## 6.2 Daily deliverables (all times CST)

Daily rhythm: morning pull + `npm run build` on a clean checkout; evening merge to `main` → Vercel production → **acceptance test on the live URL**, not only localhost.

| Day | Ship | Acceptance gate |
|---|---|---|
| **Wed Dec 2 night** (kickoff) | Repo scaffold, pinned web3.js v1, kit files copied, `.env.example`, `scripts/smoke-devnet.ts` (faucet → createMarket 300s → swap with `quoteSwap` → wait/resolve → claim). Vercel preview. | Smoke script green on devnet. |
| **Day 1 — Thu Dec 3** | Burner + faucet UX (<10 s incognito). `/api/price` (Phoenix primary). Phoenix position reader + **25x Long SOL** preset. pm-AMM read/quote adapter + binary-search unit tests. | Incognito: funded burner. Paste or demo position renders liq line. Quote numbers come from `quoteSwap`. |
| **Day 2 — Fri Dec 4** | `/api/cover/market` find-or-create (keeper). Activate Airbag on 5m Fast. Active policy panel + ARMED state. Seed SOL 5m Fast pool. | Live URL: 25x preset → Activate → on-chain YES balance + tx link. |
| **Day 3 — Sat Dec 5** | **Floor gate (do not sleep until this is true):** keeper worker + `/api/keeper/tick` fallback; touch tracking + proof; 3s Simulate Wick UI; after a real 5m expiry, `resolveMarket` + `claimWinnings` on a real policy (or early `yesToUsdc`). | One complete loop on production: buy → (touch or demo touch) → resolve at expiry → claim, with explorer links. |
| **Day 4 — Sun Dec 6** | Underwrite tab (deposit/withdraw, estimate labels). Option D 1200×675 Canvas share card + AirbagLogo. Traction bar (real counts). Solflare adapter. Swiss Safety Manual polish (tokens, fonts, crosshairs, S/N, footer strip), comparison line. | Judge 60s script works on production. LP deposit lands. PNG downloads. |
| **Day 5 — Mon Dec 7** | QA matrix (incognito, Solflare, paste pubkey, faucet 429, RPC 429, keeper restart does not lose a touch). Cole 2-min video. README + footer credits + trust note. **6:00 PM CST feature freeze.** | Video recorded against production. README complete. |
| **Tue Dec 8 buffer** | 8:00 AM production smoke. **10:00 AM CST code freeze** (P0 only). 11:00 AM keeper health, seeded 5m pools, keeper SOL ≥ 1. **1:30 PM CST submit.** 3:00 PM hard cutoff. | Submission confirmation saved: URL, repo, video. Leave keeper running through judging. |

## 6.3 Cut if behind (cut in this order — never cut the floor)

**Floor (never cut):** Deployed devnet URL + auto-funded burner + 25x Long SOL preset + live `quoteSwap` premium + Activate Airbag (real swap) + keeper (or tick fallback) that resolves at `endTs` + real `claimWinnings` + README + 2-min video + sponsor credits + honest traction counts.

| Priority | Cut | Keep instead |
|---|---|---|
| 1 | Instant `yesToUsdc` early exit | Claim-at-expiry path + locked-payout UX |
| 2 | Solflare / Wallet Adapter | Burner-only (call out Solflare as "coming" only if honest; prefer shipping a working Solflare connect if <2h) |
| 3 | BTC/ETH cover | SOL-only |
| 4 | 15m / 1h / 24h presets | 5m Fast + one longer bucket (1h) |
| 5 | Custom-strike fallback markets | Shared buckets only |
| 6 | `/api/og/payout` | Canvas download only |
| 7 | Live pubkey paste polish | Demo preset only |
| 8 | Underwrite withdraw / multi-pool | Single SOL pool deposit |
| — | CoinGecko, tokens, Flight live orders, mainnet cover | Explicitly out of v1 |

---

# 7. Submission & Demo Video Checklist

Submit to the Solana Perps & Prediction Markets hackathon before **Tue Dec 8, 1:30 PM CST** (cutoff 3:00 PM CST): **live public URL**, **public GitHub repo**, **≤2-min demo video** (bonus but do it).

### 2-minute beat sheet (Cole)
- **0:00–0:15 Hook.** Logo #4 + locked headline. A 25x (or 10x) SOL long gets wicked through liquidation and bounces. Stop-losses kill upside; doing nothing wipes margin.
- **0:15–0:35 One-click cover (live).** Burner or Solflare. Airbag reads the (demo or real) perp, quotes fixed-cost cover, **Activate Airbag**, real devnet tx.
- **0:35–0:55 Why pm-AMM + Underwrite.** Live pool, estimate (not fee APR), two sentences on time-decaying LVR vs books/CPMMs.
- **0:55–1:25 Resolution + payout.** Wick / touch proof, **PAYOUT LOCKED**, keeper resolve at expiry (or countdown + claim with explorer proof). Name the resolver as the missing pm-AMM primitive.
- **1:25–1:45 Traction & stack.** Real on-chain counts only. Stack: Phoenix reads · Predict pm-AMM · Phoenix oracle (and Pyth if used) · Helius/OrbitFlare RPC.
- **1:45–2:00 Close.** Live URL, GitHub, "Test it yourself in 10 seconds."

### README + footer must include
- Locked headline `One tap and your liquidation pays you.`, Why Solana, Why pm-AMM, trust / keeper-as-resolver disclosure.
- How to demo (incognito, wait for burner `ready`, 25x preset, Activate, Simulate Wick, Underwrite).
- Brand: Option D Swiss Safety Manual + Logo #4; do not substitute a dark theme.
- **Credits:** Helius (Developer RPC), OrbitFlare (Developer RPC), Predict Spark `@pm-amm/sdk` program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, Phoenix public perp API, Pyth Network (optional Hermes).
- Cluster honesty: mainnet Phoenix reads, devnet mUSDC cover.
- `.env.example` with no secrets. **No leaked keys** in the repo, video, or screenshots.
- **No fake traction numbers.**
- Optional: "Mainnet cover and a Souvenir companion coin are out of scope for v1."

### QA before record/submit
- Incognito cold load funds a burner without a wallet extension.
- Activate Airbag produces a Solscan **devnet** tx.
- A 5m policy can be resolved by the keeper after `endTs` without a manual `resolveMarket` from a human.
- Claim pays 1 mUSDC per YES on a YES resolution.
- Simulate Wick is obviously a demo tool and cannot be confused with a hidden admin rug.
- Keeper restart mid-window still has the correct min/max / touch flag (store persisted).
- `npm run build` clean; cluster guard blocks non-devnet.

---

## Appendix A — Type sketches

```ts
export type Symbol = "SOL" | "BTC" | "ETH";
export type Side = "long" | "short";
export type DurationPreset = "5m" | "15m" | "1h" | "24h";
export type CoverPct = 50 | 80 | 100;

export interface PerpPosition {
  id: string;
  source: "phoenix-live" | "simulated";
  authority: string;          // mainnet pubkey or "demo"
  symbol: Symbol;
  side: Side;
  sizeBase: number;
  notionalUsd: number;
  entryPrice: number;
  markPrice: number;
  oraclePrice: number;
  leverage: number;           // notional / collateral
  collateralUsd: number;      // M, what α applies to
  liqPrice: number | null;    // null if −1 / missing
  distanceToLiqPct: number | null;
  unrealizedPnlUsd: number;
}

export type PolicyStatus = "active" | "triggered" | "settling" | "claimable" | "claimed" | "expired";
```

## Appendix B — Package pins (`package.json` excerpt)

```json
{
  "dependencies": {
    "@pm-amm/sdk": "0.2.0",
    "@solana/web3.js": "1.98.4",
    "@anchor-lang/core": "^1.0.1",
    "@solana/spl-token": "^0.4.14",
    "@solana/wallet-adapter-react": "^0.15.35",
    "@solana/wallet-adapter-wallets": "^0.19.32",
    "@solana/wallet-adapter-solflare": "^0.6.28",
    "bs58": "^6.0.0",
    "buffer": "^6.0.3",
    "zod": "^3.24.0"
  },
  "overrides": {
    "@solana/web3.js": "1.98.4"
  }
}
```

Do **not** add `@ellipsis-labs/rise`. Add `@pythnetwork/hermes-client` only if the optional key path is implemented.

## Appendix C — What is explicitly out of v1
Live Phoenix order routing / Flight builder codes, mainnet pm-AMM cover, any token or Souvenir launch, CoinGecko (until v2), custom Rust programs, fake oracles that resolve early on-chain (impossible), and any dependency on the geo-blocked phoenix.trade frontend.
