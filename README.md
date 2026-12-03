# Airbag

**One tap and your liquidation pays you.**

Airbag is one-click liquidation insurance for [Phoenix](https://phoenix.trade) perp traders. The cover is a
prediction-market position — YES shares of *"Will SOL touch $K before 14:05?"* — priced by
[Predict's pm-AMM](https://predict-pm-amm.dev) and settled by a keeper that watches the Phoenix mark and oracle
prices. If the market wicks through your liquidation price, the pool pays you.

> Payout locks in on touch, claimable at settlement.

`Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`

**Live demo: https://airbag-seven.vercel.app** · keeper: https://airbag-keeper.fly.dev/health

Built for the Solana Perps & Prediction Markets hackathon and the PREDICT Spark pm-AMM bounty.

---

## The 60-second demo

1. Open the app. A burner wallet is created in your browser and funded with mUSDC from the Predict faucet; the
   keeper covers its transaction fees.
2. The preset shows a simulated **25x Long SOL** position ($500 collateral, liquidation ≈ 4% below the mark),
   drawn against the live Phoenix price.
3. Pick a window (5m / 1h / 24h) and a cover level (50% / 100%). The premium is a **live pm-AMM quote**.
4. Tap **Activate Airbag**. That is one real devnet swap: mUSDC → YES. The card flips to **AIRBAG ARMED**.
5. Tap the badged **DEMO TOOL · Simulate -4% Scam Wick**. Position liquidated, airbag deployed, payout locked.
6. At expiry the keeper resolves the pool on-chain and **Claim** redeems YES for $1.00 each.
7. Share the receipt card: **Download PNG**, or **Post to X** — the link is the policy page, and its preview image
   is the same receipt, drawn from the keeper's record of that pool.
8. Open **Underwrite** and deposit into the pool as the other side of the trade.

The simulator only ever acts on demo pools (names ending `:D`) and every result it produces is tagged
**Demo Settlement**. Real pools resolve only from prices the keeper recorded.

## What a trader can do with it

- **Liquidation cover.** The barrier sits 0.5% on the safe side of the liquidation price, so the payout locks at or
  just before Phoenix liquidates. Cover is sized as a share of the margin (50 / 80 / 100%).
- **Price-move cover.** Pick a trigger of 1 / 2 / 3 / 5 / 8% from the live price instead. Cover is sized as a share
  of the loss that move causes (`notional x move`), and the position stays open. This exists because of what real
  Phoenix accounts look like: reading live mainnet traders showed cross-margin accounts at 0.1x-0.6x with liquidation
  prices 100%+ away or missing, which liquidation cover cannot price. A trigger that would sit past the liquidation
  line is never offered.
- **Paste a Phoenix wallet** (or use the connected Solflare address) to read real mainnet positions, read-only.
  Every open SOL / BTC / ETH perp can be covered; the app starts each one on the trigger that fits it.
- **Stay covered.** Auto-renew rebuys the same cover each time a window closes untouched (3 or 10 windows), while
  the tab is open, and never pays more than 1.5x the first premium.
- **My policies.** Every policy bought in this browser with its live status, a one-tap claim, and premiums paid
  versus payouts received. Optional system notifications when cover is touched or a claim opens.

## Why a prediction market, and why pm-AMM

A liquidation is a *barrier event*: did the price touch K before T? That is exactly a binary market, and binary
markets have one property a perp stop-loss does not — the payout is fixed and pre-funded. No slippage, no partial
fill, no "the stop didn't trigger in the wick".

| | Stop-loss | Options | Airbag |
|---|---|---|---|
| Pays on a wick | No — you are closed out at a loss | Only if you hold to expiry | Yes — touch locks the payout |
| Price known up front | No | Yes | Yes |
| Counterparty | The order book, at that moment | A market maker | A pool funded in advance |
| Works for a 5-minute window | — | No liquid market | Yes |

The pm-AMM is the right engine for this because its liquidity concentrates as expiry approaches
(`L_eff = L0·√(T−t)`), which is what a short-dated barrier market needs: tight pricing near the strike, bounded loss
for LPs. Airbag uses `@pm-amm/sdk@0.2.0` unmodified — no custom Rust, no fork, no token.

## Why Solana

- A touch has to be observed and recorded in seconds. The keeper samples every 2s and writes the proof on-chain for a
  fraction of a cent.
- Arming cover is a single transaction that confirms before the trader looks back at the chart.
- The position (Phoenix) and the hedge (Predict) are both Solana programs. Today they are on different clusters; the
  day both are on mainnet the cover can be armed in the same transaction as the trade.

## How settlement works (the trust note)

Airbag v0.1 is **keeper-resolved**, and we say so in the product.

- The keeper wallet creates every cover pool and is that pool's market authority.
- Every 2 seconds it samples Phoenix **mark** and **oracle** (and Pyth Hermes when a key is configured) and tracks
  the running min/max for each open pool.
- **Touch rule:** a down barrier is touched when the lowest of the sources is ≤ K; an up barrier when the highest
  is ≥ K. A Pyth sample whose confidence interval exceeds 2% of price is ignored.
- On the first touch it publishes a **proof memo** on-chain (`ABG-TOUCH/1|name|px|src|ts|mark|oracle|min|max|sim`)
  in a transaction that also references the market account, so anyone can find it from the market's history.
- The pm-AMM program only allows resolution after `endTs`. At expiry the keeper resolves **YES** if a touch was
  recorded, otherwise **NO** — and before resolving NO it re-checks the chain for a proof memo and back-fills
  Phoenix 1-minute candles for the window, so a keeper restart cannot turn a real touch into a NO.
- Holders redeem with the standard pm-AMM `claimWinnings`. Airbag never takes custody: the burner or wallet signs
  every swap and claim itself.

What you are trusting: that the keeper reports the price honestly. What you can verify: the pool, the swap, the
proof memo, the resolution and the claim are all on Solscan, linked from every policy page.

## Verified on devnet

`npm run smoke` runs the whole loop through the same code the app uses. A green run from 2 Dec 2026:

| Step | Transaction |
|---|---|
| Keeper opens `ABG:SOL:DN:69.1000:1796270511:D` | [4F5R4W…](https://solscan.io/tx/4F5R4WVd1sBdoPG4GiuunDqs2cfYRzSBYZhjh6H7zKGXMhPHdjPxjQmrLRTA2tJW6kM8Mc5shfUKeyRBQjkLZSeE?cluster=devnet) |
| Keeper sponsors the buyer's fees | [2sUUUo…](https://solscan.io/tx/2sUUUoQZg6zZct6RfQuB2BYXnuSJnQyXcS1RooKjwRZQr8UMq1NGfnNrbHnVssA4MyMjTGBXjotREe6KQugchZnA?cluster=devnet) |
| Buyer arms cover: $30.21 → 251.30 YES | [3XdbpT…](https://solscan.io/tx/3XdbpT3WHe1WsGbzVTdHoYrjC9Dt8gXTh6HW9b13UMzUwS7ybrwChXqWD3kGPjjdYCuT1LWj3WKRt3qAeBEmyM3g?cluster=devnet) |
| Touch proof memo (demo wick, `sim=1`) | [3MpkyR…](https://solscan.io/tx/3MpkyR2drZKwqSxyMraPXCGiNnu3zKX8Aagg5Nxp86GmpJuvGvRRzjdag8vTu4QcgBSM2dXqN1obQLd5h5zKjjNA?cluster=devnet) |
| Keeper resolves YES after expiry | [2EwCT9…](https://solscan.io/tx/2EwCT9CB9SnPigWMcsiTnov2KctoJxPKmw6LndRYXYQ9LiZJhFcmLDDdAP7UEEawv7eEoccFA1JMxvdeuYr39L3a?cluster=devnet) |
| Buyer claims $251.30 | [2gXUEk…](https://solscan.io/tx/2gXUEktveHVsv6vjk2NTzUwKDtsPT7NBWRFyqnWnqrdEZ6omm4ZVm6cnbFipLUfxCaRpSZke9XMcU8Ph8zHQ2ZPq?cluster=devnet) |

The same loop on the deployed site (https://airbag-seven.vercel.app, keeper on Fly), 3 Dec 2026, with a fresh
browser wallet:

| Step | Transaction |
|---|---|
| Buyer arms cover in the browser: $10.93 → 250.21 YES | [3ej9mG…](https://solscan.io/tx/3ej9mG3JzNvZoeYFGgNabxbmty4Pm9kztgjop3JZ91GpMvBauPDUGgmr9dC6eMDtWEmTgmXiHvN1PyaRn4Kw65Hj?cluster=devnet) |
| Touch proof memo (demo wick, `sim=1`) | [3AJ6Ed…](https://solscan.io/tx/3AJ6Ed1hqV4s1iJxG8o4ExNbTzu95mP1fxzjA2eAJ427VpAqYxqXE8WLjDLxqYqdZZPyvv72jZuSFuuVJz97NL9Y?cluster=devnet) |
| Hosted keeper resolves YES after expiry | [2x2kkz…](https://solscan.io/tx/2x2kkzTCP7gLr4YNJ46LSXFZTep37zAC3QTAD92kguZJvsAbRD43Gg51RZ8SwhqSjgcFiLDZQfU4QqgZ2J5ZQ356?cluster=devnet) |
| Buyer claims $250.21 | [4Q6yrA…](https://solscan.io/tx/4Q6yrAFyesDysDAHeGVmzdQEuDavu7fdtjRkZSNgNAFbuDevk844i2wn6qswDUJiH1eeS9bFiuukWBxQVeLpc22V?cluster=devnet) |

These pools, and the handful of policies in the traction bar at the time of writing, are our own test runs — not
user traction.

## Known limitations

- **Cover is devnet mUSDC.** Positions are read from Phoenix mainnet; no real money moves anywhere in v0.1.
- **Keeper-resolved, not oracle-resolved.** See above. A production version resolves from a signed oracle feed.
- **Post-touch sniping.** After a touch the pool keeps quoting YES at the AMM price until expiry, so a late buyer
  can pick up near-certain winners cheaply at the LPs' expense. v0.1 does not close this; the fix is to pause or
  early-resolve the pool on touch, which needs a program-level hook.
- **Early exit pays pool price, not $1.** Selling cover back before expiry — even after a touch — returns the AMM
  price minus the fee. The UI says this before you confirm.
- **Depth bounds cover.** A pool can sell roughly its seed in YES, and price impact scales with payout ÷ depth.
  Measured at a 3% seed price on a 5-minute pool: a $5,000 pool sells a $400 payout for $14.56 (27.5x); a $500
  pool sells $200 for $14.51. The keeper seeds up to $5,000 mUSDC per pool (or half its balance, whichever is
  less) and caps a policy at $500.
- **Fair-fill guard.** When a pool is too shallow to fill the cover you asked for at a sane price, Airbag sells a
  smaller amount at a fair price instead of the full amount at a poor one: the average fill may be at most 2.5× the
  pool's marginal price. On devnet we watched an unguarded $500 order against a shallow pool quote at 2.1x; with the
  guard the same pool offered $71 of cover for $5.27 (13.5x) and told the trader why. Underwriter deposits lift the cap.
- **The keeper is the first underwriter.** Its depth is its mUSDC balance, which on devnet grows by one faucet claim
  (1,000 mUSDC) an hour. Every demo wick pays policyholders out of that seed, so repeated wick demos thin the next
  pool until the faucet catches up.
- **LP yield is an estimate**, labelled as such — never a fee APR. Underwriters lose when barriers are touched.
- **Traction numbers are read from chain**, not invented. If the feed says zero, it is zero.

## Run it

```bash
npm install
cp .env.example .env.local
npm run keeper:keygen     # generates a DEVNET-ONLY keeper keypair into .env.local and calls the faucet
npm run dev               # http://localhost:3000
```

The keeper needs ~2 devnet SOL for rent, fees and sponsoring burner fees (`solana airdrop 2 <keeper pubkey> --url devnet`, or
https://faucet.solana.com). It tops up its own mUSDC from the Predict faucet hourly.

| Command | What it does |
|---|---|
| `npm run dev` | App + in-process keeper (ticks on read) |
| `npm run keeper` | Standalone keeper worker with an HTTP control port |
| `npm run seed` | Pre-opens the demo pools |
| `npm run smoke` | End-to-end devnet run: pool → faucet-funded buyer → quote → swap → wick → resolve → claim. `-- --no-wick` lets the pool expire untouched, which costs the keeper nothing |
| `npm test` | Unit tests (strikes, quotes, barrier rule, proof codec, Phoenix parsing) |
| `npm run typecheck` / `npm run build` | Type-check / production build |

## Deploy it

Two pieces: the **web app on Vercel** and **one keeper worker** on any Docker host (`Dockerfile` + `fly.toml` are
set up for Fly.io). The web app forwards every keeper request to the worker, so there is exactly one writer of
keeper state and one process signing with the keeper key.

**1. Keeper worker (Fly.io)**

```bash
fly auth login
fly launch --no-deploy --copy-config        # keeps fly.toml; pick another app name if airbag-keeper is taken
fly volumes create keeper_data --size 1 --region iad
```

Send the secrets from `.env.local` straight to Fly without printing them (PowerShell):

```powershell
Get-Content .env.local | Select-String '^(KEEPER_SECRET_KEY|SOLANA_RPC_URL|KEEPER_ADMIN_TOKEN|PYTH_HERMES_API_KEY)=.+' | ForEach-Object { $_.Line } | fly secrets import
```

```bash
fly deploy --ha=false                        # one machine: never run two keepers on one key
curl https://<your-app>.fly.dev/health       # {"ok":true,"lastTickAgeSecs":…}
```

Two things that bit the first deploy:

- If the deploy prints `Failed to provision IP addresses`, allocate them by hand (both are free):
  `fly ips allocate-v4 --shared` and `fly ips allocate-v6`.
- A Fly account with no card on file is a trial: **every machine is stopped after 5 minutes** and only wakes
  on the next request. The keeper keeps its state on the volume and recovers, but it samples nothing while
  asleep. Add a card at https://fly.io/trial to keep it always on.

`SOLANA_RPC_URL` should be a **devnet** Helius or OrbitFlare URL; the public endpoint throttles the keeper. Any
other host works the same way: build the `Dockerfile`, run a single instance, mount a disk at `/data`, and set the
same variables.

**2. Web app (Vercel)**

Import the GitHub repo (framework: Next.js, no build settings to change) and set:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_KEEPER_URL` | `https://<your-app>.fly.dev` |
| `NEXT_PUBLIC_RPC_URL` | a devnet Helius / OrbitFlare URL (it is shipped to the browser, so restrict it to your domain) |
| `NEXT_PUBLIC_SOLANA_CLUSTER` | `devnet` |
| `NEXT_PUBLIC_APP_URL` | only for a custom domain; on Vercel the production URL is picked up automatically |

Do **not** put `KEEPER_SECRET_KEY` on Vercel when a worker is running. Without a worker (leave
`NEXT_PUBLIC_KEEPER_URL` empty and set `KEEPER_SECRET_KEY` + `SOLANA_RPC_URL` on Vercel instead) the keeper runs
inside the API routes and only ticks while someone has the app open; touches are still recovered from candles and
chain memos at resolve time, but pools resolve late.

**3. Check it**

- `https://<site>/api/keeper/state` returns `"configured": true`, and the top bar says **KEEPER LIVE**.
- Run the 60-second demo on the live URL, through to **Claim**.
- Keep the keeper at ≥ 1 devnet SOL. Its mUSDC balance is the depth of every new pool.
- Once the worker is live, add the same `NEXT_PUBLIC_KEEPER_URL` to your local `.env.local`, so `npm run dev` on
  your laptop does not act as a second keeper on the same key.

`.github/workflows/ci.yml` runs the type-check, the unit tests and a production build on every push.

## Architecture

```
src/app            Next.js 15 App Router — Protect, Underwrite, /cover/[market] policy page, API routes
src/components     Option D "Swiss Safety Manual" UI
src/lib/engine     Pure logic: strikes, liquidation math, quote solver, barrier rule, proof codec, policy state
src/lib/adapters   Phoenix read-only API client, price feed (Phoenix mark + oracle, optional Pyth)
src/lib/pmamm-kit  Burner wallet + pm-AMM helpers, copied verbatim from the Predict hackathon kit
src/lib/server     Request schemas, keeper proxy, link-preview images (/opengraph-image, /api/og/payout)
keeper/            Watcher, resolver, on-chain indexer, JSON store, standalone worker
scripts/           Keeper keygen, pool seeding, devnet smoke test
tests/             Vitest
```

Cover pools are named `ABG:{SYM}:{DN|UP}:{strike}:{endTs}[:D]`, so every pool is self-describing on-chain and the
keeper can rebuild its state from the program alone.

Link previews are honest by construction: `/api/og/payout` takes the asset, strike, touched-or-not and the
demo/real badge from the keeper, never from the link. Only the amounts ride in the URL, capped at the keeper's
per-policy limit, and a link to a pool the keeper does not know gets the plain site card.

### Deviations from the build spec

- **Premium solver bounds.** The spec's lower bound of `yStar` is above the answer (a premium is a fraction of the
  payout). The solver scans geometrically for a bracket, then bisects 15 steps inside `(0, yStar·1.03]`, always
  through the kit's `quoteSwap` and always with `minOutput`.
- **Strike choice.** Among strikes that still trigger before liquidation, Airbag picks the one *closest* to the
  liquidation price — the cheapest cover that still pays in time — rather than the highest.
- **Price-move cover for positions with no usable liquidation price.** The spec skips any Phoenix row whose
  liquidation price is missing. Reading live mainnet accounts showed that is most of them (cross-margin, 0.1x–0.6x,
  liquidation 100%+ away or absent). Those rows are still never offered *liquidation* cover; they can buy cover on a
  1–8% price move instead, sized against the loss that move causes.
- **Seed size.** Raised from the spec's figure to a $5,000 target (see *Depth bounds cover*), with an hourly keeper
  faucet top-up.
- **Fee sponsorship (`POST /api/cover/gas`).** Predict's faucet supplies the mUSDC, but its devnet-SOL drip can
  be switched off, which leaves a burner unable to sign. The keeper then sends that burner a one-off 0.012 devnet SOL
  — only to wallets that already hold faucet mUSDC, once per wallet per hour, capped globally, and never below the
  keeper's own 0.3 SOL floor. It is not an mUSDC faucet; that is still Predict's.
- **Landing allowance.** A swap lands a few seconds after it is quoted and pm-AMM liquidity decays in between, so
  an order quoted at "now" fills a hair under target (measured −0.08% on a 5-minute pool). Executable quotes are
  priced 3 seconds ahead, and the receipt records the YES that actually landed, not the quote.
- **Proof memo.** The receipt transaction is a Memo instruction plus a 0-lamport self-transfer that carries the
  market account as a read-only key, which is what makes it show up in the market's history. (Our first attempt
  referenced the market by calling the program's `accrue`; on devnet that ran out of compute and the receipt
  failed, so it was replaced. Receipts that fail to land are retried on later keeper ticks.)
- **Solflare** connects through the extension's injected provider rather than the Wallet Adapter packages: one
  wallet, no extra dependencies. Airbag sends every transaction itself over its devnet connection; Solflare only
  signs.
- **Pool creation** composes `initializeMarket` + `depositLiquidity` directly so the `endTs` in the pool name is
  exactly the `endTs` in the account. 5-minute pools get a 25s pad for clock skew.

## Credits

- **[Predict / pm-AMM](https://predict-pm-amm.dev)** — the AMM, the SDK, the devnet faucet and the burner-wallet kit.
- **[Phoenix](https://phoenix.trade)** — perp positions, mark and oracle prices, candles.
- **[Pyth](https://pyth.network)** — optional third price source via Hermes.
- **[Helius](https://helius.dev)** and **[OrbitFlare](https://orbitflare.com)** — RPC.
- **[Solana Spark](https://www.solanaspark.com)** — the PREDICT bounty.

`AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`
