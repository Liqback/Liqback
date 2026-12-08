> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# AIRBAG — Solvency & Anti-Gaming Addendum (for Claude)

Paste this file next to `CLAUDE_SPEC.md` and `CLAUDE_CONTINUOUS_PROMPT.md`. Written Thu Dec 3, 2026, ~10 PM CST. Deadline Tue Dec 8, 3:00 PM CST. **Feature freeze Mon Dec 7, 6:00 PM CST.**

**Why this exists (the owner, Dec 3):** "make sure everything works properly and there is no way to scam or game the system, and that during high volatility we are able to fund all airbags."

**Precedence.** `CLAUDE_SPEC.md` still wins on product, brand, SDK contracts and copy. This addendum *adds* guardrails and explicitly **overrides only** the items listed in §9 ("Overrides"). Everything stays 100% TypeScript, zero custom Rust, token-free, devnet cover. Do not invent SDK APIs: every SDK call used below is in `sdk-reference.md` / `llms.txt`; anything not yet proven is tagged **[UNVERIFIED → probe V#]** and must be proven by the Day-1 probes in §6 before you rely on it.

Legend: ✅ verified in the existing docs/code · ⚠️ gotcha · **[UNVERIFIED → V#]** needs a devnet probe · 🔧 enforced by our code (can be bypassed by someone calling pm-AMM directly) · ⛓ enforced by the pm-AMM program itself.

---

## 0. The five facts that shape every rule (read first)

| # | Fact | Consequence |
|---|---|---|
| F1 | Cover = **YES tokens** of a keeper-created binary pm-AMM market. YES tokens are fungible and transferable. Resolution is **market-wide, by price touch** (keeper calls `resolveMarket` after `endTs`). ✅ (`CLAUDE_SPEC.md` §3.1, §0.4) | The payout is **parametric**: it is *not* tied to one trader's actual liquidation, margin or even to the position still existing. So "verify the liquidation from Phoenix `trader/state` before paying" **cannot be enforced at settlement**. We enforce it at **sale time** (is this a real position, is the cover ≤ its margin) and we tell the truth in the UI/README: *Airbag pays on a price touch (parametric), not on your account's liquidation event.* |
| F2 | pm-AMM pools are **permissionless**. Anyone with the SDK can `send.swap` on a keeper pool without our UI. ✅ | Every 🔧 rule is a guardrail for honest UX and for our traction numbers, **not** a security boundary. The real security boundary is **(a)** what the keeper controls — which pools exist, their strike, expiry, seed size, price seeding, when it adds/removes its own liquidity, and the resolution — and **(b)** pm-AMM's own math (⛓). Design so that *even a direct on-chain attacker can lose us at most the capital we chose to put in that pool.* |
| F3 | Each cover pool is an **isolated market with its own vault**. The counterparty to cover buyers is the pool's LPs (the keeper's seed, plus any Underwrite LPs). There is **no shared Airbag treasury pool** to run on. ✅ (`§3.2`, `§3.6`) | "Can we fund all airbags?" reduces to two things: **(1)** is every YES token backed by collateral in its own vault (⛓ complete-set design — **[UNVERIFIED → V1]**, prove it), and **(2)** is the *capital we deploy* bounded and funded (🔧 §3). A crash can lose us at most the capital deployed in touched pools; it cannot create an unfunded claim. |
| F4 | pm-AMM can only be resolved by `market.authority` (our keeper) and **only after `endTs`**; there is no on-chain oracle, no early claim, no documented void/timeout for plain markets. ✅ (`sdk-reference.md` top-5 #2; `voidBetVault` exists only for bet vaults) | Keeper = trusted resolver (already disclosed). The biggest *operational* risks are keeper downtime/compromise/dishonesty. Mitigate with a fallback tick, persisted min/max, **public proof + an independent verifier script**, and honest disclosure. Never claim "trustless". |
| F5 | Price integrity is the real anti-gaming lever. A buyer who pays a **fair** price cannot extract value from the pool no matter their intent (self-liquidation, over-insuring, many wallets). The only way to extract value is to buy **below fair**: stale pool price (price already moved but nobody traded), post-touch buying before resolution, or manipulated touch. ✅ (pool price only updates on trades; resolution is at `endTs`; prices are rescaled via `marketState()` for time but not for spot) | Most rules below are about **never selling cheap cover** (model-price floor, halt zone, post-touch halt, vol regimes) and **never leaving cheap inventory exposed** (keeper "Price Guardian", pulling keeper liquidity on halt/touch). |

---

## 1. Threat model

Severity: **H** = can drain a pool / pay wrongly / break trust, **M** = can distort pricing or numbers, **L** = nuisance. "Where" says what actually enforces it.

| ID | Threat (how someone would game/scam it) | Sev. | What stops it (rule IDs in §2–§4) | Where |
|---|---|---|---|---|
| T1 | **Self-liquidation / open a deliberately risky position to farm payouts.** Max-leverage perp + cover. | M | Payout is parametric and priced at fair odds, so a risky position + fair-priced cover has ≤ 0 EV for the buyer. Cover capped at margin; min distance-to-liq; premium floor vs model. The attacker's own trading on SOL/BTC/ETH cannot move Phoenix mark enough to matter (see T3). R-GAME-1, R-GAME-2, R-PRICE-1 | 🔧 + ⛓ pricing |
| T2 | **Buy cover after price is already near/below the liq price** (informed buyer vs stale pool price). Also *post-touch*: buy YES between the touch and `endTs` while pool price still lags. | **H** | Halt zone (no sales within 0.5% of strike or after touch), model-price floor, Price Guardian, keeper pulls its liquidity on halt/touch, seed price from σ_eff, short expiries, small seeds (loss ≤ seed). R-HALT-1/2, R-PRICE-1/2, R-GUARD-1/2 | 🔧 + keeper |
| T3 | **Oracle / mark manipulation or a bad print** (thin-book wick, one bad Phoenix sample, mark/oracle divergence) triggering payouts. | **H** | Dual-source touch with sanity filters: divergence check, jump quarantine, confirmation sample; conf check on Pyth; published proof; verifier script. R-TOUCH-1..4 | keeper |
| T4 | **Keeper front-running / griefing**: keeper seeds pools and also resolves → conflict of interest; keeper downtime delays resolution; keeper key leak. | **H** | Deterministic written resolution rule; persisted min/max + first-touch proof exposed at `/api/keeper/state`; `scripts/verify-resolution.ts` re-derives the outcome from Phoenix candles; fallback `/api/keeper/tick`; keeper key is devnet-only and never in repo/client; keeper SOL/USDC health gates. R-KEEP-1..5 | keeper + disclosure |
| T5 | **Double claims / double resolve** (call claim twice, resolve twice, two keeper replicas, transfer YES to a second wallet). | M | ⛓ `claimWinnings` pays per token held and `resolveMarket` is once-only **[UNVERIFIED → V3, V4]**; our keeper checks `fetchMarket().resolved` before resolving + in-flight lock; policy/event ids `marketPda:endTs`; a transferred YES is the same token (no double count). R-IDEM-1..3 | ⛓ + keeper |
| T6 | **Sybil / many wallets** to dodge per-wallet caps; faucet farming for fake traction. | M | Per-wallet caps are *soft UX only*; real caps are **per pool** (utilization stop) and **global** (capital). Traction counts only "verified" covers (see R-TRACT-1) and labels wallets "unique wallets (devnet, unverified)". R-CAP-3, R-TRACT-1 | 🔧 |
| T7 | **Payout > actual loss** (insure $5k on a $200 margin; insure a position that was closed). | M | Sale-time cap: `payout ≤ α·verified Phoenix collateral`, α ≤ 1.0, `≤ MAX_PAYOUT_PER_COVER`; cap by depth (premium ≤ 35% of payout); UI "Net protection = min(payout, margin)". Direct-on-chain oversize buyers are just fair-odds speculators and are flagged "over-insured" and excluded from traction and share cards. R-GAME-3, R-CAP-1, R-TRACT-1 | 🔧 |
| T8 | **LP withdrawal run before a crash / adverse selection** (informed LP pulls liquidity as price nears strike, leaving other LPs holding it). | M | Keeper's own LP is pulled only by *our* rule (halt/touch). Underwrite UI blocks deposit/withdraw in the last 5 min, in the halt zone and in ELEVATED/CRISIS regimes (🔧 only — on-chain withdraw is permissionless, disclosed). YES holders' claims are vault-backed so LP exit never makes a YES unpayable **[UNVERIFIED → V5]**. R-LP-1..3 | 🔧 + disclosure |
| T9 | **Stale / wrong data from Phoenix** (429, outage, stale `stats/latest`, trader-state lag, partial response). | **H** | Freshness stamps; stale > 10 s ⇒ no sales; stale > 30 s ⇒ CRISIS halt; candle backfill to fill keeper-downtime gaps before resolving; never quote on a missing/`-1` liq price; never resolve "no" with a feed gap > 60 s without backfill. R-DATA-1..4 | keeper + API |
| T10 | **Demo-mode abuse** (simulated wick used to fake a real payout, demo pools used to farm, demo numbers mixed into traction). | M | `/api/sim/wick` only for markets named `…:D`, only with `DEMO_SIM_ENABLED=true`, never resolves, writes to a separate `sim:` keyspace, rate-limited. Demo/simulated rows excluded from traction and from "verified" counts; badges mandatory. R-DEMO-1..3 | 🔧 |
| T11 | **Client-side tampering of API routes** (forge `liqPrice`, `collateral`, quote, strike; call `/api/cover/market` in a loop to drain keeper SOL/USDC by creating pools; hit `/api/keeper/tick` to DoS RPC). | **H** | Server recomputes everything from Phoenix `trader/state` (never trusts client numbers); HMAC-signed quotes (20 s, bound to owner+pool+payout+collateral snapshot); whitelist strikes; global/IP rate limits on pool creation; seed fixed server-side; tick is idempotent, coalesced (≥ 2 s) and rate-limited. R-API-1..6 | API |
| T12 | **Keeper treasury exhaustion** (too many pools, correlated crash drains seed capital, keeper out of SOL so it can't resolve). | **H** | Global seed cap (80% of capital), per-asset-direction cap (50%), max open pools, keeper SOL floor, reserve buffer from creator fees. R-CAP-2, R-SOLV-1..4 | keeper |
| T13 | **Over-large single cover** moves the pool price to ~$1 and still "sells". | L | Capacity-limited quote: show `Max cover available` where premium ≤ 35% of payout; refuse beyond. R-CAP-1 | API/UI |
| T14 | **Replay / stale quote** (reuse an old quote after the market moved). | M | Re-quote on Activate; `quoteId` expires in 20 s; slippage 1% via `minOutput`; quote includes pool state hash (reserveYes/reserveNo/lastAccrualTs). R-API-3 | UI/API |
| T15 | **Wrong-market / strike spoofing** (attacker creates look-alike `ABG:` markets to appear in our UI). | M | Only markets with `authority === KEEPER_PUBKEY` and valid name codec are ever shown (spec §3.1 already says so); reject non-matching. R-API-5 | 🔧 |
| T16 | **Rounding / dust / fee bugs** (premium math off by raw/human unit, 2% fee ignored). | M | Unit tests + invariant tests I1–I6 (§5); raw/human unit type-wrappers. | tests |

---

## 2. Mitigations — concrete rules

All numbers live in **one file**, `src/lib/risk/config.ts`, exported as a frozen object (`RISK`), overridable only via env at server start. They are proposals sized for devnet/hackathon; tune with the stress sim (§5.3), but **do not loosen** any rule without a test showing the invariants still hold.

```ts
// src/lib/risk/config.ts  (proposed defaults)
export const RISK = Object.freeze({
  // --- cover sizing (R-GAME, R-CAP)
  ALPHA_MAX: 1.0,                    // payout <= 100% of VERIFIED Phoenix margin (chips 50/80/100%)
  MAX_PAYOUT_PER_COVER_USDC: 500,    // absolute cap per cover (matches existing COVER_MAX_PAYOUT_USDC idea)
  MAX_PREMIUM_RATIO: 0.35,           // refuse/limit when all-in premium > 35% of payout (capacity-limited)
  MIN_COLLATERAL_USD: 10,            // ignore dust positions
  WALLET_SOLD_PAYOUT_CAP_USDC: 1000, // soft per-wallet cap across pools (= one faucet claim)
  WALLET_MIN_SECS_BETWEEN_BUYS: 20,  // soft
  // --- distance / halt (R-GAME-2, R-HALT)
  MIN_POS_DIST_TO_LIQ_PCT: 1.0,      // position's own liq must be >= 1% from mark to buy cover
  MIN_STRIKE_DIST_PCT: { "5m": 0.25, "15m": 0.5, "1h": 1.0, "24h": 2.0 }, // spot -> strike, LIVE pools
  HALT_ZONE_PCT: 0.5,                // no sales when spot within 0.5% of strike (or touched)
  // --- price integrity (R-PRICE, R-GUARD)
  MODEL_FLOOR: 0.85,                 // sell only if pool touch price >= 0.85 x model touch prob
  SIGMA_DEFAULT: { SOL: 0.85, BTC: 0.55, ETH: 0.65 }, // spec §3.4
  SIGMA_EFF_MULT: 1.25,              // sigma_eff = max(default, 1.25 x realized 15m)
  SEED_PRICE_CLAMP_BPS: [300, 9500], // spec §3.4
  GUARDIAN_BUDGET_USDC: 100,         // keeper arb budget (total, devnet)
  GUARDIAN_TRIGGER: 0.90,            // act when pool price < 0.90 x model
  // --- vol regimes (R-VOL)
  REGIME: { elevatedX: 1.5, crisisX: 2.5, crisisMove5mPct: 2.5, staleSalesSecs: 10, staleCrisisSecs: 30 },
  // --- utilization / solvency (R-SOLV, R-CAP)
  POOL_UTIL_WARN: 0.60, POOL_UTIL_STOP: 0.80, // soldPayout / vaultBalance
  GLOBAL_SEED_CAP_FRAC: 0.80,        // sum(seeds of unresolved pools) <= 80% of keeper capital
  SIDE_SEED_CAP_FRAC: 0.50,          // per (asset,direction): correlated side
  MAX_OPEN_POOLS: 40, MAX_NEW_POOLS_PER_HOUR: 12,
  COVER_SEED_USDC: 25,               // spec default; revisit after probe V6
  KEEPER_MIN_SOL: 1.0,               // below this: halt sales + alert (needs SOL to resolve)
  RESERVE_TARGET_FRAC: 0.10,         // keep creator fees until reserve >= 10% of deployed seeds
  // --- touch sanity (R-TOUCH)
  DIVERGENCE_PCT: 1.5, JUMP_QUARANTINE_PCT: 10, CONFIRM_MIN_SECS: 2, PYTH_MAX_CONF_PCT: 2,
  // --- API (R-API)
  QUOTE_TTL_SECS: 20, TICK_COALESCE_SECS: 2,
});
```

### 2.1 Cover sizing & who may buy (R-GAME, R-CAP)

- **R-GAME-1 — Verified position only (live path).** `/api/cover/quote` (new, server-side) fetches `GET /v1/trader/state/{authority}?traderPdaIndex=0` itself (never trusts client fields), and requires: a non-zero `basePositionLots`, side matches the barrier direction (long→DN, short→UP), `liquidationPrice` not `-1`, `effectiveCollateral ≥ MIN_COLLATERAL_USD`, response `slot` fresh (cache ≤ 5 s). Otherwise: no quote.
- **R-GAME-2 — Minimum distance-to-liq at purchase.** Refuse a quote if the position's liq price is `< MIN_POS_DIST_TO_LIQ_PCT` (1.0%) from current mark ("too close — cover must be bought before the danger zone"), and refuse if spot→strike is below `MIN_STRIKE_DIST_PCT[expiry]` on **live** pools. Demo-flagged `:D` pools and the simulated 25x preset are exempt (badged `SIMULATED · DEMO`; micro-caps below) so the 60-second judge path still works. **The live 5m Fast ±0.25% pool stays** (it is the on-chain demo) but is labeled `DEMO-GRADE` and obeys the micro-caps.
- **R-GAME-3 — Payout ≤ loss.** `payout = min(α·collateralUsd, MAX_PAYOUT_PER_COVER_USDC, capacityLimit)` with `α ≤ ALPHA_MAX` (chips 50/80/100%). Never above 100% of verified margin. Show **"Net protection"** = `min(payout, margin)` and the sentence *"Airbag pays on a price touch. It does not check your account at settlement."*
- **R-CAP-1 — Capacity-limited quotes.** Reuse the existing 15-step `solvePremiumUsdc`. After finding the premium for `Y*`, if `premium/Y* > MAX_PREMIUM_RATIO` (35%) run a second search for the largest `Y` with `premium/Y ≤ 35%` and show **"Max cover available: $X"** (button disabled for larger). Rationale: pm-AMM price impact *is* the built-in utilization premium: the deeper you drain the pool the closer the cost gets to face value (see §3.4).
- **R-CAP-2 — Global/side caps (keeper capital).** See R-SOLV.
- **R-CAP-3 — Soft per-wallet caps (🔧, sybil-able, say so in code comments).** Sum of a wallet's YES across live pools ≤ `WALLET_SOLD_PAYOUT_CAP_USDC`; ≥ 20 s between buys; max 3 simultaneously active pools. These are UX hygiene, **not** the protection — pool/global caps are.

### 2.2 Price integrity (R-PRICE, R-GUARD, R-VOL)

Model touch probability (reflection principle, driftless) for a DN barrier `K` below spot `S` with `τ` years left:

```
p_model = min(1, 2 · Φ( −|ln(S/K)| / (σ_eff · √τ) ))      // Φ = capitalPhi from @pm-amm/sdk/math ✅
σ_eff   = max(σ_default[asset], SIGMA_EFF_MULT · σ_realized_15m)   // realized from keeper's 10s price log
```
(Uses **current** spot `S`, not the spot at pool creation. UP barriers mirror it. It's an estimate, not a guarantee — see §8.)

- **R-PRICE-1 — Model floor.** Before showing/accepting a quote on a live pool read `marketState(m).price` (✅ `pm-amm-helpers.ts`, time-rescaled implied YES price) and **refuse the sale if `price < MODEL_FLOOR · p_model`** (0.85). UI: "Pool is repricing. Try again in a few seconds" (or offer the next bucket). This is the dynamic-premium rule: when vol rises, `σ_eff` rises, `p_model` rises, cheap pools stop selling until re-priced.
- **R-PRICE-2 — Seed price uses σ_eff.** Replace `σ` with `σ_eff` in the §3.4 seed formula (still clamped to 300..9500 bps). New pools created in ELEVATED vol therefore start more expensive.
- **R-GUARD-1 — Price Guardian (keeper, budget-capped).** Each keeper tick, for every open live pool: if `price < GUARDIAN_TRIGGER · p_model` and the pool is not in the halt zone / touched, buy YES with `send.swap(pool, "usdcToYes", …)` sized by `quoteSwap` + `minOutput` to move the price toward `p_model` (never above it), spending ≤ the remaining `GUARDIAN_BUDGET_USDC`, ≤ 25% of that per pool. (We are buying under-priced YES: positive expectation, and it removes the stale-price edge from direct on-chain attackers.) The group-market docs describe an "off-chain arb daemon" for the same reason (`groupDriftPct` in `@pm-amm/sdk/math` ✅), but for single markets this exact use is **[UNVERIFIED → V6]**: measure that one guardian buy actually moves the quoted price as expected.
- **R-GUARD-2 — Pull keeper liquidity on halt/touch.** When a pool enters HALTED (§2.3) or TRIGGERED, if keeper is the LP: `client.fetchLpPosition(market, keeper)` → `send.withdrawLiquidity(market, sharesToBurn)` (raw Q64.64 share bits from `LpPosition.shares`; ✅ documented, "rejected after resolution"). Effects to prove: YES holders are still paid $1/YES after the keeper withdraws, and a post-touch buyer can no longer buy cheap YES from the pool **[UNVERIFIED → V5]**. If V5 fails, drop R-GUARD-2 and rely on R-HALT + small seeds.
- **R-VOL-1 — Regimes** (computed server-side from the keeper's 10 s price log, shared by `/api/price`):
  - **NORMAL**: realized σ ≤ 1.5× default and |5-min move| < 2.5% and feed fresh.
  - **ELEVATED**: realized σ in (1.5×, 2.5×] default. Effects: `MIN_STRIKE_DIST_PCT × 1.5`, payout caps × 0.5, no new custom-strike pools, only shared buckets.
  - **CRISIS**: realized σ > 2.5× default **or** |5-min move| ≥ 2.5% **or** feed stale > 30 s. Effects: **no new sales and no new pools on any live pool**; keeper keeps tracking and resolving; UI banner `COVER PAUSED — MARKET VOLATILITY` (Option D orange hatch, no new colors). Regime changes are logged with timestamp in `/api/keeper/state`.
  - Hysteresis: leave CRISIS only after 5 consecutive minutes below the ELEVATED threshold.

### 2.3 Halt zone & pool lifecycle (R-HALT)

Pool sale state (shown as a badge; never mislabel): `OPEN → HALTED → TRIGGERED → SETTLING → CLAIMABLE|EXPIRED`.

- **R-HALT-1 — Halt zone.** Sales stop when spot is within `HALT_ZONE_PCT` (0.5%) of the strike (DN: `S ≤ K·1.005`; UP: `S ≥ K·0.995`) or the feed is stale > 10 s. This is the "cover after the price is already near liq" rule; combined with the existing 0.5% pre-liq strike buffer it means *no one can buy cover when the danger is already imminent*. (Except DEMO-GRADE pools: strike −0.25% is inside the zone by definition, so for `:D` pools the halt zone is reduced to "already touched".)
- **R-HALT-2 — Touched ⇒ no sales, ever.** From first touch (proof stored) the pool never sells again. The UI still shows `AIRBAG DEPLOYED — PAYOUT LOCKED`.
- **R-HALT-3 — Last-minute freeze.** Sales stop 60 s before `endTs` (pm-AMM liquidity thins as `L_eff ∝ √(T−t)`; also avoids end-of-window games).

### 2.4 Touch detection hardening (R-TOUCH) — keeper only

Touch = Phoenix **mark** (liquidation reference) and/or Phoenix **oracle** (and Pyth if keyed). Keep the spec's conservative one-touch semantics, with these sanity filters:

- **R-TOUCH-1 — Divergence.** If `|mark − oracle| / oracle > DIVERGENCE_PCT` (1.5%), do not accept a touch from *either* single source until the other is within 1.5% (max wait 3 polls); record `divergence` in the proof.
- **R-TOUCH-2 — Jump quarantine.** If one sample moves > 10% from the previous accepted sample (2 s earlier), quarantine it until the next sample confirms (≥ `CONFIRM_MIN_SECS` later). A confirmed wick still counts.
- **R-TOUCH-3 — Which source counts.** A **mark** touch counts immediately (Phoenix liquidates on mark ✅). An **oracle-only** touch (mark not through `K`) counts only if the next sample ≥ 2 s later is also through `K` **or** mark is within 0.3% of `K`. (Reduces single-print abuse; stays honest to "liquidations happen on mark".)
- **R-TOUCH-4 — Pyth.** If keyed, skip a sample when `conf/price > 2%` ✅ (existing rule). Pyth never *alone* creates a touch.
- **Proof object** extends `ResolutionEvent`: add `samples: { t, mark, oracle, pyth? }[]` (the touching sample + the 2 samples before/after), `regime`, `quarantined: n`. Publish at `/api/keeper/state` and on the cover page.

### 2.5 Idempotency & claims (R-IDEM)

- **R-IDEM-1 — On-chain is the source of truth.** Before `resolveMarket`: `fetchMarket(pda).resolved` must be false; after: wait for confirmation, then re-fetch and assert `winningSide` matches. A second call must be a no-op success.
- **R-IDEM-2 — Lock that works on serverless.** An in-memory flag does **not** protect multiple Vercel instances. Use an atomic store (Vercel KV/Upstash `SET NX EX`, or SQLite on the keeper volume) keyed `resolve:{marketPda}:{endTs}` with a 30 s TTL. The on-chain check in R-IDEM-1 remains the backstop (a duplicate resolve must fail harmlessly **[UNVERIFIED → V4]**).
- **R-IDEM-3 — Ids.** `ResolutionEvent.id = ${marketPda}:${endTs}`, `AirbagPolicy.id = ${owner}:${marketPda}` (existing). Claim button is disabled while in flight; a second click is a no-op (Phase 5 already requires this). A successful claim must drop the YES balance to 0 in the UI after re-fetch; a second `claimWinnings` must fail or pay 0 **[UNVERIFIED → V3]**.

### 2.6 Keeper & data resilience (R-KEEP, R-DATA)

- **R-KEEP-1 — Deterministic resolution rule, written in the README:** *"YES iff Phoenix mark (or an accepted oracle touch per R-TOUCH-3) crossed the strike at any time between market creation and `endTs`. NO otherwise."* Same rule in code, tests and proof page.
- **R-KEEP-2 — `scripts/verify-resolution.ts <marketPda>`:** independent re-derivation using Phoenix `GET /v1/candles_v2/{symbol}?timeframe=1m&from=&to=&limit=` ✅ endpoint listed (response shape **[UNVERIFIED → V7]**): prints `candle low/high vs K`, the keeper's recorded proof, and `MATCH` / `MISMATCH`. Mention it in the README so judges can audit us.
- **R-KEEP-3 — Health gates.** `/api/keeper/state` exposes `keeperSol`, `keeperUsdc`, `lastTickAt`, `openPools`, `regime`, `utilization`. Sales halt when `keeperSol < KEEPER_MIN_SOL`, `lastTickAt` older than 60 s, or the store is unreachable.
- **R-KEEP-4 — Single replica, two triggers.** One keeper worker + `/api/keeper/tick` fallback; both go through the same locked `tick()`. Coalesce: if a tick ran < 2 s ago, return its result.
- **R-KEEP-5 — Key hygiene.** Keeper secret key devnet-only, server env only, never in `NEXT_PUBLIC_*`, logs, README, screenshots or share cards (Phase 7 secret scan stays mandatory). Authority transfer / multisig is **post-hackathon**.
- **R-DATA-1 — Freshness.** Every price sample stores `fetchedAt`; Phoenix `mark-price` has `slot` ✅ and trader-state has `slot` ✅, use them. Quote/sale refused if the sample is > 10 s old (R-HALT-1); CRISIS if > 30 s.
- **R-DATA-2 — Backfill before resolving.** If the keeper had a gap > 10 s in `[startTs, endTs]` (restart, 429s), fetch 1-minute candles for the window and merge: a candle low/high through `K` fills the gap (it can *add* a touch the live samples missed; it never removes one). Log `reason: "touch_from_backfill"`. **[UNVERIFIED → V7]** candle fields / mark vs trade basis; if the candle basis can't be confirmed to be mark-based, flag the event `needs_review` and resolve by the live samples only.
- **R-DATA-3 — Never quote without a boundary.** `liquidationPrice.ui === "-1"` ⇒ no cover (existing). Missing/NaN fields ⇒ no cover, calm error copy.
- **R-DATA-4 — Phoenix 429.** Honor `Retry-After`; during backoff the last good sample is "stale" per R-DATA-1 (so a long 429 naturally enters the sales halt/CRISIS), but resolution still uses the persisted min/max.

### 2.7 Underwrite / LP (R-LP)

- **R-LP-1 — Disclosure copy** (above the deposit button): *"Underwriters take the other side of covers. If the barrier is touched, the pool loses; you can lose up to 100% of your deposit. Devnet play money. Estimates only."* (keeps the existing no-"fee APR"/"you keep the premiums" rule).
- **R-LP-2 — UI timing locks (🔧).** Disable deposit/withdraw when the pool is HALTED/TRIGGERED, in the last 5 minutes, or the regime ≠ NORMAL, with an explanatory tooltip. Disclose that the program itself allows direct withdrawals before resolution.
- **R-LP-3 — Keeper LP exposure** is limited by seed size and the caps in R-SOLV; keeper never sells below `MODEL_FLOOR`.

### 2.8 API hardening (R-API) and demo-mode abuse (R-DEMO)

- **R-API-1 — Never trust client numbers.** Position, collateral, liq price, spot, strike bucket and expiry are recomputed server-side from Phoenix + `RISK`; client values are only used as selectors.
- **R-API-2 — Strike whitelist.** `/api/cover/market` accepts only `(asset, direction, offsetBucket, expiryBucket)` ∈ the §3.2 buckets, **or** a custom strike within 1.5% of the verified `P_liq` (spec), and only in NORMAL regime. Seed = `RISK.COVER_SEED_USDC`, never client-supplied.
- **R-API-3 — Signed quotes.** `quoteId = base64url(payload) + "." + HMAC_SHA256(QUOTE_HMAC_SECRET, payload)`, payload = `{owner, marketPda, payoutRaw, premiumRaw, collateralUsd, phoenixSlot, poolStateHash, exp}`; TTL 20 s; verified by `/api/cover/market` before it creates/seeds anything. `QUOTE_HMAC_SECRET` is a server-only env var (add to `.env.example` as an empty key).
- **R-API-4 — Rate limits** (per IP, in the same KV): `/api/cover/quote` 20/min; `/api/cover/market` 5/min **and** global `MAX_NEW_POOLS_PER_HOUR`; `/api/phoenix/position` 20/min (cache 5 s); `/api/sim/wick` 10/min; `/api/keeper/tick` 30/min (+ coalescing). Honor 429 UX.
- **R-API-5 — Only keeper markets.** Everywhere markets are listed/priced: `authority === KEEPER_PUBKEY` and `decode(name)` succeeds, else ignore.
- **R-API-6 — Errors never leak secrets** (no env, keys, RPC keys in error bodies; Helius key stays server-side except the masked browser URL).
- **R-DEMO-1 — Sim route.** `POST /api/sim/wick` requires: market name ends `:D`, `DEMO_SIM_ENABLED=true`, authority is keeper; it writes only to a `sim:` keyspace and **cannot** call `resolveMarket` or alter real min/max.
- **R-DEMO-2 — Labeling.** `SIMULATED · DEMO` rows and `DEMO TOOL`/`Demo Settlement` payouts never feed the traction bar, the "verified covers" count, or the share card unless badged as demo.
- **R-DEMO-3 — Micro-caps for demo-grade pools:** seed $25, max payout per cover $200 (the 25x preset uses $500 margin: show capacity-limited cover honestly, don't hide it).

### 2.9 Traction honesty (R-TRACT)

- **R-TRACT-1.** Traction counts only **live** `ABG:` markets owned by the keeper. A wallet's cover is "verified" iff its YES balance ≤ `ALPHA_MAX ×` the collateral the server last recorded for that wallet (or the wallet matches a signed quote). Anything else is shown as "unverified/over-insured" and excluded from the counts and share cards. Wallet label: "unique wallets (devnet, unverified identity)". If zero, show zero (existing rule).

---

## 3. Solvency during high volatility

### 3.1 What "funded" means here (say exactly this, no more)

1. **Collateral conservation (⛓, to be proven by V1/I1).** pm-AMM YES/NO tokens are complete sets: 1 YES + 1 NO ↔ 1 USDC (`redeemPair`), and a winning token redeems for exactly 1 USDC (`claimWinnings`, no fee ✅). If that holds, **the sum of all YES that could ever be claimed in a pool never exceeds that pool's vault** (`vaultBalance ≥ max(yesSupply, noSupply)`). Airbag therefore never writes a cover that is not already collateralized in its own market vault. **[UNVERIFIED → V1: assert it on devnet, in Phase 3, on every smoke run.]**
2. **Bounded counterparty loss.** The counterparty (keeper seed + any Underwrite LPs) can lose **at most what it put in that pool** (its LP value cannot go below 0). A correlated crash that touches every pool can therefore cost Airbag at most `Σ seeds of touched pools` — which §3.2 caps at 80% of keeper capital and 50% per asset-direction.
3. **Isolation.** One pool's loss cannot make another pool's claims unpayable (separate vaults, no rehypothecation, no shared pool).
4. **Not guaranteed:** that cover is *available* in a crash (we pause sales), that a user's exact liquidation is matched (parametric), that Phoenix/keeper stay online (§8), or any mainnet-fund safety (devnet play money only).

### 3.2 Reserve & utilization rules (R-SOLV)

Definitions (all USDC, computed in `src/lib/risk/solvency.ts`):

```
capital       = keeperFreeUsdc + Σ seed_p over unresolved keeper pools         // what we can lose
deployed      = Σ seed_p over unresolved pools                                   // max loss if all touch
utilization   = deployed / capital
soldPayout_p  ≈ yesMintSupply_p − reserveYes_p(now)  (≥ 0)                     // YES held outside the AMM (approx.; [UNVERIFIED → V2] accounting)
poolUtil_p    = soldPayout_p / vaultBalance_p                                   // vaultBalance via spl-token balance of client.marketVault(market)
sideDeployed  = Σ seed_p over unresolved pools of one (asset, direction)        // these touch together
```

- **R-SOLV-1 — Never exceed capital (global).** New pool creation / new sales stop if `deployed + newSeed > GLOBAL_SEED_CAP_FRAC × capital` (80%). Yellow at 60%.
- **R-SOLV-2 — Correlation cap.** `sideDeployed + newSeed ≤ SIDE_SEED_CAP_FRAC × capital` (50%). All DN pools on SOL (−3/−5/−8/−12%) are treated as **one position** that fully loses in a −30% day.
- **R-SOLV-3 — Pool utilization stop.** Stop selling in a pool when `poolUtil_p ≥ 0.80` (warn at 0.60). Remaining 20% covers rounding and fee dust. The sale quote must also satisfy the premium ratio cap (R-CAP-1).
- **R-SOLV-4 — Reserve buffer.** Keeper keeps its 50% creator share of the 2% swap fee (✅ it accrues to `market.authority`) in a reserve until `reserve ≥ RESERVE_TARGET_FRAC (10%) × deployed`. The reserve is not used as pool seed.
- **R-SOLV-5 — Seed sizing from payout capacity.** Choose `COVER_SEED_USDC` so a 100% cover on the default $500 preset costs ≤ 35% of payout (R-CAP-1). **Probe V6 measures this on devnet before you lock it** (see the prototype numbers in §3.4: with a *fully-backed* seed assumption a $25 seed is far too shallow for a $500 cover; the real on-chain seed→depth mapping decides this).
- **R-SOLV-6 — No pro-rata needed in v1, but disclosed.** In v1 each YES is paid $1 from its own vault, so there is nothing to pro-rate. If a future shared underwriting pool is added (post-hackathon), its payout rule must be: pay claims in event order until the pool is empty **or** pro-rata by claim size, and the UI/README must state which, before anyone deposits.
- **R-SOLV-7 — Stress gate before launch.** Phase 5 gate includes the stress sim (§5.3): at −30% in 1h with every bucket touched, `Σ loss ≤ deployed ≤ 0.8·capital` and every YES holder is paid in full.

### 3.3 Correlated-crash stress scenarios (the sim must run all of these)

| Scenario | Definition | Must show |
|---|---|---|
| S1 Fast crash | SOL −30% linearly over 1 h; all DN buckets (−3/−5/−8/−12%) touch; fair flow of buyers | `Σ pool loss ≤ Σ seeds`; all pools resolve YES; 100% of YES holders paid |
| S2 Flash wick | −12% in 30 s then full recovery inside the same expiry | One-touch semantics: YES wins; no pool uses > seed |
| S3 Everything touches at once | S1 across SOL+BTC+ETH, 3 expiries | `deployed ≤ 0.8·capital`; side cap held; no new sales after CRISIS trigger |
| S4 Feed outage in the crash | Phoenix 429/stale for 90 s starting mid-crash | Sales halt at 10 s, CRISIS at 30 s; backfill fills the gap; resolution still correct |
| S5 Stale-price informed buyer | Spot drifts to 1.0% above strike with no trades, then a buyer tries to buy $200 | R-PRICE-1/R-HALT-1 block it **or** the quote is ≥ model floor; guardian narrows the gap |
| S6 Post-touch buyer | Touch happens at T+20 min, buyer tries to buy YES until `endTs` | Sales blocked in the app; direct on-chain buy loses ≤ remaining keeper liquidity (V5) |
| S7 LP run | 60% of Underwrite LP exits at 0.7% before strike | UI locks apply; YES claims unaffected (V5); sold payout ≤ vault |
| S8 Keeper restart mid-touch | Kill the keeper after touch, restart, tick | Touch persisted; resolves YES |

### 3.4 How pm-AMM pricing helps (and what the prototype says)

- **Depth is a built-in utilization premium.** Buying YES moves the pool along the curve, so the more payout you buy relative to depth, the closer the average cost gets to face value (a $1 payout costs → $1). The capacity rule R-CAP-1 just makes that visible. (✅ `curveOut`/`quoteSwap` in `pm-amm-helpers.ts`.)
- **Exposure self-releases.** `L_eff = L_0·√(T−t)` (✅ `marketState`): liquidity decays toward expiry, so a pool's exposure shrinks as time passes; LP residuals are released to LPs (`claimLpResiduals`). That's also why we freeze sales 60 s before expiry.
- **Seed price carries a model view.** Seeds start at the one-touch probability (clamped ≥ 3%) so the first buyer does not get a free option. Between trades, though, the pool price does **not** track spot — hence R-PRICE-1 and the Price Guardian.
- **Loss is bounded by deposit** (LP value ≥ 0), which is what makes the correlated-crash bound in §3.1 work.

**Prototype results** (`/workspace/airbag/solvency-sim/sim.cjs`, pure math, mirrors the verified curve; **not an on-chain measurement**; assumption: a seed `D` fully backs the larger pool reserve, i.e. `max(x,y)=D` — **[UNVERIFIED → V6]**; σ=0.85, 1 h expiry, $25 seed, 2% fee):

| Test | Result | What it means |
|---|---|---|
| Capacity, one $25 pool | payout $50 → premium ≈ $25.7 (51%); $100 → $76.5 (77%); $200 → $178.6 (89%); $500 → $484.7 (97%) | **Under this assumption a $25 seed is far too shallow for the $500 demo cover.** Either the real seed→depth mapping is deeper, or seeds for the demo pool must be much larger (~$250+). Decide with probe V6, not by guessing. |
| S1-style −30%/1h crash, all 4 buckets, 3 buyers × $50 per pool | every pool touches; worst pool P&L ≈ −$24.96 on a $25 seed (−99.8%); mean −$7.4…+$0.3 per pool | Loss ≈ the seed and **never more**: total ≈ Σ seeds (4 × $25 = $100 per asset). |
| Stale-price informed buyer (one $200 buy within 1.5% of strike) | no profitable edge at this depth (buyer mean P&L −$23; LP never worse than −seed) | Depth itself limits the extractable edge; confirm on real pools. |

Do **not** quote these numbers in the README until V6 replaces the assumption. Quote only the structural statement (bounded by deposit, isolated, collateralized).

---

## 4. Safety UX (small, on-brand, must-have)

- **Cover status badge** on the Protect card: `OPEN` (emerald), `HALTED — NEAR STRIKE` (orange hatch), `PAUSED — VOLATILITY` (orange), `AIRBAG DEPLOYED — PAYOUT LOCKED` (orange, existing). Option D only; no new colors.
- **Capacity line:** `Max cover available: $X` + `Premium: Y% of payout`.
- **Honest line (always visible, under the quote):** `Payout locks in on touch, claimable at settlement. Pays on a price touch — not on your account's liquidation event.`
- **Safety panel** (link in footer: "Solvency & Safety"): live `deployed / capital`, regime, keeper health, last tick, links to proof + `verify-resolution` instructions.

---

## 5. Tests to add to `CLAUDE_CONTINUOUS_PROMPT.md` (paste-ready)

Add a new **Phase 1.5 — Risk engine** before Phase 2 (implement `src/lib/risk/{config,regime,model,gates,solvency,touch}.ts`, the new `/api/cover/quote`, signed quotes, rate limiter, store lock), then extend Phases 2, 3, 5 as below. Same gate discipline: never skip, never weaken; every bug gets a regression test.

### 5.1 Phase 2 additions — Vitest (pure functions; fixtures allowed)

| ID | Test | Pass criteria |
|---|---|---|
| U1 | `pModel(S,K,σ,τ)` | Matches the closed form to 1e-9; monotone in σ, τ and distance; `K=S ⇒ 1`; symmetric for UP |
| U2 | `sigmaEff` | `max(default, 1.25·realized)`; realized from a fixture log (flat ⇒ default; spike ⇒ > default) |
| U3 | Model-floor gate | Refuses when `price < 0.85·p_model`; accepts at `≥`; boundary exact |
| U4 | Halt zone | DN/UP at `0.5%`; touched ⇒ closed; stale > 10 s ⇒ closed; last-60 s ⇒ closed; `:D` exemption only for the demo pools |
| U5 | Min distance | Position dist-to-liq `< 1%` ⇒ no quote; per-expiry strike distance table; ELEVATED multiplies by 1.5 |
| U6 | Payout cap | `payout = min(α·margin, 500, capacity)`; never `> margin`; `α>1` rejected; margin `0` ⇒ no quote |
| U7 | Capacity search | Largest `Y` with `premium/Y ≤ 0.35`; monotone; never exceeds `MAX_PAYOUT`; uses `quoteSwap`+`minOutput` (existing rule) |
| U8 | Regime machine | NORMAL→ELEVATED→CRISIS thresholds, 2.5% 5-min move trigger, stale 30 s trigger, 5-min hysteresis |
| U9 | Solvency math | `deployed`, `capital`, `utilization`, `sideDeployed`; blocks at 80% / 50%; seed that would breach is refused; reserve rule |
| U10 | Pool utilization | `poolUtil` stop at 0.80, warn 0.60; zero vault ⇒ no sale |
| U11 | Touch sanity | Divergence > 1.5% blocks single-source touch; 10% jump quarantined until confirmed; oracle-only touch needs confirmation; mark touch immediate; Pyth conf > 2% skipped; exact touch counts; wick+recovery still YES |
| U12 | Quote HMAC | Valid verifies; tampered owner/payout/exp ⇒ reject; expired (20 s) ⇒ reject; wrong secret ⇒ reject; constant-time compare |
| U13 | Rate limiter | N+1th call in window rejected with `Retry-After`; resets; per-IP isolation |
| U14 | Idempotency keys | `resolve:{pda}:{endTs}` lock: second acquire fails within TTL; releases; resolved market ⇒ no-op |
| U15 | Over-insured flag | `YES > 1.0×` recorded collateral ⇒ flagged and excluded from traction fixtures |
| U16 | Strike whitelist | Off-bucket strike rejected; custom strike only within 1.5% of `P_liq` and NORMAL regime; client-supplied seed ignored |

### 5.2 Phase 3 additions — live devnet **probes** (real signatures; run first thing Fri Dec 4; they decide the design)

Each probe logs the signature(s) and result in `docs/BUILD_LOG.md`. If a probe fails, **do not paper over it**: apply the stated fallback and note it in the README.

| Probe | What to do (SDK calls from `llms.txt`/`sdk-reference.md` only) | Pass criterion | If it fails |
|---|---|---|---|
| **V1 Collateral conservation** | Create a 300 s market with `depositUsdc=25` at 300 / 2000 / 5000 bps; buy YES; read the vault token balance (`client.marketVault`) and YES/NO mint supplies (`spl-token getMint`) after every step | `vaultBalance ≥ max(yesSupply, noSupply)` at every step (allow ≤ 2 raw units dust) | STOP: the whole "fully funded" claim is wrong. Alert the owner; redesign payout statement; add per-pool cap `soldPayout ≤ vault` hard gate |
| **V2 Sold-payout accounting** | Compare `yesSupply − reserveYes_now − LP-held YES` against sum of test wallets' YES balances | Within 1% | Use wallet-sum from `getTokenLargestAccounts`/indexing, or cap by `yesSupply` (conservative) |
| **V3 Double claim** | After resolving YES: `claimWinnings` twice from one wallet | 2nd call fails or pays 0; balance correct | Keep UI single-flight; add on-chain balance re-check; document |
| **V4 Double resolve** | `resolveMarket` twice; and before `endTs` | 2nd fails harmlessly; early call fails | Rely on R-IDEM-1/2 locks only |
| **V5 LP withdrawal effect** | LP `withdrawLiquidity` (partial) *before* resolve with a user holding YES; then resolve YES, user `claimWinnings`; also try a buy after withdraw | YES holder still gets $1/YES; buy after full withdraw fails or is very expensive | Drop R-GUARD-2; rely on R-HALT + small seeds; disclose |
| **V6 Capacity & guardian** | For `depositUsdc` ∈ {25, 100, 250} × `initialPriceBps` ∈ {300, 2000, 5000}: read `reserveYes/No`, `lZero`, `quoteSwap` premium for payouts {50, 100, 200, 500}; then do a guardian-style buy and re-quote | Table logged; choose the seed so a 100% $500 cover costs ≤ 35% of payout; guardian buy moves quote as `quoteSwap` predicted (±1%) | Raise seed / lower demo payout cap; cut R-GUARD-1 |
| **V7 Phoenix candles** | `GET /v1/candles_v2/SOL?timeframe=1m&from=…&to=…&limit=…` | Fields + basis documented (mark vs trade); low/high usable | Mark `needs_review` path only (R-DATA-2) |
| **V8 Phoenix freshness** | Log `stats/latest` fields; is there a timestamp/slot? Poll 60 s | A freshness signal exists, else rely on our `fetchedAt` + `mark-price.slot` | Use `fetchedAt` only |

Also add **invariant assertions inside `smoke-devnet.ts`** (run on every smoke): I1 `vault ≥ max(yesSupply, noSupply)`; I2 `resolve` idempotent; I3 `soldPayout ≤ vault`; I4 keeper SOL ≥ floor.

### 5.3 Stress simulation script — `scripts/stress-sim.ts` (Phase 5 gate)

Pure TypeScript, deterministic seeded RNG, uses `marketState`/`quoteSwap` from the kit's **unmodified** `pm-amm-helpers.ts` on real-shaped `MarketAccount` fixtures captured from probe V6 (so the seed→depth mapping is real, not assumed). A reference prototype of the curve and scenarios is at `/workspace/airbag/solvency-sim/sim.cjs` — port its scenario loop, replace its `newPool()` seed mapping with the V6 fixtures.

Runs S1–S8 (§3.3) plus 5,000 random GBM paths (σ ∈ {0.5, 0.85, 1.5, 3.0} × buyer arrival rates), with the RISK gates **on** and **off** (report both).

| # | Pass criterion (gates on) |
|---|---|
| P1 | I1: `soldPayout ≤ vault` and `vault ≥ max(yesSupply,noSupply)` hold at every step of every path |
| P2 | No pool's counterparty loss exceeds its seed (tolerance 1e-6) |
| P3 | S1/S3: `Σ loss ≤ deployed ≤ 0.8·capital` and per-side `≤ 0.5·capital`; every YES holder paid 100% of face |
| P4 | CRISIS fires within one tick of the trigger; zero sales after it; zero pool creations after it |
| P5 | S5: gate blocks the stale-price buy, or the executed buy has `price ≥ 0.85·p_model`; 95% CI of informed-buyer mean P&L ≤ 0 |
| P6 | S6: zero app-sales after touch; direct-chain loss ≤ keeper liquidity left in the pool |
| P7 | S4/S8: resolution outcome identical to the ground-truth path in 100% of runs |
| P8 | Prints a table of gates-off vs gates-on losses (judges/README can cite the *relative* improvement, not invented absolutes) |

Exit code non-zero on any fail. Add `"stress": "tsx scripts/stress-sim.ts"` to `package.json` and run it in the Phase 5 gate and every Phase 8 cycle that touches pricing/risk code.

### 5.4 Phase 5 additions — adversarial (Vitest/API + Playwright), each with a regression test

| ID | Scenario | Pass criteria |
|---|---|---|
| A1 | Forged `liqPrice`/`collateral`/strike in the client body of every API route | Ignored; server values used; 400 on missing selectors |
| A2 | Tampered/expired/replayed `quoteId` to `/api/cover/market` | 401/409; no market created; no keeper tx |
| A3 | Hammer `/api/cover/market` (100 calls) | ≤ 5/min/IP and ≤ 12/hr global succeed; keeper SOL/USDC delta ≤ budget |
| A4 | `/api/sim/wick` against a non-`:D` market; with `DEMO_SIM_ENABLED=false`; against a real expired market | Rejected; no state change in real min/max; never resolves |
| A5 | 50 parallel `/api/keeper/tick` around `endTs+2s` | Exactly one `resolveMarket` signature; the rest no-op success |
| A6 | Phoenix mock **in unit tests only**: 429 + `Retry-After`, stale sample, divergence 3%, 15% one-sample spike | Sales halt at 10 s; CRISIS at 30 s; spike quarantined; no false touch; **no mocking in smoke/integration** (existing rule) |
| A7 | Position closed after cover purchase | Policy still shows parametric payout; UI copy states "pays on price touch"; excluded nowhere unfairly |
| A8 | Wallet holding YES > 1.0× margin (direct on-chain buy) | Marked "over-insured/unverified"; excluded from traction/share card |
| A9 | Post-touch buy attempt through the UI | Disabled; API 409 |
| A10 | Direct-on-chain stale-price buy (devnet, funded burner) | Guardian/pull-liquidity reduces edge as per V5/V6; loss ≤ seed |
| A11 | Keeper restart after touch, with and without store | Touch persisted or backfilled; resolves YES |
| A12 | Keeper SOL below floor / store unreachable | Sales halt with banner; resolution continues if possible |
| A13 | Secret scan on client bundle, API error bodies, `/api/keeper/state` | Zero keys/secret-key material |

### 5.5 "Solvency & Safety" section for the README / demo (judge-readable — paste as-is, trim if needed)

> ## Solvency & Safety
> **How every Airbag is funded.** Each cover is a position in its own pm-AMM market with its own on-chain vault. Winning tokens redeem 1:1 for USDC from that vault, so a cover can never promise more than the collateral already inside its market. There is no shared pool that can run dry, and one market's loss cannot touch another's.
>
> **What we can lose.** The other side of a cover is the keeper's seed (and any underwriters). Their loss is capped at what they put in. We cap total deployed capital at 80% of the keeper's funds and 50% per asset-direction, because all downside pools touch together in a crash.
>
> **When markets go wild.** We price off a volatility-aware model, stop selling when the price is within 0.5% of the strike, after a touch, or when the price feed is stale, and pause all new cover in a crash regime. Existing covers keep being tracked and settled.
>
> **No cheap cover.** We refuse to sell below 85% of our model's fair price, a keeper "guardian" re-prices stale pools, and the keeper pulls its own liquidity from pools near the strike. Cover size is capped by your verified Phoenix margin, never above 100%.
>
> **Honest limits.** Airbag pays on a price touch (parametric), not on your account's liquidation event. Resolution is by our keeper after expiry, with the price samples published and an open `verify-resolution` script anyone can run. This is devnet with play money; mainnet requires an audit.
>
> **Try to break it:** `npm run stress` (crash simulations), `npm test` (adversarial suite), `/api/keeper/state` (live health and proofs).

(Only ship statements that the Phase 3 probes V1/V3/V4/V5 actually confirmed. Delete or soften any sentence whose probe failed.)

---

## 6. Priority order (what fits before the Mon Dec 7, 6 PM CST freeze)

**Must-have (P0) — ship by Sat Dec 5 night:**
1. **Day-1 probes V1–V6 (Fri Dec 4 AM).** They can change the design. V1 failing is a stop-the-line event.
2. `RISK` config + `solvency.ts` + `regime.ts` + `model.ts` + sale gates (model floor, halt zone, post-touch halt, last-minute freeze, min distance, payout ≤ margin, capacity-limited quote, pool utilization stop, global/side caps, keeper SOL gate).
3. Server-side verification from Phoenix `trader/state`; HMAC quotes; strike whitelist; rate limits; sim-route lock; tick coalescing + atomic resolve lock + on-chain `resolved` check.
4. Touch sanity filters + extended proof object + freshness stamps + CRISIS regime (stale-feed halt).
5. Unit tests U1–U16, invariant assertions in `smoke-devnet.ts`, adversarial A1–A5, A9, A11–A13.
6. Safety badges + capacity line + the honest parametric line in the UI.
7. Seed size re-chosen from V6 so the demo cover is not 97% of its payout.

**Should-have (P1) — by Sun Dec 6:**
8. Price Guardian (R-GUARD-1) and keeper LP pull (R-GUARD-2) *if V5/V6 pass*.
9. `verify-resolution.ts` + candle backfill (R-DATA-2) *if V7 passes*.
10. Stress sim `scripts/stress-sim.ts` with P1–P8 in the Phase 5 gate; A6–A8, A10.
11. Over-insured flag and traction filtering; Underwrite timing locks + disclosure.
12. README "Solvency & Safety" section and safety panel (only the statements confirmed by probes).

**Nice-to-have (P2) — Mon Dec 7 AM only if everything above is green:** regime banner polish, extra scenario charts in the safety panel. **No new features after 6 PM Mon.** After the freeze: P0 bugfixes, tests, docs only.

**Post-hackathon (mainnet is out of scope until all of this is done):**
- Independent audit; bug bounty.
- A custom vault/program (breaks "zero Rust" — a v2 decision) for: per-position collateral, loss-capped payout tied to actual liquidation, enforced LP lock/withdrawal queue, per-wallet caps that can't be sybil'ed.
- Decentralized/multisig resolver with a dispute window and an oracle (Pyth on-chain adapter does not exist for pm-AMM today ✅ `sdk-reference.md` §4); authority transfer.
- Shared underwriting pool with a defined waterfall (pro-rata or ordered) and reserve fund; reinsurance; insurance-fund seeding from protocol fees.
- Mainnet caps (small notional, KYC-free but geo/compliance review), monitoring/alerting (PagerDuty-style) and incident runbook.

---

## 7. Config & env additions

`.env.example` (no secrets): `QUOTE_HMAC_SECRET=` (server), `DEMO_SIM_ENABLED=false` (true only on the demo deployment), `KV_REST_API_URL=`/`KV_REST_API_TOKEN=` (or `KEEPER_DB_PATH=` for SQLite), `KEEPER_MIN_SOL=1`, `GUARDIAN_BUDGET_USDC=100`. Never `NEXT_PUBLIC_` for any of them.

## 8. Honest limits (put the relevant ones in the README)

1. **Parametric, not indemnity.** Pays on a Phoenix price touch, not on your account's liquidation, margin or position state.
2. **Resolver trust.** The keeper decides the outcome after expiry. Proofs and a verifier reduce, not remove, the trust.
3. **Permissionless pools.** Our UI limits are not a boundary; direct on-chain users can ignore them. Loss per pool is bounded by its seed.
4. **Model risk.** `p_model` is a driftless reflection-principle estimate with assumed σ; fat tails exist. The floor and guardian reduce stale pricing, they don't make it perfect.
5. **Liveness.** If Phoenix, RPC or the keeper is down, sales pause and settlement can be delayed; funds are not lost but claims wait.
6. **Devnet, play money.** Phoenix reads are mainnet, cover is devnet mUSDC. Nothing here is audited.
7. **Basis risk.** Phoenix's liquidation uses its own margin model; our trigger approximates it with a 0.5% pre-liq buffer and mark/oracle touch.

## 9. Overrides of `CLAUDE_SPEC.md` / `CLAUDE_CONTINUOUS_PROMPT.md` (the only ones)

1. **Touch rule (§3.5 step 4, prompt §1.1):** keep min/max-of-mark-and-oracle one-touch, but apply R-TOUCH-1..4 (divergence, quarantine, oracle-only confirmation).
2. **Sale gating (new):** R-PRICE-1, R-HALT-1..3, R-VOL-1, R-SOLV-1..3 apply to *live* pools; the demo/`:D` pools are exempt only where §2 says so.
3. **Seed price (§3.4):** use `σ_eff` (R-PRICE-2).
4. **Seed size (§3.4 default 25):** subject to probe V6 and R-SOLV-5.
5. **Underwrite tab (§3.6/§5.5):** add R-LP-1/2 disclosure and timing locks.
6. **Routes:** add `/api/cover/quote`; `/api/keeper/state` gains health + proof fields; `/api/keeper/tick` gains coalescing + atomic lock.
7. **README (§7 of spec / Phase 7):** add the §5.5 section.
8. **Phases:** add Phase 1.5 and the test additions of §5.1–§5.4; stress sim is part of the Phase 5 gate.

Nothing else changes: brand, hero copy, Logo #4, theme, floor items, token-free scope, cluster guard, honesty rules.
