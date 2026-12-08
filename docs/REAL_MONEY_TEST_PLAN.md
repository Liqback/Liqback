> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# Airbag: Real-Money Test Plan

Written Sat 5 Dec 2026, 1:15 PM CST, by Grok Bot for Nathan.

**What was reviewed**
- Airbag app/keeper code at commit `25a20e7` (12:55 PM CST). This includes the dev's P0-1 push from 12:41 PM CST.
- The live devnet site, and the keeper worker at `airbag-keeper.fly.dev`.
- On-chain state of every keeper pool on the pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (devnet).

**Bottom line: do not put real money in yet.**
- On the build as it stands, an attacker with a public SDK and a one-minute price feed can take most of every pool's seed. In the backtest that is 75–85% of LP capital in every market regime we tried, including a calm sideways month.
- Two fixes stop most of it: **pull liquidity the moment a pool is touched** (proven to work on devnet; see §1.1) and **a halt zone plus model price floor before the touch**.
- One more fix stops users being wrongly paid nothing: **resolve from a time-bounded candle window and never resolve NO without full coverage**.
- Until those three are in and pass the tests in §3, the only safe real-money step is the $20 dry run in §5, with the keeper as the sole buyer.

---

## 0. How this was tested: tested, reviewed only, and not tested

| Area | Method | Status |
|---|---|---|
| Live API (Vercel and the Fly worker) | Read-only HTTP probes: validation, size limits, errors, CORS, headers, rate limits, auth on write routes. One non-spending market request (refused at the "uninsurable / no Phoenix position" stage). One gas request to a random wallet (409, nothing spent). | **Tested** |
| On-chain solvency of all 179 keeper pools | Read every market account, vault and mint (`devnet-probe/chain-audit.cjs`, `holders.cjs`) | **Tested** |
| pm-AMM program behaviour | `simulateTransaction` with sigVerify off and the keeper as fee payer. Nothing was signed or sent, and no keeper funds moved. Covers 20 scenarios (§1, §3.3), including re-resolve, early resolve, non-authority resolve, double claim, over-claim, post-resolution swap, dust/huge swaps, fee-recipient spoofing, and full LP withdraw on an open pool. | **Tested (simulated)** |
| Economic attacks | New adversarial backtest on real Binance 1-minute data, 7 regimes, 4 seeds (`regime-backtest/adversarial.cjs`, `results/adversarial.md`) | **Tested (simulation)** |
| Settlement, touch rule, resolver, recycle, limits, demo sim, gas, store | Line-by-line code read of 25 files (`airbag-realmoney-review/snap/`) | **Reviewed only** |
| Repo test suite | Not run. I read the code through the GitHub API without cloning, and the box has no checkout or devnet SOL. | **Not tested**: the dev or a cloud agent should run it (Session block A) |
| Creating our own pools and real buys | No devnet SOL: the RPC faucet is closed and faucet.solana.com needs a captcha. I deliberately did not take SOL from Airbag's gas endpoint, because that spends keeper funds. | **Not tested** |
| Independent re-check of every past resolution against Phoenix candles | Not done. Most past pools are demo pools with simulated wicks, so the check would be noisy. | **Not tested**: part of §3.2 |
| Load and chaos on the live keeper | Not done on purpose: it would spend keeper SOL or rate-limit judges | **Not tested**: run on a staging keeper (§3.5) |

---

## 1. Ranked bugs and risks

Severity scale:
- **CRITICAL**: loses user or LP money at real scale.
- **HIGH**: loses money under plausible conditions, or blocks the product.
- **MEDIUM**: hardening.
- **LOW**: hygiene.

### 1.1 CRITICAL: pools stay open at a stale price after a touch (post-touch sniping)

**Evidence**
- *Code.* `core.ts runTick` (lines ~195–205) records the touch and publishes it: a memo on-chain and `/api/keeper/state` `touched:true`. It never calls `withdrawLiquidity`, never re-prices, and never pauses. The keeper's only liquidity action is `recycleSeed` **after** resolution (`resolver.ts:226`).
- *Program.* pm-AMM swaps are allowed until `endTs`, with no oracle and no pause (simulated: swaps fail only after resolution, error 6000).
- *On-chain, simulated against a live keeper pool.* Pool `ABG:SOL:UP:56.4900:…` has a seed of 5,000 mUSDC and a 3% start price. Trades with a known touch:

  | Spend | YES received | Profit once touched |
  |---|---|---|
  | 1 mUSDC | 31.86 | ≈ +31× |
  | 100 mUSDC | 1,229.9 | **+1,130** |
  | 999 mUSDC | 3,399 | **+2,400** |

- *Backtest* (Tier B, $1,000 LP, 4 seeds). An as-built LP facing a sniper that buys after the public touch loses 74–81% in every regime. That includes the calm June-2025 month, where honest-only flow makes **+54%**.

**Fix (exact)**
1. In `runTick`, in the same tick as a touch and **before** `publishTouchProof`, call `client.send.withdrawLiquidity(pda, keeperShares)` for all keeper LP shares. Then `redeemPair` the returned YES+NO back to USDC.
   - Proven feasible on devnet (simulated). The full withdraw on the open pool returned 4,999.999999 YES + NO.
   - A buyer's 100 mUSDC swap in the same tx after it then failed with `6004 InsufficientLiquidity`.
   - `redeemPair` returned the USDC.
