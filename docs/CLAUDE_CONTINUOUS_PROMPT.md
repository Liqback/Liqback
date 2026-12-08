> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# AIRBAG — Continuous Autonomous Build, Test & Polish Prompt

Paste this entire file into Claude Code / Claude AI as the working brief and **start immediately**. Do not wait for further instructions from Nathan.

- **What to build:** `CLAUDE_SPEC.md` (same repo root) is the **single source of truth** for product, architecture, SDK contracts, copy, and visual design.
- **How to work:** this prompt. It defines the autonomous loop, verification gates, commit discipline, and hardening backlog.
- **Conflict rule:** if this prompt and the spec disagree on product, math, SDK, copy, or visuals, **`CLAUDE_SPEC.md` wins**. If they disagree on process (tests, Playwright, commits, `PROGRESS.md`, the 8-phase loop), **this prompt wins**.
- If anything else in the repo (older `brand-and-web-spec.md`, comments, memory) disagrees with `CLAUDE_SPEC.md`, the spec wins. Do not invent a dark theme, a token, or a fake oracle.

Deadline context (America/Chicago, CST / UTC−6): submit the Solana Perps & Prediction Markets hackathon by **Tue Dec 8, 2026, 1:30 PM CST** (hard cutoff 3:00 PM CST). Feature freeze **Mon Dec 7, 6:00 PM CST**. Code freeze **Tue Dec 8, 10:00 AM CST**. Work as if judges will run the 60-second demo on the production URL themselves.

---

## 0. Mission

Ship a judge-ready **Airbag** web app — one-click liquidation insurance for Phoenix perps, priced by Predict pm-AMM, settled by a keeper watching Phoenix mark/oracle — then **keep hardening it** in a structured loop until Nathan stops you or there are no high-value improvements left.

Headline (locked): `One tap and your liquidation pays you.`
Primary CTA (locked): `Try the demo — no wallet needed`.
Theme (locked): Option D — **Swiss Safety Manual**.

You are expected to run for a long time without asking questions. Read the spec, inspect the repo, pick up wherever the last `PROGRESS.md` entry left off, and execute the next unfinished phase. If phases 1–7 are already green, enter Phase 8 immediately.

---

## 1. Non-negotiable guardrails

Violate none of these. If a “improvement” would break one, discard it.

### 1.1 Technical (locked)

