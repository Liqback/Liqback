> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# Airbag: Share Cards for X (results you can post, server-verified)

Written Sun Dec 6 2026 by Grok Bot for the owner. Read-only review of `main` = `e2ac717` and the live site.

The owner's ask: "a way to share your results / win or loss? As a nice photo to post on X."

---

## 0. What already exists (extend it, don't rebuild)
- **Payout card:** `src/lib/share-card.ts` + `src/components/ShareCard.tsx` draw the 1200×675 "bone receipt" (ink frame, crosshairs, orange stamp, emerald payout, sparkline, mode badge `SIMULATED WICK` / `ON-CHAIN · DEVNET`) on a client `<canvas>`, with **Download PNG** and **Post to X** (`twitter.com/intent/tweet`, linking `/cover/<pda>?payout=&cost=&lev=`).
- **Replay card:** `src/lib/replay/share-card.ts` + `ReplayShareCard.tsx`, the same receipt with badges `PHOENIX MAINNET DATA · MODELLED`.
- **Link preview:** `GET /api/og/payout?market=&payout=&cost=&lev=` (`next/og` ImageResponse, `src/lib/server/og.tsx` `payoutCard`/`siteCard`). Pool facts come from the keeper, but **the amounts come from the URL.** They are clamped to the per-policy cap, so anyone can post a preview of *any* real pool showing a payout they never got, up to the cap. **That is a spoof hole, fixed in §4.**
- The site OG is 1200×630 (`opengraph-image.tsx`).

## 1. The four cards (+ profile)

All cards share the receipt look, the logo, a serial, `airbag-seven.vercel.app`, and the **mandatory badge row** (top right). Every badge is drawn by the server from the record, never from the sharer.

| Card | When it's offered | Headline | Sub-lines | Badges |
|---|---|---|---|---|
| **A. Paid out** | A policy whose pool touched, held by this wallet (claimed or claimable) | **"Airbag paid $X at the touch"** | "{SYM} {long/short} {lev}x · liq line ${K} · touched {h:mm AM CST, Mon D}" · "Premium $P · {window} cover · paid {X/P}× premium" | `PUBLIC BETA · DEVNET · TEST mUSDC`; `ON-CHAIN` (live pool) or `SANDBOX · SIMULATED WICK` (`:D` pool) |
| **B. Covered and safe** | Expired untouched, or the window ended with the position open | **"Protected $X. Position survived."** | "{window} cover on a {lev}x {SYM} {side} · premium $P · liq line never touched" · "Cover is a seatbelt: you pay for it on the days you don't crash." | `PUBLIC BETA · DEVNET · TEST mUSDC` |
| **C. Replay** | Any Replay result (mainnet Phoenix history, modelled cover) | **"Airbag would have saved $X"** | "Phoenix liquidated me {n}× in {span}. Lost ${L}." · "Modelled cost ${C} (rolling 1h) · **net +${X−C} vs no cover (modelled)**" | `PHOENIX MAINNET DATA · MODELLED` (as today). Never `ON-CHAIN`. |
| **D. LP result** | A closed epoch with this wallet's realized Safe/Boost result | **"Underwrote {Safe/Boost}: +$X"** or **"Underwrote Boost: −$X (paid {n} covers)"** | "Epoch {Mon D h:mm PM CST} → {Mon D}" · "Realized after payouts and rent share · {n} pools · {k} touches paid" | `PUBLIC BETA · DEVNET · TEST mUSDC · REALIZED`. **Never** an APY, "yield %/yr", "guaranteed" or "risk-free" badge. A % is allowed only as "+0.8% this epoch", with the period printed next to it. |
| E. Profile (optional, for SOCIAL_SPEC) | `/u/<wallet>` | "{name or 7xKp…9fQ2}: covered {n} times, paid {m}" | "Saved by Airbag ${S} · {streak}-day safety streak" | `PUBLIC BETA · DEVNET · TEST mUSDC` |

**Losses, shown with taste:**
- Card B *is* the loss card: the premium was paid and nothing paid out. It's framed as the product working ("Position survived") with the premium shown plainly. It never says "lost $P".
- An LP loss shows the minus sign and why ("paid 3 covers").
- There is no "rekt" styling, no red headline and no "LOSS" stamp.
- The colours are emerald for money received, ink for premiums, and orange for the brand stamp only.