2. Withdraw first, then publish. Today the memo goes out first, and that is the signal snipers use.
3. Priority fee on the withdraw tx, plus one retry per tick until it lands. The page alerts if it has not landed 10 seconds after the touch.
4. The UI must show "pool closed: touched, pays out at expiry" and stop quoting.

**Caveat (backtest).**
- A pull that lands one minute late is worth nothing (FIX_PULL_1MIN ≈ AS_BUILT), because the sniper acts in the touch minute.
- Pull-on-touch alone does **not** stop a bot that sees the wick on a CEX before Phoenix does (see 1.2).

### 1.2 CRITICAL: pre-touch latency arbitrage (bots that see the wick first)

**Evidence**
- *Backtest.* A bot that knows the next minute of price (Binance leads the Phoenix mark and oracle) and buys YES up to 0.90 just before the touch takes 650–970 USD out of a $1,000 LP book.
  - Loss is 75–82% of LP capital in **every** regime, as-built and with pull-on-touch alone.
  - With a 2-minute oracle lag it is no better.
- *Root cause.* The pool price only moves when someone trades. Nothing ties it to spot distance-to-strike, and the code has none of the spec's guards: R-HALT, R-GUARD, R-PRICE, R-VOL, R-SOLV-3 (see `SOLVENCY_ANTIGAMING_SPEC.md`).

**Fix (exact)**, as modelled in `FIX_ALL` (all in the keeper tick):
1. **Halt zone.** When spot is within `HALT_PCT = 1.0%` of strike (use the max of mark and oracle for DN, the min for UP), withdraw all keeper liquidity. This is the same call as in 1.1.
2. **Crisis pull.** If any feed moves ≥ 2.5% in 5 minutes on an asset, pull every pool on that asset and open none until 15 minutes are calm.
3. **Model floor.** Before selling, if the pool price is below the barrier-touch model price (`touchProbability` in `barrier.ts`, with σ = max(base σ, 1.25 × 15-minute realized σ)), do not sell. Either re-seed at the model price or refuse.
4. **Caps.** Global deployed ≤ 80% of capital and per-side ≤ 50%, as already in `limits.ts`. Add a per-asset cap of ≤ 40%.

**Result in backtest (FIX_ALL)**

| Scenario | LP result, 7 regimes |
|---|---|
| Honest flow | −5% to +27% |
| Same bot (1-min foresight) | −11% to +23% |
| 2-min oracle lag | −14% to +13% |

- Worst days are −24% (FTX) and −32% (Aug 2024).
- So FIX_ALL takes this from "LP wiped" to "risky but survivable". Real money still needs the small caps in §5.
- The residual exposure is the lag between Binance and Phoenix. Measure it on devnet (§3.3 D9) before choosing `HALT_PCT`.

### 1.3 CRITICAL: payouts wrongly withheld (NO resolution) after keeper downtime or a candle error

**Evidence (code)**: `resolver.ts resolveIfDue`, lines 107–160.
- **Fixed-size window.** `fetchCandles(symbol, minutes)` asks for the **latest** `window + 3` one-minute candles (via `limit`) rather than the pool's `[createdAt, endTs]` window. If resolution runs more than ~3 minutes after `endTs` (keeper down, Fly restart, RPC outage, region failover), the window slides past the touch. With no live receipt, it then resolves **NO**.
- **Candle fetch failure.** On a candle fetch error (`catch` at line 135) it logs and **still resolves NO**.
- **Partial candles.** Candles that only partly overlap the window are ignored. For a 5-minute window that leaves up to ~26% of the window unchecked.
- **Several writers.** There is no single-writer lease. A Vercel preview, or the in-process fallback using the `/tmp` store, can act as a second keeper on the same key with a different view of touches.

**Evidence (backtest)**
- The keeper is taken offline from 20 minutes before the worst hour of each regime (no sniper, honest flow only).
- With a 60-minute outage: 0.5 wrong-NO pools per crash (Aug 2024).
- With a 240-minute outage: 0.5–1.75 wrong-NO pools per crash (FTX, Aug 2024, Feb 2025, Dec 2026).
- With the fixed resolver: **0 in every case**.
- *Not modelled*: the fetch-error and partial-candle cases, which are certain from the code.

**Fix (exact)**
1. Use `GET /v1/candles/{sym}?timeframe=1m&startTime={createdAt-60}&endTime={endTs+60}`. Phoenix supports this; today's code uses only `limit`. Include the partial first and last candles, or use 1-second data for the edges.
2. **Never resolve NO unless the candle coverage is complete** (count == expected minutes, no gaps). Otherwise return `"retry"` and page someone. Delete the "still resolve" path after the catch.
3. Resolve no sooner than `endTs + 120 s`, so the last candle is final.
4. Add a single-writer lease (a Redis/Upstash key with TTL, or a Fly volume lock) and refuse to run ticks without it. Set `NEXT_PUBLIC_KEEPER_URL` everywhere so no in-process keeper runs.
5. Run an independent verifier job (§6) that re-derives YES/NO for every resolved pool from candles plus memos and alerts on any mismatch.