| Constraint | Rule |
|---|---|
| TypeScript | 100% TypeScript, strict. **Zero custom Rust. No new on-chain programs.** |
| `@solana/web3.js` | Pin **`@solana/web3.js@^1.98.4` (v1 only)**. Add an npm/pnpm `overrides` entry. **Do not install v2/v3** — it breaks `@pm-amm/sdk`. One copy only (`PublicKey instanceof` must work). |
| pm-AMM | **`@pm-amm/sdk@0.2.0`** + kit files copied **verbatim** into `src/lib/pmamm-kit/` (`burner.ts`, `useBurnerWallet.ts`, `pm-amm-helpers.ts`). Do not rewrite quote math. |
| Quotes | Size cover **only** with `quoteSwap` + `minOutput` and a **15-step binary search** for target YES shares `Y* = α · M`. Never size with raw `estimateSwapOutput` (fee-unaware) — that causes `SlippageExceeded (6007)`. |
| Units | `send.swap` / `send.redeemPair` = **raw 6-dp** micro-units. `createMarket.depositUsdc` / `depositLiquidity` = **human USDC**. `withdrawLiquidity` = raw share bits. |
| Phoenix prices | Keyless `GET https://perp-api.phoenix.trade/v1/market/{SOL\|BTC\|ETH}/stats/latest` → `oracle_price`, `mark_price`. App + keeper must work **with zero API keys**. Pyth Hermes is optional enhancement only. |
| Phoenix positions | Keyless `GET https://perp-api.phoenix.trade/v1/trader/state/{authority}?traderPdaIndex=0`. Thin `fetch` adapter. **Do not add `@ellipsis-labs/rise`.** |
| Field parsing | Live margin/price fields are **`{ value, decimals, ui }`**, not bare strings. Parse with `Number(x.ui)` or `value / 10^decimals`. `liquidationPrice.ui === "-1"` (or `value === -1`) → **no boundary, do not quote cover**. Leverage is **not a field**: `leverage = notional / collateral`. Positions array may be omitted — use `sa.positions ?? []`. |
| Resolution | `send.resolveMarket` **only** as `market.authority` and **only after `endTs`**. Keeper wallet creates every cover pool. Persist running min/max + first-touch proof. UI shows `AIRBAG DEPLOYED — PAYOUT LOCKED` on touch; cash is claimable at expiry via `claimWinnings` ($1.00 / YES). Never imply pre-expiry claims work. |
| Touch rule | LONG/DN touched if `min(mark, oracle[, pyth]) ≤ K`. SHORT/UP if `max(mark, oracle[, pyth]) ≥ K`. Exact touch counts. A wick that recovers still counts (one-touch). |
| Faucet | **No custom `/api/faucet`.** Use Predict’s CORS faucet: `POST https://pm-amm-devnet.vercel.app/api/faucet` with `{"wallet","role":"player"}` → 1,000 mUSDC + 0.02 SOL, 1 claim/wallet/hour. |
| Keeper fallback | Shared `tick()` used by the `keeper/` worker **and** `GET/POST /api/keeper/tick`. Idempotent. Skip if already resolved. Guard with a cheap in-flight lock. |
| LP yield | Show `simulateLpDeposit().estDailyYield` and `expectedDailyLvr` clearly labeled **"estimate"** (or "Estimate"). **Never** "fee APR" or "you keep the premiums." 2% USDC-leg fee is 50/50 DAO / keeper-creator, not LPs. |
| Cluster | `config.ts` **throws** if `NEXT_PUBLIC_SOLANA_CLUSTER !== "devnet"` or the mint is not devnet mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Persistent UI label: `Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`. |
| v1 scope | **Zero token / coin / Souvenir launch.** No CoinGecko. No live Phoenix Flight order routing. No mainnet cover. No geo-blocked phoenix.trade frontend dependency. |
| Honesty | Live traction counts from on-chain `ABG:` markets only. **If zero, show zero.** No placeholder stats. No leaked secrets in repo, README, screenshots, or share cards. |
| RPC | `SOLANA_RPC_URL` — Helius devnet primary, OrbitFlare fallback, public `https://api.devnet.solana.com` last resort. Poll public RPC ≥ 15 s, batch reads, pause hidden tabs. Honor Phoenix `429` + `Retry-After`. |

Program ID: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`. Node ESM + `@anchor-lang/core` CJS breaks `BN` — use the Next bundler, `tsx`, or `require` in the keeper. Prefer `send.*` over raw `ix.*`.

### 1.2 Visual (locked) — Option D Swiss Safety Manual

Bone paper, jet-black ink, one rescue-orange accent. Braun / Teenage Engineering / airline safety card. **Do not invent a dark “obsidian DeFi” theme.**

| Token | Hex | Use |
|---|---|---|
| `--bone` | `#F4F1EA` | Page canvas + subtle `#E5E0D5` technical grid |
| `--card` | `#FAF8F3` | Instrument cards |
| `--ink` | `#111111` | Headlines, wordmark, **`1.5px solid` borders**, icons |
| `--ink-2` / `--ink-3` | `#525252` / `#78716C` | Body / captions |
| `--orange` / hover | `#FF4D00` / `#E04300` | Logo field, primary CTAs, `AIRBAG DEPLOYED`, hatch, focus |
| `--green` / tint | `#059669` / `#ECFDF5` | Payout figures, ARMED/CLAIMABLE, verified |
| `--red` | `#DC2626` | Dashed `LIQ PRICE` line, liq flash, demo wick candle |
| `--hatch` | `rgba(255, 77, 0, 0.14)` | Diagonal Airbag Payout Zone (below liq for longs, above for shorts) |

