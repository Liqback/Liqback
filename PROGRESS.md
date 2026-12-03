# Airbag — Dev Progress

## Current
- Phase: 2
- Status: in-progress
- Last update: 2026-12-03 11:20 CST
- Branch: main
- Last commit: (see `git log -1`)

## Gate scores (latest)
- tsc --noEmit: pass
- lint: pass (0 warnings)
- vitest: 64/64
- playwright: not yet added
- next build: pass
- smoke-devnet: not yet re-run under this loop
- visual audit (390×844 + 1440×900): not yet run

## Standing notes
- `CLAUDE_SPEC.md` and `CLAUDE_CONTINUOUS_PROMPT.md` live in Nathan's Downloads folder, not in this repo. They were read from there; nothing in the repo depends on them.
- **Deliberate deviation from spec §5.3 ("skip rows with `liqPrice === null`").** Nathan approved price-move cover on 2026-12-03 after live mainnet reads showed real Phoenix accounts are cross-margin with no usable liquidation price. Such rows are never offered *liquidation* cover (that pill is disabled); they can buy cover on a 1–8% price move instead. Recorded in the README under "Deviations from the build spec".
- Production: web https://airbag-seven.vercel.app (Vercel, manual CLI deploys), keeper https://airbag-keeper.fly.dev (Fly). RPC is the public devnet endpoint: no Helius / OrbitFlare URL has been provided, so neither is credited as a live integration.

## Log

### 2026-12-03 11:20 CST — Session start + Phase 1
- Read the continuous-build brief and re-read spec §0, §1A.5, §4.4, §5, §6, §7.
- Inventory: the app, keeper, API routes, OG images, share card, Underwrite tab, Dockerfile, Fly config and CI already exist and are deployed. No rebuild needed.
- Baseline before changes: tsc pass, vitest 64/64, build pass. No lint configured, no Playwright, no PROGRESS.md.
- Added ESLint 9 flat config (`next/core-web-vitals` + `next/typescript`), `lint` / `test:watch` / `test:e2e` scripts, lint step in CI. First run: 0 errors, 2 `exhaustive-deps` warnings in `ProtectView.tsx`, fixed by memoising `livePositions`.
- Forbidden-colour scan (`#0B0E14 #131823 #222B3B #FF7A00 #10B981 #EF4444`): zero hits outside this file.
- `@solana/web3.js`: single copy, 1.98.4, pinned by `overrides`.
- Tests run: tsc pass · lint pass · vitest 64/64 · build pass.
- Remaining risks: 390px overflow is asserted in Phase 4, not yet by a test.
