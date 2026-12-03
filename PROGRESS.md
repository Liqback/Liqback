# Airbag — Dev Progress

## Current
- Phase: 5
- Status: in-progress
- Last update: 2026-12-03 11:32 CST
- Branch: main
- Last commit: (see `git log -1`)

## Gate scores (latest)
- tsc --noEmit: pass
- lint: pass (0 warnings)
- vitest: 96/96
- playwright: 20/20 (desktop 1440×900 + mobile 390×844, real devnet, no mocks) — log `artifacts/e2e-latest.log`
- next build: pass
- smoke-devnet: GREEN 2026-12-03 11:19 CST (full log: `artifacts/smoke-latest.log`)
- visual audit (390×844 + 1440×900): pass — screenshots in `artifacts/screenshots/`

## Standing notes
- `CLAUDE_SPEC.md` and `CLAUDE_CONTINUOUS_PROMPT.md` live in Nathan's Downloads folder, not in this repo. They were read from there; nothing in the repo depends on them.
- **Deliberate deviation from spec §5.3 ("skip rows with `liqPrice === null`").** Nathan approved price-move cover on 2026-12-03 after live mainnet reads showed real Phoenix accounts are cross-margin with no usable liquidation price. Such rows are never offered *liquidation* cover (that pill is disabled); they can buy cover on a 1–8% price move instead. Recorded in the README under "Deviations from the build spec".
- Production: web https://airbag-seven.vercel.app (Vercel, manual CLI deploys), keeper https://airbag-keeper.fly.dev (Fly). RPC is the public devnet endpoint: no Helius / OrbitFlare URL has been provided, so neither is credited as a live integration.

## Log

### 2026-12-03 11:05 CST — Session start + Phase 1
- Read the continuous-build brief and re-read spec §0, §1A.5, §4.4, §5, §6, §7.
- Inventory: the app, keeper, API routes, OG images, share card, Underwrite tab, Dockerfile, Fly config and CI already exist and are deployed. No rebuild needed.
- Baseline before changes: tsc pass, vitest 64/64, build pass. No lint configured, no Playwright, no PROGRESS.md.
- Added ESLint 9 flat config (`next/core-web-vitals` + `next/typescript`), `lint` / `test:watch` / `test:e2e` scripts, lint step in CI. First run: 0 errors, 2 `exhaustive-deps` warnings in `ProtectView.tsx`, fixed by memoising `livePositions`.
- Forbidden-colour scan (`#0B0E14 #131823 #222B3B #FF7A00 #10B981 #EF4444`): zero hits outside this file.
- `@solana/web3.js`: single copy, 1.98.4, pinned by `overrides`.
- Tests run: tsc pass · lint pass · vitest 64/64 · build pass.
- Remaining risks: 390px overflow is asserted in Phase 4, not yet by a test.

### 2026-12-03 11:08 CST — Phase 2
- Audited the existing 64 tests against the brief's Phase 2 list and added `tests/gates.test.ts` (29 tests) for every missing bullet:
  - Phoenix parser: `ui` wins, `value === -1` → no boundary, missing field → NaN/null, zero collateral → leverage 0, omitted `positions`.
  - Premium search: 15 bisection steps, output ≥ Y*, upper bound widens on an expensive pool, `minOutput` at 1%, no `estimateSwapOutput` by source **and** by behaviour (a premium sized from the fee-unaware estimate under-delivers).
  - One-touch: exact touch, either-source rule for longs and shorts, wick-and-recover, restart keeps touch + min/max, strictly-safe path, Pyth conf > 2% skipped.
  - Payout `Y* = α·M` ($250 / $400 / $500), LP copy says "estimate" and never "fee APR" / "you keep the premiums", locked copy strings.
  - Edges: stale/missing price, zero or short balance, garbage addresses, expired market, cluster + mint guard.
- New pure module `src/lib/engine/guards.ts` (`isSolanaAddress`, `fundsBlocker`, `isStale`), now used by the cover hook and the Phoenix route. A malformed pasted address is rejected in the browser with a specific message and never sent.
- Bug found: `priceError` is computed in app context but no component shows it, so a dead price feed is silent. Queued for Phase 5.
- Tests run: vitest 93/93 · tsc pass · lint pass.
- README: recorded the price-move-cover deviation.