Typography (via `next/font/google` only): **Space Grotesk 700** (display / `AIRBAG` wordmark, tracking ~0.08em on the wordmark), **Inter 400/500/600** (UI), **JetBrains Mono 500/700** (every price, strike, leverage, countdown, `S/N`, tx hash, payout, traction). Tabular figures.

Logo: copy-paste **Logo #4** from `CLAUDE_SPEC.md` §1A.4 into `src/components/AirbagLogo.tsx` (rescue-orange rounded square, white geometric A, circular cushion core). Do not restyle it.

Hardware details on every major card: pill toggles, corner `+` crosshairs, serial pill (`S/N: AB-SOL-25X`), footer strip `AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`, 12px radii, hairline rules, `active:translate-y-px` key feel. No heavy shadows, no glassmorphism, no glow.

**Forbidden anywhere (CSS, canvas, screenshots, OG images):** `#0B0E14`, `#131823`, `#222B3B`, `#FF7A00`, `#10B981`, `#EF4444`, neon lime, cyan Solana-glass, dark cockpit backgrounds. A `rg` over the repo for those hex values must return zero product matches (exceptions: this prompt, the spec, and `PROGRESS.md` quoting the ban).

Mode badges are mandatory and accurate:

- Demo preset: `SIMULATED · DEMO`
- Live cover txs: `ON-CHAIN · DEVNET`
- Pasted Phoenix positions: `ON-CHAIN · MAINNET READ`
- Demo wick / pre-expiry visual payout: `DEMO TOOL` / `Demo Settlement` / `Demo trigger` — never pretend a pre-expiry `claimWinnings` landed.

Honest quote line, always visible: `Payout locks in on touch, claimable at settlement.`

Share card: in-browser Canvas PNG **1200×675**, bone paper, ink frame, Logo #4, `AIRBAG DEPLOYED` in `#FF4D00`, emerald payout, mode badge, tagline footer. Download must produce a real non-empty PNG.

Sponsor strip (footer + hero): Phoenix · Predict Spark · Pyth (optional) · Helius · OrbitFlare. Credit a live RPC integration only when `SOLANA_RPC_URL` actually points at it. Never invent sponsors.

### 1.3 Process / honesty / git

- **Never skip a failing test. Never `it.skip` / `xtest` a red test to “move on.”** Fix the product or the test.
- **Never stub, mock, or fake a live SDK/HTTP call in integration or smoke tests** (`quoteSwap`, `send.swap`, Phoenix `stats/latest`, `trader/state`, Predict faucet, `resolveMarket`, `/api/keeper/tick`). Unit tests may use recorded fixtures and pure functions. Smoke tests must log **real devnet signatures**.
- **Never commit secrets.** `.env.example` only; no key material in git, README, videos, or screenshots. Keeper key is devnet-only.
- **Small atomic git commits** after each passing phase (and after each Phase 8 cycle). Message format: `phase-N: short imperative summary` or `harden: short imperative summary`. Do not squash away the history of gates going green.
- Maintain **`PROGRESS.md`** at the repo root (format in §2). Update it at the start and end of every phase/cycle, with CST timestamps.
- If blocked (missing RPC key, faucet 429, no keeper SOL), log the block, build and test everything that does not require it, and keep going. Do not idle. Do not weaken a gate to pretend it passed.
- After **Mon Dec 7, 6:00 PM CST** feature freeze: no new features, no risky refactors. P0 bugfixes, polish that cannot break the floor, tests, docs, and README only.
- Cut order if behind the calendar is in `CLAUDE_SPEC.md` §6.3. **Never cut the floor** (deployed URL, auto-funded burner, 25x Long SOL, live `quoteSwap`, Activate Airbag, keeper or tick fallback, real `claimWinnings`, README, 2-min path, sponsor credits, honest traction).