**No fake wins:**
- A card renders only from a record (§4).
- Sandbox cards always carry `SANDBOX · SIMULATED WICK` and can't be issued as card A with `ON-CHAIN`.
- A touched pool where the wallet held no YES has no card.
- Amounts are what the chain says the wallet received or would receive, never typed in.

## 2. Formats and routes
- **Landscape 1200×675** (X `summary_large_image`, also the 1200×630 OG-safe area: keep content inside a 1200×630 centre band). **Portrait 1080×1350** for X/IG mobile posts and downloads.
- `GET /api/og/card/{id}?f=l|p`:
  - `next/og` ImageResponse, Node runtime, fonts via `ogFonts()`;
  - reuses the canvas drawing as a JSX layout (port `drawShareCard`/`drawReplayCard` to the satori layout in `src/lib/server/og.tsx`, one layout per card kind);
  - `cache-control: public, max-age=31536000, immutable` (a snapshot never changes);
  - 404 → `siteCard()`.
- `POST /api/share`:
  - Body: `{ kind: "payout"|"safe"|"replay"|"lp"|"profile", ref, wallet, opts: { showName, hideAmounts }, sig }`.
  - `ref` is a pool PDA for A/B, a replay request id for C, an epoch id for D.
  - `sig` is the wallet's `signMessage` over `airbag-share:{kind}:{ref}:{wallet}:{ts}` (burners sign silently; Solflare prompts once). The server rejects a `ts` older than 5 min.
  - The server **reads the record itself** (below), builds `CardData`, stores an immutable snapshot `{id, kind, data, sources[], createdAt, wallet}`, and returns `{ id, url: "/s/{id}", imageL, imageP }`. The id is the first 10 base58 characters of sha256(snapshot).
  - Rate limit: 10 per wallet per hour, 200 per IP per day.
- `GET /s/{id}`: a light page showing the card, "What is this?" (2 lines), **[Get covered]**, and "Verify" (expands the `sources[]` list with Solscan links).
  - `generateMetadata`: `og:image` = `/api/og/card/{id}?f=l`, `twitter:card=summary_large_image`, title "Airbag paid $X at the touch · Airbag for Phoenix (Public Beta · Devnet)".
  - `robots: noindex` until SEARCH_INDEXING flips. Allow `Twitterbot` in `robots.ts` now so X previews render (FINAL_SWEEP P2-5).
- Storage: the keeper store `shares.json` (archived like the main store; FIX-6), or Vercel KV if it's already wired. Max 20k snapshots, LRU archive.

## 3. Where the share buttons go (no clutter)
- **Policy card after a touch:** the existing Download / Post to X → now **Share result** opens a sheet with the landscape/portrait toggle, "Show my name" (only if a SOCIAL profile name exists), "Hide amounts", **[Post to X]**, **[Download]** and **[Copy link]**.
- **Policy card after expiry untouched:** a small "Share: covered and safe" link (not a big button).
- **Replay result:** the existing card button now goes through `/api/share`.
- **/earn:** after an epoch closes, the position row gets "Share epoch result".
- **Profile** (SOCIAL_SPEC): "Share profile".
- **Post text** (prefilled, editable on X):
  - A: "Airbag paid me $X at the touch on my {lev}x {SYM} {side}. Devnet beta, test money. {url}"
  - B: "Covered my {lev}x {SYM} {side} for {window}. Liq line never touched: position survived. {url}"
  - C: "Phoenix liquidated me {n}× in {span}. Airbag would have saved $X (modelled). {url}"
  - D: "Underwrote Airbag's {tranche} book {period}: {+/−}$X realized. Devnet, test money. {url}"
  - No hashtags spam and no tags.

## 4. Privacy and anti-spoof (the rules)
1. **Opt-in per share.** Nothing is posted or made public until the wallet owner taps Share and signs. There are no auto-shares and no public gallery.
2. **Wallet shortened** to `7xKp…9fQ2` on every card and page. A display name shows only if the owner set one (SOCIAL_SPEC) *and* ticks "Show my name". "Hide amounts" replaces $ figures with ratios ("paid 6.2× premium", "+0.8% this epoch").
3. **Server-verified data only.**
   - A/B: the pool from keeper state or `lookupPool`, the wallet's YES/NO balances and buy/claim txs read from chain, and the touch from the keeper's recorded touch event (price, time, memo sig).
   - C: Replay's own server-side model run (`/api/replay`), keyed by its request id, with the inputs stored.
   - D: `keeper/yield/ledger.ts` epoch rows for that wallet.
   - `sources[]` lists every tx signature used.