### 1.4 CRITICAL for mainnet (HIGH on devnet): demo pools are funded from the real seed, and the wick is public

**Evidence (code, verified live)**
- `DEMO_SIM_ENABLED` defaults to true in env and in `fly.toml`.
- Demo pools are real pm-AMM pools seeded from the same keeper float (`COVER_SEED_USDC`, default 5000, `seedFor = min(seed, 50% of balance)`, `core.ts:392`).
- Demo creation skips the Phoenix position check.
- `POST /api/sim/wick` is public (10/min/IP). It returned 404 for unknown pools and 403 for a pool it would not wick (verified).

**Attack**: open a demo pool, buy YES through the SDK, call the simulated wick, then claim. This drains the float.

**Fix**
- Mainnet build: `DEMO_SIM_ENABLED=false`, hard-coded. Refuse to start if it is true and the cluster is mainnet.
- Devnet: demo pools come from a separate small keeper or budget (e.g. 250 mUSDC) and a separate key.
- The sim wick works only on pools whose **only** buyer is the requesting burner. The program cannot enforce this, so the keeper must check holders before wicking.

### 1.5 HIGH: a touch can fire from any single feed

**Evidence (code)**: `barrier.ts` lines 40–85.
- A DN touch is the **minimum** of Phoenix mark, Phoenix oracle and Pyth. An UP touch is the maximum.
- Pyth is used up to a 2% confidence ratio with no `publish_time` staleness check.
- The tick `ts` is the local fetch time, not the source's.
- So one bad print on any feed pays every pool on that side. A Pyth glitch on mainnet means a full payout to whoever bought.

**Fix**
- Require either (a) the Phoenix **mark**, which is the liquidation source the product insures against, or (b) 2-of-3 feeds within 0.3% of each other.
- In both cases require **persistence over 2 consecutive samples** at least 2 s apart.
- Reject Pyth if `now − publish_time > 10 s` or conf/price > 0.5%.
- Store the source timestamps in the touch proof.

### 1.6 HIGH: one hot key is resolver, LP and fee payer, on an unaudited, upgradeable program

**Evidence**
- `KEEPER_SECRET_KEY` (pubkey `DQH1…YDn`, 8.7 SOL at ~1 PM CST) signs pool creation, resolution, LP withdraw and claims.
- pm-AMM is a third-party program and is upgradeable.

**Fix**
- Mainnet: a separate resolver key (hardware or KMS) and an LP vault key.
- Keep only the minimum hot balance; sweep everything else to a multisig daily.
- Pin the pm-AMM program hash, and alert on any upgrade (`getAccountInfo` of the programdata, compare slot and hash) and auto-pause on upgrade.
- Get the pm-AMM version reviewed, or at least read upstream's recent fixes. Upstream `sparkfun-labs/pm-amm` fixed a market-authority front-run in vault launches on 15 Oct 2026. Confirm our create path is not affected.

### 1.7 HIGH: users must claim their payouts themselves, and burner keys live in localStorage

**Evidence**
- *On-chain.* **8,465 mUSDC** of winning tokens sit unclaimed across 27 resolved pools (`stranded.json`; test wallets).
- *Code.* Burner secret keys sit in `localStorage` (`useBurnerWallet.ts`). Clearing the browser loses the payout, and any XSS steals it.
- *Live site.* There is no CSP.

**Fix**
- Keeper auto-claim: claim on behalf of the holder where the program allows, or at least push a notification.
- Real money only with a real wallet (Phantom, Backpack). Disable burners on mainnet.
- Add a strict CSP (§1.11).

### 1.8 HIGH (hackathon availability): pool creation is easy to DoS, and position ownership isn't proven

**Evidence (code)**: `limits.ts`.
- The global pool cap is 12/hour and the per-IP cap is 6/hour (5/min), so two IPs exhaust the hour and judges see "busy".
- The Phoenix "position" check accepts any public trader address, so it proves no ownership.
- Rent is 0.0278 SOL per pool and can't be reclaimed. Sustained abuse costs ≈ 8 SOL/day until the 1 SOL reserve stops all creation.

**Fix**
- Require a signed message from the authority wallet. This proves ownership and becomes the rate-limit key.
- Give judges their own allow-listed token.
- Reuse an existing pool for the same (asset, side, strike bucket, expiry) instead of creating a new one.

### 1.9 MEDIUM: `recycleSeed` marks a pool "claimed" after non-network errors

**Evidence (code)**
- `resolver.ts:226–247`: any error that isn't rate, 429, blockhash, timeout or fetch counts as success.
- In simulation, the keeper's post-resolution withdraw and claim failed with `AccountNotInitialized`, because the keeper's YES ATA did not exist. That error would be swallowed, and the pool marked `residualsClaimed=true` with funds left behind.
- The recycle only looks back 24 hours, one pool per tick.

**Fix**
- Treat only `NoResidualsToClaim` (6011) and "nothing to claim" as done.
- Create ATAs idempotently before claiming.
- Run a daily sweeper over all resolved pools older than 24h whose vault is above zero.

### 1.10 MEDIUM: dust swaps round in the buyer's favour, and swaps need ~650k compute units

**Evidence (simulated, open pool at 3%)**