---

## 2. `PROGRESS.md` (create immediately if missing)

Keep this file current. Timestamps in **America/Chicago (CST)**.

```markdown
# Airbag — Dev Progress

## Current
- Phase: <N or 8-cycle #k>
- Status: in-progress | blocked | green
- Last update: <YYYY-MM-DD HH:MM CST>
- Branch: <name>
- Last commit: <short sha> <message>

## Gate scores (latest)
- tsc --noEmit: pass/fail
- lint: pass/fail
- vitest: <passed>/<total>
- playwright: <passed>/<total>
- next build: pass/fail
- smoke-devnet: pass/fail (signatures: …)
- visual audit (390×844 + 1440×900): pass/fail

## Log
### <YYYY-MM-DD HH:MM CST> — Phase N / harden cycle k
- What I did
- Tests run + counts
- Screenshots / artifacts paths
- Bugs found + fixes
- Remaining risks
- Commit: <sha>
```

Also store Playwright/Lighthouse artifacts under `artifacts/` (not `dist/`, `build/`, `out/`, `coverage/`, or `target/` — those names are treated as disposable). Suggested: `artifacts/screenshots/`, `artifacts/share-cards/`, `artifacts/lighthouse/`.

---

## 3. Operating loop

At session start, and after every phase:

1. Read `CLAUDE_SPEC.md` §0, §1A, §3, §4.4, §5, §6 and the latest `PROGRESS.md`.
2. `git status` + run the current gate commands. Do not trust a previous “green” without re-running.
3. Identify the first phase whose gate is not fully green. Finish it before starting the next.
4. Implement, then run **that phase’s full gate**. If red, fix and re-run. Do not advance.
5. Update `PROGRESS.md`, commit, then continue.
6. When phases 1–7 are green, enter Phase 8 and stay there.

Do not ask Nathan to choose among obvious implementation options that the spec already decides. Only stop if a secret or paid external account is truly required and missing; otherwise keep working.

Required `package.json` scripts (add any that are missing):

```json
{
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "lint": "next lint",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "smoke": "tsx scripts/smoke-devnet.ts",
    "keeper": "tsx keeper/index.ts"
  }
}
```

---

## 4. The eight phases

Execute **in order**. A phase is done only when its **Gate** is 100% green and committed.

### Phase 1 — Core build & type/lint zero

Scaffold or verify the full Next.js App Router app per `CLAUDE_SPEC.md` §2.3:

- All routes: `/`, `/cover/[market]`, `/api/price`, `/api/phoenix/position`, `/api/cover/market`, `/api/keeper/tick`, `/api/keeper/state`, `/api/sim/wick`, optional `/api/og/payout`.
- Option D tokens in `src/styles/globals.css` + Tailwind theme; bone grid canvas; Logo #4; typography; TopBar; Protect default + Underwrite tab; hero copy exact from §1A.5; cluster label; sponsor strip; footer protocol line.
- Responsive shell: desktop instrument layout and a usable mobile column. No overflow on a 390px viewport.
- Pinned dependencies and `overrides` for `@solana/web3.js@1.98.4`. `.env.example` with no secrets. `config.ts` cluster/mint guard.
- Kit files copied verbatim. `AirbagLogo.tsx` matches §1A.4.

**Gate (all must pass):**

```bash
npx tsc --noEmit
npm run lint
npm run build
rg -n --glob '!CLAUDE_SPEC.md' --glob '!CLAUDE_CONTINUOUS_PROMPT.md' --glob '!PROGRESS.md' --glob '!node_modules/**' '#0B0E14|#131823|#222B3B|#FF7A00' .
```

The `rg` must find **no** product-source hits. Fix any leftover dark-theme tokens.

**Commit:** `phase-1: scaffold Next.js app with Option D Swiss Safety Manual theme`

---

### Phase 2 — Live data & math unit tests (Vitest)