4. **Kill the URL-amount path:** `/api/og/payout` ignores `payout`/`cost`/`lev` (keep the params accepted for old links, but don't draw them). It draws pool facts plus "See the policy" only. Old `/cover/<pda>?payout=…` previews then show the pool, not a sharer-claimed number. Add a test.
5. **Sandbox and test wallets:** cards render with the SANDBOX badge. Test wallets in `keeper/test-wallets.ts` get a `TEST WALLET` badge (we use them for the video, honestly labelled).
6. **Deletion:** `DELETE /api/share/{id}` with a signature from the same wallet hides the snapshot (404 → site card). X caches previews for about 7 days. Say that in the sheet.

## 5. Tests
- **Unit (`tests/share-card.test.ts`):**
  - each `CardData` builder from fixture records (touched/claimed, expired untouched, sandbox, replay, LP +/−);
  - the headline, badge and post-text strings exactly;
  - "Hide amounts" removes every `$`;
  - card B text never contains "lost";
  - card D never matches `/APY|per year|guarantee|risk-free/i`.
- **Anti-spoof:**
  - `POST /api/share` with a wallet that holds no YES in the pool → 403;
  - a bad or old signature → 401;
  - a sandbox pool → card has `SANDBOX`;
  - `/api/og/payout?market=<real>&payout=499` → the image has no "$499" (render to PNG, OCR-free check: the snapshot JSON has no payout field);
  - an id collision is impossible (hash of content).
- **API:**
  - `/api/og/card/{id}?f=l` → 200 `image/png` 1200×675 (read the IHDR bytes);
  - `?f=p` → 1080×1350;
  - an unknown id → site card;
  - caching headers.
- **Playwright (desktop + phone):**
  - touch fixture → Share sheet → the format toggle switches preview size → Copy link → open `/s/{id}`;
  - meta `og:image`, `twitter:card` present;
  - the badge row is visible;
  - the "Verify" list has Solscan links;
  - phone: the sheet is a bottom sheet, no overflow at 390 px, 44 px tap targets;
  - axe clean.
- **Visual snapshot** of each card kind (Playwright `toHaveScreenshot` on `/api/og/card/fixture-*`).

## 6. Paste-ready Claude session block

```
SESSION S — Share cards (site + keeper read paths). Spec: docs/SHARE_CARD_SPEC.md.
Ground rules: one branch; merge on green (typecheck, lint, vitest, playwright desktop+phone); card data only from
server-verified records; no amounts from URLs; every card carries PUBLIC BETA · DEVNET · TEST mUSDC (+ MODELLED for
Replay, SANDBOX for :D pools); never APY. Flag SHARE_V2 (default on once green; old ShareCard stays as fallback).

1. P0 small fix first: /api/og/payout ignores payout/cost/lev (draw pool facts only) + test.
2. src/lib/share/records.ts: buildCardData(kind, ref, wallet) from keeper state/lookupPool + chain balances/txs
   (A paid out, B covered-and-safe), /api/replay stored run (C), keeper/yield/ledger epoch rows (D); returns
   {data, sources[]} or a typed refusal (no-position, sandbox→badge, not-settled).
3. POST /api/share (signMessage "airbag-share:{kind}:{ref}:{wallet}:{ts}", ≤5 min, 10/h/wallet, 200/day/IP) →
   immutable snapshot (id = base58(sha256)[0..10]) in keeper store shares.json (archive like FIX-6); DELETE with sig.
4. GET /api/og/card/[id]?f=l|p: next/og layouts per kind in src/lib/server/og.tsx (port the receipt; 1200×675 with
   content in the 1200×630 band, and 1080×1350), immutable cache; unknown → siteCard().
5. /s/[id] page + generateMetadata (summary_large_image), Verify list, Get covered CTA, noindex until indexing flips;
   robots.ts allows Twitterbot now.
6. UI: Share sheet (format toggle, Show my name, Hide amounts, Post to X / Download / Copy link) on the touched
   policy card; "Share: covered and safe" link on expired-untouched; Replay card via /api/share; "Share epoch result"
   on /earn. Post texts exactly as spec §3.
7. Tests: spec §5 (unit, anti-spoof, API sizes via PNG IHDR, Playwright desktop+phone, axe, visual snapshots).
```