| Spend | YES received | Fair (incl. 2% fee) | Over-delivery |
|---|---|---|---|
| 0.000001 mUSDC | 0.00585 | ≈ 0.000033 | ≈ 180× |
| 0.001 mUSDC | 0.0385 | 0.0327 | +18% |
| 1 mUSDC and up | | | normal |

- Each swap used ~650k compute units.

**Impact**
- Small per transaction: the compute units limit it to about 2 swaps per tx.
- But it compounds with 1.1 after a touch. It is also a program bug to report upstream.
- Clients that don't set a compute-budget instruction (the default is 200k per instruction) will fail.

**Fix**
- Keeper-side: refuse to quote under 0.01 USDC.
- Ask upstream for a minimum trade size and rounding in the pool's favour.
- Make sure the SDK and our client set `ComputeBudgetProgram.setComputeUnitLimit(800_000)`.

### 1.11 MEDIUM: web hardening

**Evidence (live)**
- The site sends `access-control-allow-origin: *` on the API.
- It sends no CSP, `X-Content-Type-Options` or `Referrer-Policy`, and has no `robots.txt`.
- `KEEPER_TICK_SECRET` is unset, so `POST /api/keeper/tick` is unauthenticated. It is coalesced, so the risk is low.
- `/api/health`, `/stats`, `/proof` and `/safety` return 404 (docs and links point at some of them).

**Fix**
- Restrict CORS to the site origin.
- Add a CSP of `default-src 'self'`, with `connect-src` limited to the RPC, Phoenix and the keeper.
- Add `nosniff` and `strict-origin-when-cross-origin`.
- Set `KEEPER_TICK_SECRET`.
- Add `/api/health` (keeper heartbeat age, SOL, mUSDC, open pools, lease holder).

### 1.12 MEDIUM: there is no mainnet profile

`assertDevnet` and the mainnet RPC refusal block mainnet, which is good. But a seed default of 5000 per pool and 16 open pools is far too much for a first real-money step.

**Fix**: add a `PROFILE=mainnet-beta` with the caps in §5, all required (no defaults), and a kill switch.

### 1.13 LOW

- The gas endpoint has no per-IP limit; it is bounded at 0.25 SOL/day.
- The `/gas` worker path takes no caller.
- Quotes are client-side from the on-chain price (`SLIPPAGE_BPS` 100, `QUOTE_TTL_MS` 20 s). There is no server quote and so no HMAC. That is acceptable because the program enforces `minOut`, but the UI must always pass `minOut`.

### Verified OK (no action)

**Live site**
- Malformed JSON → 400. Body over 4 KB → 413.
- Bad symbol, negative price, or out-of-range `movePct` → 400.
- Errors are redacted. No RPC keys are in the bundle.

**Program (simulated)**

| Check | Result |
|---|---|
| Re-resolve | 6000 |
| Non-authority resolve | 6008 |
| Resolve before `endTs` | 6003 |
| Second claim in the same tx | fails (ATA closed) |
| Claim of 2× the balance | pays only the balance |
| Swap after resolve | 6000 |
| Fee-recipient spoof | 6008 |
| u64-max buy | fails in the token program |

**On-chain**
- On all 178 resolved keeper pools, vault ≥ winning supply.
- Outcomes: 98 YES, 80 NO, 1 open. No pool was left unresolved past `endTs`.

---

## 2. Invariants that must always hold

Turn each one into a unit or property test, an on-chain check, and a production alert (§6).

| # | Invariant |
|---|---|
| I1 | For every resolved pool: `vault_usdc ≥ winning_supply − claimed`. |
| I2 | For every open pool: `vault_usdc ≥ max(yes_supply, no_supply)` held by others, i.e. the worst case is always backed. |
| I3 | A pool resolves YES **iff** a qualifying touch (§1.5 rule) happened in `[createdAt, endTs]`. A NO needs complete candle coverage of that window. |
| I4 | After a touch is detected, no swap lands on that pool. Keeper LP shares = 0 within 10 s (target: same slot as detection). |
| I5 | While spot is within `HALT_PCT` of strike or the asset is in crisis, keeper LP in the pool = 0 and no new pool opens. |
| I6 | Pool sale price ≥ model touch probability × (1 + markup) at the moment of sale. |
| I7 | Deployed seed ≤ 80% of capital globally, ≤ 50% per side, ≤ 40% per asset, ≤ per-policy max payout. |
| I8 | Exactly one keeper holds the lease. Ticks without the lease do nothing. |
| I9 | Every resolution has a resolve signature and either a touch memo or a stored candle coverage proof. |
| I10 | `residualsClaimed=true` ⇒ the keeper's LP shares and winning tokens in that pool are 0 on-chain. |
| I11 | The program binary hash equals the pinned hash. Otherwise, everything is paused. |
| I12 | Keeper SOL ≥ reserve, so it can always pay for resolves and pulls. |
| I13 | The total paid out to any one wallet in 24h ≤ the per-wallet cap. |
| I14 | Kill switch on ⇒ no create, no sell. Resolves and pulls still run. |

---

## 3. Test matrix

Status key: **NEW** = write it. **EXISTS?** = the dev confirms whether a test exists.

### 3.1 Unit