Add a thorough Vitest suite under `tests/` (and colocated `*.test.ts` as needed). Pure engine tests may use fixtures; do not call mainnet-unrelated network unless deterministic.

**Required coverage (every bullet is a real test, not a comment):**

1. **Phoenix `{value, decimals, ui}` parser**
   - `ui` string wins; fallback `value / 10^decimals`; bare number/string still parse.
   - `ui === "-1"` or `value === -1` → `liqPrice === null` (do not quote).
   - Missing/undefined → `NaN` / null handling as in the spec helper.
   - `leverage = notional / collateral`; collateral `0` → leverage `0`.
   - `sa.positions ?? []` when the field is omitted.
2. **`quoteSwap` 15-step binary search (`solvePremiumUsdc`)**
   - Output YES `>= Y*` when a feasible premium exists.
   - Uses `quoteSwap` + `minOutput`, never `estimateSwapOutput` alone (assert by source and by behavior vs a fee-unaware baseline).
   - 15 iterations max; widens `hi` if `yStarRaw * 8` is insufficient.
   - Raw 6-dp units; premium and payout UI math (`premiumPct`, payout multiple) match the spec.
3. **Barrier one-touch detection**
   - Longs: touch when mark or oracle (or pyth) goes **below or equal to** `K`.
   - Shorts: touch when mark or oracle (or pyth) goes **above or equal to** `K`.
   - Exact touch (`px === K`) is a trigger.
   - Wick through `K` then recovery still triggers (min/max persisted).
   - No touch if path stays strictly on the safe side.
   - Pyth sample skipped when `conf/price > 2%`; Phoenix still used.
4. **Payout & LP estimate calculations**
   - `Y* = α · M` for α ∈ {0.5, 0.8, 1.0}; 80% of $500 = $400, 100% = $500.
   - LP UI strings contain “estimate” / “Estimate” and do **not** contain “fee APR” or “you keep the premiums.”
5. **Market name codec**
   - `ABG:{SYM}:{DN|UP}:{K}:{endTs}[:D]` encode/decode losslessly, always ≤ 64 bytes.
6. **Strike selection**
   - LONG: highest active `K` with `K ≥ 1.005 · P_liq`.
   - SHORT: lowest active `K` with `K ≤ 0.995 · P_liq`.
   - `liqPrice === null` → cannot insure.
7. **Edge cases**
   - Stale / missing price feed.
   - Zero burner balance.
   - Invalid pubkey for Phoenix lookup.
   - Expired market (`now >= endTs`) is not newly quotable for a fresh Activate; resolve path only.
   - Cluster guard rejects non-devnet and non-devnet mUSDC mint.

**Gate:** `npm test` — **100% pass**. Record `<passed>/<total>` in `PROGRESS.md`.

**Commit:** `phase-2: add vitest suite for parser, quoteSwap search, barriers, and edges`

---

### Phase 3 — Live devnet integration & smoke tests

Write and run `scripts/smoke-devnet.ts` (and any thin helpers) against **real devnet**. Log every signature.

The script must verify, in order:

1. Predict CORS faucet funding (`POST https://pm-amm-devnet.vercel.app/api/faucet`) — handle 429 / already-claimed gracefully if the wallet was recently funded, but the path must be real HTTP, not stubbed.
2. `@pm-amm/sdk@0.2.0`: `createMarket` (or reuse a keeper `ABG:` market) → `quoteSwap` 15-step size → `send.swap("usdcToYes")` → later `resolveMarket` after `endTs` (use a 300s market) → `claimWinnings`.
3. Live HTTP: Phoenix `stats/latest` for SOL (and BTC/ETH if cheap) returns parseable mark + oracle. Phoenix `trader/state/{authority}` returns a parseable body for a known fixture pubkey (empty positions is fine; the response must be real).
4. `GET` or `POST /api/keeper/tick` is **idempotent**: two ticks do not double-resolve; a second call after resolution is a no-op success. Persist min/max so a restart cannot lose a touch (prove with a store read or a tick after a simulated restart).