### 2026-12-03 11:20 CST — Phase 3
- Extended `scripts/smoke-devnet.ts`: live Phoenix HTTP checks (SOL/BTC/ETH stats + a real trader state through the parser), a live keeper tick before the wick, a simulated keeper restart mid-window, tick idempotency (concurrent + repeated + after restart + on-chain state), and the hosted keeper's `POST /tick` hit twice at once. Nothing is mocked; it ends with a signature recap.
- **Bug found by the first run (red):** the demo wick wrote the touch receipt but left the stored path `minPx/maxPx` null, so a restart before the next sample lost the path and the policy page showed "—". Fixed by moving the wick into `applySimWick` (`keeper/watcher.ts`), which folds the simulated price into the running min/max. Three regression tests in `tests/barrier.test.ts`. The hosted keeper gets this fix on its next deploy.
- Second run GREEN on devnet (buyer net +236.33 mUSDC, expected +236.33):
  - faucet: 1000 mUSDC to `3fixXVjkXZazNg2CuyWHQMueQiWhEQToV5th1Hwvg1q4` (keeper sponsored fees: `5sSxvfFXWQkDVrwDrU7UTN5tEWD3gexiBxX4yyTQced53N8igj5xufowuzv7WqaZ8e1kAzrWCPkCDZ5CuzUxjuxg`)
  - market `ABG:SOL:DN:66.1800:1796318324:D` · `9WHKwCagXwCxA27F9g6QAinL5bPBTK4GVQHrjoDTM1fz`
  - create: `29GK7qA3PCuiKbMutatgpymheFtoi8QiMywSKirFjvsqnDsEMih1h4kfHznm9TjhtDEHtjuy7gngVUBsTDLm6djC`
  - swap (cover buy): `629TRvbaTVHuhkTLBbpUcrD66Y5UfHADGkvzVYhnc6uCnfjbMaaA3mdcmdd8BjeFiQpaBUqDPqsMW7KFNDx1kumg`
  - touch proof memo: `41oBgXfpPY55miUT6hUQ8jcbRWhyPXgh1nMXAtuZaaiRBeYrzDceiX45uFzw8fBuNXQcqTwhi4qZUWtjrBDXM2VC`
  - resolve: on-chain `resolved YES` verified by `fetchMarket`; this process recorded no signature (see risk below)
  - claim: `3qy7SGT7Y5Z61rYoRem8y42y4LebHqGrhpiLDNEqCeunGEMgEDYYAJKcM4AYGthbSrx64ZqRaLeJLRn1mptg5baM`
- Idempotency: two concurrent `tick()` calls share one pass; later ticks and a restarted keeper do not resolve again; hosted `/tick` ×2 concurrent + 1 all 200 ok.
- Tests run: tsc pass · lint pass · vitest 96/96 · smoke GREEN.
- Remaining risks: when a resolve transaction lands but its confirmation is lost (public devnet RPC returned many 429s), or the hosted keeper resolves first with the same key, the store keeps `resolved.sig = null`, so the UI shows no "keeper resolution" link for that pool. Backlog item for Phase 8 (recover the signature from the market account's history). First smoke run cost the keeper one unrecovered 1,795 mUSDC seed until that pool resolves and recycles.

### 2026-12-03 11:32 CST — Phase 4
- Added Playwright (`playwright.config.ts`, `e2e/`). It builds the app, runs `next start` on :3100 and drives a real browser against real devnet and the hosted keeper. Nothing is stubbed. Uses Playwright's Chromium when installed, otherwise the system Edge/Chrome (no browser download needed on this machine).
- One funded devnet burner is created by a setup project (official Predict faucet) and reused from the git-ignored `.data/e2e/`, so a faucet rate limit cannot block later runs.
- Suites, each at 1440×900 and 390×844 unless tagged:
  - **Judge path** (desktop): hero → `Try the demo — no wallet needed` → 25x Long SOL `SIMULATED · DEMO` → real `quoteSwap` quote → Activate (real swap) → `AIRBAG ARMED` → Simulate wick → `AIRBAG DEPLOYED — PAYOUT LOCKED` + emerald counter → `Demo settlement` + disabled `Claim at m:ss` → Download PNG → keeper resolves on-chain → real claim → `Claimed` in My policies. Then a reload check.
  - **Share card file**: real PNG, exactly 1200×675, bone-paper corner pixel, mean brightness > 0.7 (never a dark canvas), orange and emerald pixels present.
  - **Phone**: real cover buy to `AIRBAG ARMED`, then the paid-out receipt + share card re-opened from the desktop run's claimed policy.
  - **Phoenix lookup**: five malformed addresses refused in the browser with zero requests sent; a real mainnet trader shows rows, the `ON-CHAIN · MAINNET READ` badge, a disabled Liquidation pill where there is no usable liquidation price, and a priced quote.
  - **Underwrite**: estimated-yield copy (no "fee APR"), `$50 | $100 | $250 | Max`, `Estimate` badge, then a real $50 deposit and a real withdrawal (opens the SOL demo pool first when none is open).
  - **Visual audit**: locked headline, Logo #4 geometry, bone background, orange CTA, Space Grotesk / Inter / JetBrains Mono with tabular figures, cluster label, footer, sponsor strip (hero + footer), no horizontal overflow, no forbidden colour in any computed style, WCAG contrast of every text run, a dark-mode system setting changes nothing, keyboard reach + orange focus ring, reduced motion, unknown policy page fails soft.
- **Bug found by the audit:** muted text (`--ink-3` `#78716C`) was 4.25:1 on bone paper, under the 4.5:1 floor. Darkened to `#6B645F` (5.15:1) in CSS, chart, share card and OG image. The three spec-locked accents are held to ≥ 2.9:1 (orange on bone is 2.95:1 by design).
- Screenshots checked by eye: desktop + mobile hero, quote, armed, deployed, claimed, Phoenix lookup, Underwrite (empty → deposited), unknown policy page, and both downloaded share cards. No overflow, no dark remnants, logo and badges present.
- Tests run: playwright 20/20 (4.8 min) · vitest 96/96 · tsc pass · lint pass · build pass (inside the e2e run).
- Remaining risks: on a phone the "Why a pm-AMM" comparison table scrolls sideways inside its card, which hides half of each row until scrolled (queued for Phase 6). The e2e run costs the keeper about $240 of test mUSDC per run (one paid-out demo policy at 50% cover); the faucet tops the keeper up by 1,000/hour.