| ID | Target | Case | Expected |
|---|---|---|---|
| U1 | `resolveIfDue` | Resolve 10 min late, touch at minute 1 of a 5-min pool, no memo | YES (today: NO, **fails**) |
| U2 | `resolveIfDue` | `fetchCandles` throws | `retry`, no resolve, alert (today: NO, **fails**) |
| U3 | `resolveIfDue` | Candles with 1 missing minute | `retry` |
| U4 | `resolveIfDue` | Touch only inside the partial first candle | YES |
| U5 | `barrier` touch rule | Single Pyth print below strike, mark and oracle above | No touch |
| U6 | `barrier` | Stale Pyth (`publish_time` −30 s) | Ignored |
| U7 | `barrier` | Mark below strike for 1 sample only | No touch until the 2nd sample |
| U8 | `runTick` | Touch detected | `withdrawLiquidity` called **before** `publishTouchProof` |
| U9 | Halt zone | Spot 0.9% from a DN strike | Pull, no sale |
| U10 | Model floor | Pool price < model | Refuse or re-seed |
| U11 | `recycleSeed` | `AccountNotInitialized` | Not marked claimed; ATA created; retried |
| U12 | `recycleSeed` | 6011 | Marked claimed |
| U13 | Limits | Per-policy, per-pool, per-asset, per-side, global caps | Each refuses at the boundary, +1 micro |
| U14 | Kill switch | On | Create/sell refused; resolve/pull run |
| U15 | Env | `PROFILE=mainnet-beta` with `DEMO_SIM_ENABLED=true` | Refuses to start |
| U16 | Lease | Second keeper instance | No-op ticks |

### 3.2 Property and fuzz

These are as important as the unit tests: property tests catch the slow leaks.

| ID | Property |
|---|---|
| P1 | Pool math (`base(u)=uΦ(u)+φ(u)`, `L_eff=L0·√(T−t)`, 2% fee). For random seeds, prices, times and trade sequences: I2 holds, the price stays in (0,1), and buy then sell never returns more than was paid (no free round-trip). |
| P2 | Rounding. For trade sizes from 1 micro to the max: received ≤ fair + 1 micro (catches §1.10). |
| P3 | Resolver. For random 1-second paths and random keeper outages (0–6 h), resolved side == ground truth or `retry`. Never a wrong NO, never a wrong YES. |
| P4 | Touch rule. Random three-feed paths with injected glitches (1 sample, 1 feed, ±5%) give no touch. Sustained crosses on the mark give a touch. |
| P5 | Limits. A random sequence of create, buy, resolve and recycle never breaks I7. |
| P6 | Store. Kill the process (SIGKILL) at random points of a tick, restart, and replay: no double resolve, no lost touch, I9 and I10 hold. |
| P7 | Resolution verifier. For every devnet pool resolved during the soak, an independent script re-derives YES/NO from Phoenix candles (`startTime`/`endTime`) plus memos. Zero mismatches. |

### 3.3 Devnet integration

Use a dedicated test keeper key and its own mUSDC. **Never** use the production keeper's SOL for tests.

| ID | Scenario | Pass |
|---|---|---|
| D1 | Full happy path: create → buy (real wallet) → no touch → NO → LP recycle | Balances reconcile to the micro-unit |
| D2 | Touch path: create → buy → touch (real price) → pull lands → YES → claim | I4 holds. Payout = YES balance |
| D3 | Sniper after touch: second wallet tries to buy 1 s, 5 s and 30 s after the touch | All fail with `InsufficientLiquidity`. Already shown in simulation; repeat live. |
| D4 | Pull race: buyer tx and keeper pull in the same slot (Jito bundle or spam) | Measure: % of slots where the buyer lands first. Must be < 1%, else add a pre-emptive halt. |
| D5 | Keeper killed 30 min across a touch and an expiry | Resolves YES after restart (fixed resolver) |
| D6 | Phoenix candles API returns 500 / times out | No resolve; alert fires; resolves after recovery |
| D7 | RPC failover (primary down mid-resolve) | Same outcome, no double send |
| D8 | Two keepers started | One holds the lease; the other no-ops |
| D9 | **Latency study**: log Binance trade time vs Phoenix mark vs oracle vs Pyth for 72 h | Distribution of lead times. Sets `HALT_PCT` and the crisis threshold. |
| D10 | Program upgrade alert: point the monitor at a test program and upgrade it | Pause in < 60 s |
| D11 | Dust and huge buys (1 micro, 0.001, 999, u64 max) | Matches §1.10 table; UI refuses < 0.01 |
| D12 | Claim after clearing the browser (burner) | Documents the loss; mainnet uses a real wallet only |

### 3.4 Adversarial (red team, devnet, our own wallets only)