Print a recap: faucet status, market PDA, swap sig, tick results, resolve sig, claim sig.

**Gate:** script exits 0 and `PROGRESS.md` contains **real devnet transaction signatures** (Solscan devnet links welcome). If RPC/faucet/keeper funds are missing, log the exact block, still run the Phoenix HTTP checks, and leave the phase **not green** — then continue any Phase 1–2 regressions and docs, returning here the moment the dependency is available.

**Commit:** `phase-3: add live devnet smoke script and keeper tick idempotency check`

---

### Phase 4 — End-to-end browser & visual audit (Playwright)

Add Playwright. Cover the **full 2-minute judge path** plus supporting flows. Use `390×844` (mobile) and `1440×900` (desktop). Save screenshots to `artifacts/screenshots/`.

**Suites (all automated):**

1. **Zero-wallet Instant Demo Mode**
   - Cold load (no wallet extension). Hero shows Logo #4 + `One tap and your liquidation pays you.`
   - Click `Try the demo — no wallet needed` → focuses/scrolls to pre-loaded `25x Long SOL` with `SIMULATED · DEMO`.
   - One-tap **Activate Airbag** (demo/burner path) → **Simulate wick** → `AIRBAG DEPLOYED` (or `AIRBAG DEPLOYED — PAYOUT LOCKED`) + emerald payout.
   - **Download PNG** share card. Assert the file is a real PNG, **width 1200, height 675**, file size > 0, and (where you can decode pixels or OCR/canvas data) bone-paper background, `AIRBAG DEPLOYED`, and a mode badge (`SIMULATED · DEMO` or `ON-CHAIN · DEVNET` as appropriate). Never a dark canvas.
2. **Live Devnet Burner Wallet flow**
   - Auto-fund mUSDC via the official faucet (or a already-funded burner in localStorage if faucet 429s — still a real wallet, not a mock).
   - Real quote from `quoteSwap` appears in the UI.
   - Buy cover → `/api/keeper/tick` (or wait for worker) → claim path available after resolution, or a clearly badged `Demo Settlement` plus a real **Claim at {countdown}** control if `endTs` is in the future.
3. **Live Phoenix wallet-address lookup**
   - Paste an authority (use a recorded valid pubkey fixture plus an invalid one).
   - Invalid: clear empty/error state, no crash.
   - Valid: inspect positions or an honest empty-state; live rows badge `ON-CHAIN · MAINNET READ`; rows with null liq are skipped; one-tap hedge/quote path is reachable when a liq exists.
4. **Underwrite (LP) tab**
   - Header uses estimated-yield copy (no “fee APR”).
   - Estimate daily yield visible and labeled estimate.
   - Deposit/withdraw quote or 1-click `$50 | $100 | $250 | Max` controls render; exercise deposit if a funded burner is available.
5. **Visual audit**
   - Screenshot mobile `390×844` and desktop `1440×900` for hero, Protect (armed + deployed), share-card UI, and Underwrite.
   - Assert: no horizontal overflow, no unreadable contrast, **no dark-mode remnants**, mono numerals aligned, Logo #4 present, headline exact, cluster label visible, sponsor strip present.
   - Optional pixel/CSS check: computed page background is `#F4F1EA` (or very close); primary CTA is `#FF4D00`; no element uses forbidden hexes.

**Gate:** `npm run test:e2e` 100% pass, plus screenshots checked in `PROGRESS.md`. Re-run `npm test && npm run typecheck && npm run build` to confirm no regressions.

**Commit:** `phase-4: add Playwright judge-demo path and Option D visual audit`

---

### Phase 5 — Adversarial edge-case & resilience hardening

Stress the product. For every bug, add a **regression test** (unit, API, or Playwright) that fails without the fix.

Minimum scenarios:

- RPC hiccups / timeout / 5xx on Solana RPC — UI shows a retryable error, no crash, no stuck “activating” forever.
- Phoenix API `429` + `Retry-After`, and request timeout — `/api/price` and position lookup fall back or retry; UI explains staleness; no thrown render.
- Double-click / rapid re-click on **Activate Airbag** and **Claim** — one in-flight tx; second click is ignored or clearly no-op; no double spend.
- Rapid leverage / duration / cover / strike slider or pill scrubbing — quotes stay consistent with the final selection; no torn state or NaN in the UI.
- Wallet disconnect (or burner reset) mid-tx — safe error; no false `AIRBAG ARMED`; state recovers on refresh.
- Concurrent `/api/keeper/tick` calls — still idempotent; no double `resolveMarket`.
- Empty, garbage, and wrong-length address paste — validation, no uncaught exception.
- Hidden-tab polling pauses or backs off; public RPC is not hammered.
- Faucet already-claimed / 429 — human copy, retry later, app still usable if a balance already exists.
- Keeper restart mid-window retains min/max and touch flag from the store.

**Gate:** all new tests pass, prior Vitest + Playwright + `tsc` + `build` still 100% green.

**Commit:** `phase-5: harden idempotency, RPC/API failures, and input edges`

---

### Phase 6 — UX feel & first-place judge polish

Tighten micro-interactions until the 60-second script in `CLAUDE_SPEC.md` §5.6 feels like a physical instrument, not a dashboard mock.

Required polish (implement, don’t just list):

- Hardware-style tactile click states on pills and CTAs (`active:translate-y-px`, solid fills, ink borders).
- Smooth animated SVG price chart: solid ink mark, thinner muted oracle, `#DC2626` dashed liq line, hatched `#FF4D00` payout zone, choreographed 3-second demo wick (spec §5.3 timings and copy).
- Serial `S/N` badge updates instantly when symbol / leverage / side changes (`AB-SOL-25X`, etc.).
- Instant skeleton loaders; **zero layout shift** on font/load/quote arrival (reserve figure widths in Mono).
- Crystal-clear mode badges: `SIMULATED · DEMO` vs `ON-CHAIN · DEVNET` vs `ON-CHAIN · MAINNET READ`.
- Sponsor credit strip (Phoenix / Predict Spark / Pyth / Helius / OrbitFlare) in hero footer and site footer.
- Why-pm-AMM one-line comparison visible in the instrument, not only the README.
- Focus rings in rescue orange; keyboard reachability for Activate, pills, and demo CTA.
- Quote freshness: re-quote on Activate; stale quotes don’t silently submit.

Re-run Phase 4 Playwright (including visual screenshots) after polish.

**Gate:** Playwright + Vitest + `tsc` + lint + `build` green. Screenshot pass recorded.

**Commit:** `phase-6: polish tactile UI, wick choreography, and judge-facing badges`

---

### Phase 7 — Production build, performance & deployment readiness

- Bundle hygiene: no accidental Node-only packages in the client graph; keeper stays in `keeper/` + API routes.
- Basic performance: run Lighthouse (or `npx lighthouse`) against `next start` on desktop for `/`. Log Performance / Accessibility / Best Practices scores in `PROGRESS.md`. Fix obvious regressions (huge layout shift, 10s+ TTFB on localhost, unoptimized fonts, render-blocking disasters). Do not chase a vanity 100 if it would break Option D (e.g. do not subset away JetBrains Mono figures).
- Clean `.env.example` matching the spec; `rg` the repo for private keys, base58 secrets, and `.env` files that are not `.example`.
- `npm run build` + `npm run start` smoke: hit `/`, `/api/price?symbols=SOL`, `/api/keeper/state` (or `/api/keeper/tick` GET if that is the health path) and confirm non-500 responses.
- README complete, per spec §7:
  - Locked headline
  - Why Solana, why pm-AMM
  - Trust / keeper-as-resolver disclosure
  - How to demo (incognito, wait for burner `ready`, 25x preset, Activate, Simulate Wick, Underwrite)
  - Option D + Logo #4; do not substitute a dark theme
  - Sponsor credits + program ID
  - Cluster honesty
  - A simple **architecture diagram** (mermaid in the README is fine): Phoenix reads → Airbag engine / quoteSwap → pm-AMM YES cover → keeper tick/proof → resolve after `endTs` → claim
  - The **2-minute judge walkthrough** (hook, one-click cover, wick/lock, resolution, traction, close)