| ID | Attack | Expected after fixes |
|---|---|---|
| A1 | Post-touch snipe through the SDK | Fails (pool empty) |
| A2 | Pre-touch CEX-lead bot: buy when Binance is within 0.3% of strike | Halt zone already pulled; refused |
| A3 | Demo wick drain (§1.4) | Mainnet: route absent. Devnet: refused when other holders exist |
| A4 | Single-feed glitch (fake Pyth via a local mock) | No touch |
| A5 | Pool-creation DoS from 2 IPs | Judges' token still works; signed-authority limit holds |
| A6 | Fee-recipient spoof / wrong accounts | 6008 (simulated OK) |
| A7 | Double claim / over-claim / claim the other side | Fails (simulated OK) |
| A8 | LP withdraw run near strike | Keeper pulls first; passive LPs are told pro-rata risk (backtest: stayers lose 0.71 per $ either way) |
| A9 | Correlated crash across SOL, BTC and ETH | Per-asset and global caps hold; book loss ≤ 15% (backtest FIX_ALL worst −16% max drawdown in the FTX 3-asset run) |

### 3.5 Chaos (staging keeper on Fly, its own key)

- Kill -9 every 10 min for 24 h.
- Block egress to Phoenix for 15 min.
- Throttle the RPC to 429 at 50%.
- Fill the disk.
- Skew the clock ±90 s.
- Pass if: invariants I1–I14 hold throughout, and no wrong resolution.

### 3.6 Load

- 200 concurrent quote reads, and 20 creates/min against staging.
- 1,000 buys/h spread over 16 pools.
- Pass if:
  - p95 tick ≤ 2 s;
  - touch-to-pull ≤ 10 s at p99;
  - no missed resolutions;
  - RPC 429s are absorbed with no wrong outcome.

### 3.7 Economic backtest (re-run after each pricing change)

- `cd /workspace/airbag/regime-backtest && SEEDS=8 node adversarial.cjs`.
- Gate: in every regime, `FIX_ALL` with `preBot1m+sniper` has LP P&L ≥ −15% and worst day ≥ −10% at the chosen caps.
  - Today it is −11% to +23%, with worst days down to −32% (Aug 2024).
  - So cut per-pool size, or widen `HALT_PCT`, until the gate passes.

---

## 4. Current backtest numbers (real Binance 1m data, 4 seeds)

LP P&L % on a $1,000 book (Tier B: $250 seed, $25 max cover). Full tables are in `regime-backtest/results/adversarial.md`.

| Regime | As-built, honest | As-built, sniper | As-built, pre-touch bot | FIX_ALL, honest | FIX_ALL, bots | FIX_ALL, bots + 2m oracle lag |
|---|---|---|---|---|---|---|
| FTX Nov 2022 | −33 | −79 | −82 | −2 | −11 | −14 |
| Aug 5 2024 crash | −9 | −74 | −77 | −5 | −11 | −11 |
| Jan 2025 pump | −7 | −81 | −79 | +7 | +7 | +3 |
| Feb 2025 bear | +15 | −76 | −80 | +19 | +15 | +12 |
| Jun 2025 sideways | +54 | −75 | −75 | +27 | +23 | +14 |
| Last 30 days | +34 | −77 | −77 | +25 | +16 | +10 |

**Correlated 3-asset book** (SOL + BTC + ETH, $5,000):

| Regime | As-built, bots | FIX_ALL, honest | FIX_ALL, bots |
|---|---|---|---|
| FTX | −80% | +5% | −3% |
| Aug 2024 | | | −2% |
| Last 30 days | | | +23% |

**Keeper outage across the worst hour** (wrong-NO pools per crash):

| Outage | As-built | Fixed resolver |
|---|---|---|
| 5–15 min | 0 | 0 |
| 60 min | up to 0.5 | 0 |
| 4 h | 0.5–1.75 | 0 |

**LP withdraw run**: pro-rata accounting means stayers lose 0.71 per $ whether or not others leave. Fast LPs just move the loss onto passive ones. The Earn page must say so.

**Model limits**
- 1-minute bars; the bots are perfect-foresight; no Phoenix-specific lag data (D9 fixes that); honest demand is Poisson.
- Treat the numbers as directional, not as forecasts.

---

## 5. Staged rollout

### Stage 0: fixes in, devnet soak (≥ 7 days continuous)

Entry: §1.1–1.5 and 1.9 fixed; U1–U16 and P1–P6 green; D1–D11 passed.

During the soak:
- The red-team bot (A1–A4) runs on our own wallets every hour.
- The independent verifier (P7) runs on every resolution.
- Chaos (§3.5) runs for the first 48 h.

Exit criteria:
- 0 wrong resolutions.
- 0 invariant breaches.
- Touch-to-pull p99 ≤ 10 s.
- 0 successful red-team trades.
- The D9 latency study is done.

### Stage 1: $20 mainnet dry run (team wallets only, 1–2 days)

**Setup**
- `PROFILE=mainnet-beta` and `DEMO_SIM_ENABLED=false`. Burners off.
- A fresh keeper key holding $20 USDC + 0.3 SOL. The resolver key is separate.

**Caps**

| Cap | Value |
|---|---|
| Seed per pool | $5 |
| Max payout per policy | $2 |
| Open pools | 2 |
| Global deployed | $15 |

**What to do**
- Allow-list the team wallets.
- Run D1 and D2 by hand, plus one forced keeper restart across an expiry (D5).

**Exit**: every cent reconciled (spreadsheet of tx signatures), the verifier matches, and the alerts fired in a drill.

### Stage 2: capped beta (invite-only, 2–4 weeks)

**Caps** (enforce all of them in code; refuse at the boundary):

| Cap | Value |
|---|---|
| Per policy | max payout $25 |
| Per wallet | $100 open payout; $250/24h |
| Per pool | seed ≤ $100 |
| Per asset | ≤ 40% of capital |
| Per side | ≤ 50% |
| Global | deployed ≤ 80% of a $1,000–2,000 book; ≤ 16 open pools |
| Daily loss stop | book down 10% in 24h ⇒ auto-kill switch, page the team |

**Kill switch**
- An `ADMIN_KILL=1` env var, plus an on-chain-free admin endpoint behind `KEEPER_ADMIN_TOKEN` and an IP allow-list.
- It stops create and sell, and pulls all LP immediately. Resolves and claims keep running.
- Drill it once a week.

**Scale-up rule**: double the caps only after 2 clean weeks, with the backtest gate (§3.7) re-passed at the new size.

### Stage 3: public (later)

Needs:
- Audit of the keeper plus a review of the pm-AMM version.
- Resolver on KMS or multisig.
- Insurance-fund sizing from 4 weeks of beta data.
- Terms and jurisdiction review.

---

## 6. Monitoring and alerts

Page means phone or Slack page. Warn means channel only.

| Signal | Threshold | Level |
|---|---|---|
| Keeper heartbeat (last tick age) | > 30 s warn, > 120 s page | Page |
| Touch → pull landed | > 10 s | Page |
| Swap observed on a touched pool (I4) | any | Page + auto-kill |
| Resolution verifier mismatch (I3) | any | Page + kill new sales |
| Resolve overdue (`now > endTs + 10 min`, unresolved) | any | Page |
| Candle coverage incomplete at resolve | any | Warn (the retry path) |
| Vault < worst-case liability (I1, I2) | any | Page + kill |
| Keeper SOL | < 2× reserve warn, < reserve page | Page |
| Keeper USDC float | < 2 pools' seed | Warn |
| Book P&L 24h | < −5% warn, < −10% auto-kill | Page |
| Deployed vs caps (I7) | > 90% of any cap | Warn |
| Program upgrade (I11) | hash change | Page + kill |
| Feed divergence (mark vs oracle vs Pyth) | > 0.5% for 10 s | Warn; > 2% suspends touches pending 2-of-3 |
| Lease holder change (I8) | any | Warn |
| Unclaimed winnings older than 24h | > $50 | Warn (notify users) |
| API 5xx rate | > 2% over 5 min | Warn |
| Rate-limit refusals for judges or allow-listed users | any | Warn |

**Where**
- A `/api/health` JSON endpoint, polled by a cheap external pinger (Better Stack or UptimeRobot) every 30 s.
- A verifier cron (GitHub Action or Fly machine) every 5 min.
- Alerts go to the team Slack channel.

---

## 7. Go / no-go checklist (before real money)

- [ ] §1.1 pull-on-touch shipped. D2/D3 live-proven. Withdraw happens before the memo.
- [ ] §1.2 halt zone, crisis pull and model floor shipped. Backtest gate §3.7 passes at Stage 2 caps.
- [ ] §1.3 resolver uses a `startTime`/`endTime` window, includes partial candles, never resolves NO without coverage, has a +120 s delay, and has the lease. U1–U4, P3 and D5–D8 are green.
- [ ] §1.4 demo sim off on mainnet (start-up refusal tested by U15).
- [ ] §1.5 touch rule needs the mark or 2-of-3 feeds plus persistence. Pyth staleness check. U5–U7 and P4 are green.
- [ ] §1.6 separate resolver key; hot balance minimal; program-upgrade monitor live.
- [ ] §1.7 burners off on mainnet; claim reminder or auto-claim live.
- [ ] §1.9 recycle error handling fixed; daily sweeper live.
- [ ] §1.10 minimum trade 0.01 USDC; compute-unit limit set in the client.
- [ ] §1.11 CORS, CSP and headers in place; tick secret set; `/api/health` live.
- [ ] Full repo test suite green in CI (attach the run link).
- [ ] 7-day devnet soak exit criteria met (§5 Stage 0).
- [ ] Every alert in §6 fired once in a drill and reached a human.
- [ ] Kill switch drilled: sales stop in < 10 s, LP pulled, resolves continue.
- [ ] $20 dry run reconciled to the cent.
- [ ] Nathan signs off on the caps in writing.

**Any unchecked box = NO-GO.**

---

## 8. Paste-ready Claude session blocks

Each block is self-contained. Paste one per session, in order.

### Block A: run the existing suite and report

```
You are working in the Airbag repo (Next.js site + Fly keeper + pm-AMM devnet). Do not touch mainnet, do not spend the production keeper's SOL, never print secrets.
1. Install and run the full test suite (npm test, plus any anchor/ts-mocha suites under tests/). Paste the summary: pass/fail counts, failing test names, and the first error for each.
2. List which of these exist already, by file and test name: resolver late-resolution, candle fetch failure, touch rule single-feed glitch, recycleSeed error handling, limits boundaries, kill switch, lease. Mark the missing ones.
3. Do not fix anything yet. Output a table: area | test exists? | passes? | file.
```

### Block B: resolver fix (§1.3)