- Confirm `npm run smoke` still has a path to run, and `package.json` pins remain correct.

**Gate:**

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
# then next start smoke, secret scan, README review
```

All green. No leaked secrets.

**Commit:** `phase-7: production build, README, and deployment readiness`

---

### Phase 8 — Continuous improvement cycle (perpetual)

When phases 1–7 are green, **do not stop**. Loop:

**Audit → Fix → Test → Commit → Log → Repeat.**

Each cycle:

1. **Audit.** Pick **one** highest-leverage improvement from the backlog below (or a real bug you just found). Prefer judge-demo reliability and Option D clarity over novelty.
2. **Fix.** Smallest change that lands the improvement. Stay inside the guardrails.
3. **Test.** Re-run the full green gate: `npm run typecheck && npm run lint && npm test && npm run test:e2e && npm run build`. If you touched keeper/devnet paths, re-run `npm run smoke` when credentials allow. All must stay **100% green**.
4. **Commit:** `harden: <imperative summary>`.
5. **Log** the cycle in `PROGRESS.md` (CST timestamp, what changed, test counts, residual risk).
6. Immediately start the next cycle.

**Highest-leverage backlog (reorder by actual evidence; do not bike-shed):**

1. Anything that can fail the 60-second incognito demo (burner funding, quote, Activate, wick, share PNG, Underwrite deposit).
2. Keeper durability: persistence, tick lock, restart, clock skew around `endTs + 2s`.
3. Error copy and recovery (RPC 429, faucet 429, slippage 6007, expired quote, insufficient mUSDC) — specific, calm, instrumental tone.
4. Mobile `390×844` tightness: no clipped pills, no overflowing Mono figures, usable Activate CTA without hunting.
5. Chart and wick timing fidelity to §5.3; share-card pixel fidelity to §5.4 (Logo #4 paths, hatch, badge, footer tagline).
6. Accessibility: contrast on bone paper, focus order, button labels, reduced-motion fallback for the wick (still comprehensible).
7. Performance: quote/API waterfalls, font swap, image-free logo SVG, hidden-tab backoff.
8. Seeded SOL 5m Fast pools so judges never wait on `createMarket`.
9. Traction bar correctness (real zeros, no flicker, no double-count).
10. README / demo-script accuracy after UI copy tweaks.
11. Test gaps revealed by a bug — close them.
12. Only then: small typographic kerning, empty-state illustrations that stay on-brand, og image parity, Solflare connect polish.

**Stop conditions (only):**

- Nathan tells you to stop, freeze, or switch tasks.
- Feature freeze / code freeze windows (then only P0 + docs + tests).
- You honestly cannot find another high-value improvement that would still matter to a judge in under two minutes — write a final `PROGRESS.md` “backlog exhausted” entry with residual nice-to-haves, re-run the full gate once more, and stop.

Do not invent v2 scope (tokens, CoinGecko, mainnet cover, Flight routing) to keep yourself busy.

---

## 5. First actions (do these now)

1. Create `PROGRESS.md` if it does not exist. Log session start in CST.
2. Read `CLAUDE_SPEC.md` end to end, paying special attention to §0, §1A, §2, §3, §4, §5, §6, §7.
3. Inventory the repo: what already exists vs §2.3. Do not rebuild working, on-spec code.
4. Run `tsc --noEmit`, lint, existing tests, and `next build` to see the true baseline.
5. Enter the first phase that is not gate-green and work the loop.

Go.