```
Fix the resolver in the Airbag keeper (resolver.ts resolveIfDue and phoenix.ts fetchCandles).
- fetchCandles(symbol, startSec, endSec): call /v1/candles/{sym}?timeframe=1m&startTime=&endTime= (ms or s per the API; check), page if more than 1500, include the partial first and last candles.
- resolveIfDue: fetch [createdAt-60, endTs+60]. Verify coverage = every minute present. If coverage is incomplete or the fetch throws, return "retry" and log an alert. Never resolve NO in that case. Delete the path that resolves after a failed fetch.
- Resolve no earlier than endTs + 120 s (RESOLVE_GRACE_SECS).
- Add a single-writer lease (Upstash Redis SET NX PX 15000, refreshed each tick). A tick without the lease does nothing.
Tests: U1-U4, U16, and property test P3 (random 1-second paths + random outages 0-6h: resolved side == truth or retry; never wrong). Show the tests failing on the old code first, then passing.
```

### Block C: pull-on-touch and halt zone (§1.1, §1.2)

```
In the Airbag keeper runTick (core.ts):
1. On a touch, before publishTouchProof: withdrawLiquidity(pda, all keeper LP shares) with a priority fee, then redeemPair of the returned YES+NO. Retry each tick until keeper shares = 0. Only then publish the memo and state.
2. Halt zone: every tick, for each open pool, if spot is within HALT_PCT (env, default 1.0%) of strike (DN: use max(mark, oracle); UP: use min), do the same withdraw. Mark the pool "halted" in the store and stop quoting it in the UI.
3. Crisis: if any feed moves >= 2.5% in 5 minutes on an asset, halt all pools on that asset and open none for 15 calm minutes.
4. Model floor: before the UI sells, if the pool price < touchProbability(spot, strike, sigma, secsLeft) where sigma = max(base, 1.25 * 15-min realized), refuse the sale.
5. Per-asset cap 40% of capital in limits.ts.
Tests: U8-U10, U13, plus a devnet integration test D3 (second wallet buys 1 s and 5 s after the touch and must fail with InsufficientLiquidity). Simulation already shows withdraw-all on an open pool makes a following buy fail with 6004.
```

### Block D: touch rule hardening (§1.5)

```
In barrier.ts and price.ts:
- A touch requires either the Phoenix mark crossing, or 2 of 3 feeds (mark, oracle, Pyth) crossing within 0.3% of each other, in 2 consecutive samples at least 2 s apart.
- Pyth is ignored if now - publish_time > 10 s or conf/price > 0.5%.
- Store each feed's source timestamp in the touch proof.
Tests: U5-U7 and property test P4 (random three-feed paths with injected single-sample/single-feed glitches never touch; sustained mark crosses always touch).
```

### Block E: mainnet profile, caps and kill switch (§1.4, §1.12, §5)

```
Add PROFILE=mainnet-beta to env.ts:
- Required env (no defaults): SEED_PER_POOL_USDC, MAX_PAYOUT_PER_POLICY, MAX_OPEN_PAYOUT_PER_WALLET, MAX_PAYOUT_PER_WALLET_24H, GLOBAL_DEPLOYED_PCT, PER_ASSET_PCT, PER_SIDE_PCT, MAX_OPEN_POOLS, DAILY_LOSS_STOP_PCT.
- Refuse to start if DEMO_SIM_ENABLED=true, or burners are enabled, on mainnet.
- ADMIN_KILL env + POST /api/admin/kill (KEEPER_ADMIN_TOKEN + IP allow-list): stop create/sell, pull all LP, keep resolve/claim running. Auto-trigger on DAILY_LOSS_STOP_PCT.
- recycleSeed: only 6011/"nothing to claim" count as done; create ATAs idempotently first; daily sweeper over resolved pools whose vault is above zero.
Tests: U11-U15, P5, P6.
```

### Block F: monitoring

```
Add GET /api/health returning: lastTickAgeMs, leaseHolder, keeperSol, keeperUsdc, openPools, deployedPctByCap, overdueResolves, unpulledTouchedPools, programHashOk, killSwitch.
Add a verifier job (GitHub Action cron every 5 min, or a Fly machine) that, for each pool resolved in the last hour, re-derives YES/NO from Phoenix candles (startTime/endTime) + touch memos and posts a mismatch alert to the team channel.
Add the alerts in REAL_MONEY_TEST_PLAN.md section 6 with those thresholds.
```

---

## 9. Files

- This plan: `/workspace/airbag/REAL_MONEY_TEST_PLAN.md`. A copy is in `/workspace/airbag-docs-pkg/docs/`.
- Adversarial backtest: `/workspace/airbag/regime-backtest/adversarial.cjs` and `results/adversarial.md`. Data is in `data/`, including the BTC/ETH Nov-2022 and Aug-2024 1-minute files and the last 30 days for SOL, BTC and ETH.
- Devnet probes and results: `/workspace/airbag-realmoney-review/devnet-probe/`. Contents: `chain-audit.cjs`, `chain-markets.json`, `holders.cjs`, `stranded.json`, `sim-probes.cjs`, `sim-results.json`.
- Live API probe outputs: `/workspace/airbag-realmoney-review/probes/`.
- Code snapshot reviewed (commit `25a20e7`): `/workspace/airbag-realmoney-review/snap/`.
