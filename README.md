# Airbag for Phoenix

**One tap and your liquidation pays you.**

**Public Beta · Devnet** · *Mainnet coming soon.* Devnet test funds only — no real money.

Airbag is one-click liquidation insurance for [Phoenix](https://phoenix.trade) perp traders. The cover is a
prediction-market position — YES shares of *"Will SOL touch $K before 14:05?"* — priced by
[Predict's pm-AMM](https://predict-pm-amm.dev) and settled by a keeper that watches the Phoenix mark and oracle
prices. If the market wicks through your liquidation price, the pool pays you.

> Payout locks in on touch, claimable at settlement.

`Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`

**Live (Public Beta · Devnet): https://airbag-seven.vercel.app** · keeper: https://airbag-keeper.fly.dev/health

Built for the Solana Perps & Prediction Markets hackathon and the PREDICT Spark pm-AMM bounty.

---

## Try it in 60 seconds

1. Open the app. A burner wallet is created in your browser and funded with mUSDC from the Predict faucet. If the
   faucet sends no devnet SOL for transaction fees, the keeper sends a little.
2. The preset shows a simulated **25x Long SOL** position ($500 collateral, opened at the live Phoenix price, so
   its liquidation line starts 4% below it), drawn against the live price.
3. Pick a window (5m / 15m / 1h / 24h), what triggers the payout (the liquidation line, or a 1–8% price move) and a
   cover level (50% / 80% / 100%). The premium is a **live pm-AMM quote**.
4. Tap **Activate Airbag**. That is one real devnet swap: mUSDC → YES. The card flips to **AIRBAG ARMED**.
5. Tap the badged **DEMO TOOL · Simulate -4% Scam Wick**. Position liquidated, airbag deployed, payout locked.
6. At expiry the keeper resolves the pool on-chain and **Claim** redeems YES for $1.00 each.
7. Share the receipt card: **Download PNG**, or **Post to X** — the link is the policy page, and its preview image
   is the same receipt, drawn from the keeper's record of that pool.
8. Open **Earn Yield** (`/earn`, in the header next to **Get Covered**) and deposit into the pool as the other side of the trade.

The simulator only ever acts on sandbox pools (names ending `:D`) and every result it produces is tagged
**Simulated wick**. Real pools resolve only from prices the keeper recorded.

**How to show it cleanly**

- Use a fresh incognito window: no wallet extension is needed, and it proves the zero-wallet path.
- Wait until the wallet pill (top right) shows a green dot and an mUSDC balance. That is the burner, funded.
- Leave the preset on **25x Long SOL** and the window on **5m Fast**, so the on-chain claim opens within about five and
  a half minutes (a 5-minute pool runs 5 min 25 s).
- Activate → Simulate Wick → Download PNG. Then open **Earn Yield** while the pool runs out: the pool you just
  triggered is marked **Touched**, with no yield estimate, because it is about to pay you. Deposit $50 to see the
  underwriter's side, and come back to **Claim** when the countdown ends. The deposit is then settled under
  **Your settled pools → Claim residuals**; the receipt says how much came back, and after that the row reads
  **Claimed** and offers nothing more to press.
- On a phone the quote and the one tap follow you in a bar at the bottom of the screen. Once a policy is armed the
  same bar carries its status and countdown, then the **Claim** itself when it opens. Tapping the wick takes the page
  to the chart, and the result is shown under the chart instead of over it.

## The 2-minute judge walkthrough

| Time | Beat | What to show |
|---|---|---|
| 0:00 | **Hook** | The headline: *One tap and your liquidation pays you.* A stop-loss sells your position on the wick; Airbag pays you for it and leaves the trade alone. |
| 0:15 | **One-click cover** | `Try it now — no wallet needed`. The 25x Long SOL card is drawn on the live Phoenix price; the orange band is the payout zone. The premium is a live `quoteSwap` quote from a pm-AMM pool: about 4% of margin for full cover on a 5-minute window when the pool has its full $5,000 seed ($19.01 for $500), under half that at 50%, and more when the keeper's balance seeds a thinner pool. Tap **Activate Airbag**: one real devnet swap, `AIRBAG ARMED`, with the cover transaction on Solscan. |
| 0:45 | **Wick and lock** | The badged **Demo tool**: *Simulate -4% Scam Wick*. `POSITION LIQUIDATED` → `AIRBAG DEPLOYED — PAYOUT LOCKED` → the emerald counter. Point at the honest line: *Payout locks in on touch, claimable at settlement* — the claim button shows a countdown, not a fake instant payout. |
| 1:10 | **Resolution** | The policy page: touch price, time, the min/max path and the proof memo the keeper wrote on-chain. At expiry the keeper resolves the pool and **Claim** pays $1.00 per YES, a real transaction. |
| 1:30 | **Real positions** | *Paste Phoenix wallet*: a real mainnet account, read-only, badged `ON-CHAIN · MAINNET READ`. Cross-margin accounts whose liquidation price is too far to use get price-move cover instead of being turned away; a position Phoenix reports no liquidation price for gets none, because its margin cannot be verified. |
| 1:45 | **The other side, and traction** | **Earn Yield**: the same pool from the LP side, with yield labelled as an estimate. The bar under the header counts wallets, policies and volume straight from chain — if it says zero, it is zero. |
| 1:55 | **Close** | No token, 100% TypeScript, built on Predict's deployed pm-AMM — no new on-chain trust. Download the share card. |

## What a trader can do with it

- **Liquidation cover.** The barrier sits 0.5% to 1.5% on the safe side of the liquidation price, so the payout
  locks just before Phoenix liquidates. Inside that band Airbag joins the open pool nearest the liquidation price;
  with none open it uses a standard strike (a round distance below the live price) when one falls in the band, and
  0.5% from liquidation otherwise. The quote is marked "indicative" until the pool exists, and the armed policy
  shows the strike it actually bought. Cover is sized as a share of the margin (50 / 80 / 100%). On a cross-margin
  account the collateral belongs to every position at once, so there the share is of what this one position loses
  between the live price and its liquidation price (`size x distance`), never of the whole account's collateral.
- **Price-move cover.** Pick a trigger of 1 / 2 / 3 / 5 / 8% from the live price instead. Cover is sized as a share
  of the loss that move causes (`notional x move`), and the position stays open. This exists because of what real
  Phoenix accounts look like: reading live mainnet traders showed cross-margin accounts, many positions on one pool
  of collateral, with per-position liquidation prices 100%+ away or missing, which liquidation cover cannot price.
  A position with no liquidation price at all gets no cover of either kind: the server cannot verify it.
  A trigger that would sit past the liquidation line cannot be picked: it is greyed out, and says why. Such a position is shown as what it is:
  its own value, the collateral it shares and with how many positions, and the account's overall leverage, not
  one perp divided by the whole account's collateral.
- **Paste a Phoenix wallet** (or use the connected Solflare address) to read real mainnet positions, read-only.
  Every open SOL / BTC / ETH perp can be covered; the app starts each one on the trigger that fits it.
  A policy stays beside the position it was bought for, through a reload too. If Phoenix stops listing that
  position (closed, or liquidated), the card shows it as recorded at purchase and says so.
  Phoenix's public API allows only two to three requests a second per address, so the three prices travel in
  one request, and when Phoenix says "wait" the page says so and reads again by itself in a few seconds.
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

The pm-AMM is the right engine for this because its liquidity runs on the clock: it decays toward expiry as
`L_eff = L0·√(T−t)`, which spreads the underwriters' loss to arbitrage evenly over the pool's life instead of piling
it up at the bell. That is what a short-dated barrier market needs — a pool that can quote a 5-minute market without
its underwriters being picked off in the last seconds. Airbag uses `@pm-amm/sdk@0.2.0` unmodified — no custom Rust,
no fork, no token.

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
- **Touch rule:** a down barrier is touched when the Phoenix **mark** (what Phoenix liquidates on) is ≤ K, or when
  two of mark, oracle and Pyth are ≤ K within 0.3% of each other; an up barrier the same way with ≥ K. Either way
  it must hold in two consecutive samples at least 2 s apart, so one bad print on one feed pays nothing. With the
  2-second poll a touch is recorded about one sample after the first print through K. Pyth counts only when its
  `publish_time` is within 10 s and its confidence interval is within 0.5% of price.
- On the first touch it publishes a **proof memo** on-chain
  (`ABG-TOUCH/1|name|px=…|src=…|ts=…|mark=…|oracle=…|min=…|max=…|sim=0`, with `pyth=…` after `oracle` when Pyth
  counted, then `|rule=…|cts=…|cpx=…|mts=…|ots=…|pts=…` on a live touch) in a transaction that also references the
  market account, so anyone can find it from the market's history. `ts` and the prices are the first sample through
  K; `rule` is `mark` or `2of3`, `cts`/`cpx` are the confirming sample's time and price, and `mts`/`ots`/`pts` are
  the feeds' own timestamps (Phoenix mark, Phoenix oracle, Pyth `publish_time`). Receipts from before this rule,
  demo wicks and candle back-fills end at `sim`.
- The pm-AMM program only allows resolution after `endTs`. At expiry the keeper resolves **YES** if a touch was
  recorded. Otherwise it waits two minutes, so the last 1-minute candle is final, re-checks the chain for a proof
  memo, and reads Phoenix's 1-minute mark candles for the pool's own window (by time, however late it runs). It
  resolves **NO** only when every minute of the window is there and none reaches K. A failed read, a missing
  minute, or an edge minute that reaches K outside the window holds the pool and logs an alert instead, so a
  keeper restart or a Phoenix outage cannot turn a real touch into a NO, and a price from before or after the
  window cannot turn into a YES.
- One keeper ticks at a time: a lease file next to its store, refreshed every tick. A second keeper process on
  the same disk stands by.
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

A later smoke run (3 Dec 2026) added a keeper restart in the middle of the window and repeated, concurrent ticks
after resolution: the touch and the min/max path came back from disk, and the pool was resolved exactly once.
Its signatures are in [`PROGRESS.md`](PROGRESS.md) and the full output in
[`artifacts/smoke-latest.log`](artifacts/smoke-latest.log).

These pools are our own test runs — not user traction. The traction bar does not count them as users: see
"Traction numbers" below.

## Known limitations

- **Cover is devnet mUSDC.** Positions are read from Phoenix mainnet; no real money moves anywhere in v0.1.
- **Out of scope for v0.1:** cover on mainnet, placing or routing orders on Phoenix (Airbag only reads positions),
  and any token or companion coin.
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
- **Traction numbers are read from chain**, not invented, and our own testing is left out of them. Wallets,
  policies and volume skip the keeper, the wallets our smoke test uses (a family derived from the keeper's key, so
  the keeper recognises them and nobody else can make one) and the test wallets listed in
  `TRACTION_EXCLUDE_WALLETS` (see [`fly.toml`](fly.toml)). Those trades still appear in the live feed, because they
  did happen on-chain. Pools are counted as they are. If the bar says zero, no outside wallet has bought cover yet.
  A rehearsal on the live site from a fresh browser wallet does count, until that wallet's address is added to the
  list.
- **The keeper's memory is bounded.** It keeps its record of about 400 pools (past that, the oldest settled ones
  are dropped; an open pool never is) and of the last 2,000 events: cover bought and sold, deposits, withdrawals
  and claims. Past that the traction bar undercounts, and the policy page of a dropped pool loses the keeper's
  record of its touch (price, time, path). The pool, the proof memo and the resolution stay on-chain.

## Run it

```bash
npm install
cp .env.example .env.local
npm run keeper:keygen     # generates a DEVNET-ONLY keeper keypair into .env.local and calls the faucet
npm run dev               # http://localhost:3000
```

The keeper needs ~2 devnet SOL for rent, fees and sponsoring burner fees, from https://faucet.solana.com. (`solana airdrop`
no longer works on devnet: the cluster's RPC faucet answered "closed" on 4 Dec 2026.) It tops up its own mUSDC from the Predict faucet hourly. Its SOL is another
matter. Each new pool costs it about 0.028 SOL of rent (the pm-AMM program has no instruction that returns it) and
each new wallet it sponsors costs 0.012; the faucet's own SOL drip cannot be counted on, and was off when this was
measured (4 Dec 2026). Without it, and above the 1 SOL reserve it keeps for settling, 2 SOL is about twenty-five first-time demos.

| Command | What it does |
|---|---|
| `npm run dev` | App + in-process keeper (ticks on read) |
| `npm run keeper` | Standalone keeper worker with an HTTP control port |
| `npm run seed` | Pre-opens the demo pools |
| `npm run smoke` | End-to-end devnet run: pool → faucet-funded buyer → quote → swap → wick → resolve → claim. `-- --no-wick` lets the pool expire untouched, which costs the keeper nothing |
| `npm test` | Unit tests: strikes, quotes and cover sizing, the barrier rule and proof codec, Phoenix parsing and rate limits, the keeper's feed, traction and fee-sponsorship rules, Earn Yield (underwriting), the header nav, auto-renew, Solflare, failure handling, and checks that this README's figures match the code |
| `npm run test:e2e` | Playwright against a production build and real devnet: the judge path, share-card PNG, Phoenix lookup, Earn Yield (underwriting), the Solflare wallet path (connect, refuse, sign, exit), a visual audit and a fault-injection suite, at 1440×900 and 390×844. Uses the system Edge/Chrome if Playwright's own browser is not installed. Do not run it next to `npm run dev` |
| `npm run lint` / `npm run typecheck` / `npm run build` | ESLint / type-check / production build |

Both `npm run smoke` and `npm run test:e2e` send their test winnings back to the keeper when they finish, so running
them does not thin the public demo pools, and neither adds to the traction bar. Progress and gate results are logged in [`PROGRESS.md`](PROGRESS.md);
screenshots from the last e2e run are in [`artifacts/screenshots/`](artifacts/screenshots).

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
| `NEXT_PUBLIC_SOURCE_URL` | the public repository's URL; the footer then links to it (**SOURCE ON GITHUB ↗**). Leave it empty while the repository is private: no link is shown |

Do **not** put `KEEPER_SECRET_KEY` on Vercel when a worker is running. Without a worker (leave
`NEXT_PUBLIC_KEEPER_URL` empty and set `KEEPER_SECRET_KEY` + `SOLANA_RPC_URL` on Vercel instead) the keeper runs
inside the API routes and only ticks while someone has the app open; touches are still recovered from candles and
chain memos at resolve time, but pools resolve late. The in-process keeper never ticks when `NEXT_PUBLIC_KEEPER_URL`
is set, nor on a Vercel preview.

**3. Check it**

- `https://<site>/api/keeper/state` returns `"configured": true`, and the top bar says **KEEPER LIVE** (the
  status is shown at tablet width and up, not on a phone).
- Run the 60-second walkthrough on the live URL, through to **Claim**.
- Keep the keeper at ≥ 2 devnet SOL. Its mUSDC balance is the depth of every new pool. Under 2 SOL the top bar
  reads **KEEPER LOW ON SOL**; under its 1 SOL reserve it opens no pool and pays no new wallet's fees, and the bar
  reads **KEEPER OUT OF SOL**.
- Once the worker is live, add the same `NEXT_PUBLIC_KEEPER_URL` to your local `.env.local`, so `npm run dev` on
  your laptop does not act as a second keeper on the same key.

`.github/workflows/ci.yml` runs the type-check, the linter, the unit tests and a production build on every push to
`main` and on every pull request. From 4 Dec 2026 GitHub stopped starting those runs on this repository (a GitHub
account setting, not the code), so a red or missing check on a commit says nothing about it. The record of each
change is the full local gate, Playwright suite included, logged with its results in [`PROGRESS.md`](PROGRESS.md).
The three fonts are files in the repo (`src/assets/webfonts`), so the build downloads nothing.

## Architecture

```mermaid
flowchart LR
  subgraph Mainnet["Phoenix · mainnet (read-only)"]
    PX["Phoenix REST API<br/>positions · mark · oracle · 1m candles"]
  end
  subgraph App["Airbag web app · Next.js"]
    UI["Get Covered / Earn Yield UI<br/>burner wallet in the browser"]
    ENG["Engine (pure TypeScript)<br/>strike choice · quoteSwap premium search · barrier rule"]
  end
  subgraph Keeper["Airbag keeper · worker"]
    TICK["tick(): sample prices,<br/>running min / max, first touch"]
    STORE[("JSON store<br/>survives restarts")]
  end
  subgraph Devnet["Solana devnet"]
    AMM["Predict pm-AMM program<br/>pool ABG:SYM:DN|UP:K:endTs"]
    MEMO["Touch proof memo"]
  end
  PX -->|"prices, positions"| ENG
  PX -->|"prices"| TICK
  UI --> ENG
  ENG -->|"find or create pool"| TICK
  TICK -->|"initializeMarket + seed"| AMM
  UI -->|"swap mUSDC to YES = cover"| AMM
  TICK <--> STORE
  TICK -->|"on first touch"| MEMO
  TICK -->|"resolveMarket after endTs"| AMM
  AMM -->|"claimWinnings: $1.00 per YES"| UI
```

Read left to right: Phoenix prices and positions feed the engine, which picks a strike and prices the cover with the
kit's `quoteSwap`; the trader's one tap is a swap into YES shares of a pm-AMM pool; the keeper records the price
path, stamps a proof on the first touch, resolves the pool after `endTs`, and the trader claims.

```
src/app            Next.js 15 App Router — Get Covered (/), Earn Yield (/earn), /cover/[market] policy page, API routes
src/components     Option D "Swiss Safety Manual" UI
src/lib/engine     Pure logic: strikes, liquidation math, cover sizing, quote solver, barrier rule, proof codec,
                   policy state, auto-renew, Underwrite lists, guards
src/lib/adapters   Phoenix read-only API client, price feed (Phoenix mark + oracle, optional Pyth)
src/lib/pmamm-kit  Burner wallet + pm-AMM helpers, copied verbatim from the Predict hackathon kit
src/lib/server     Request schemas, keeper proxy, pool lookup, drawing of the link-preview cards
                   (served by /opengraph-image and /api/og/payout)
src/assets         The three fonts: woff2 for the site, woff for the link-preview images
keeper/            Watcher, resolver, on-chain indexer, fee sponsorship, JSON store, standalone worker
scripts/           Keeper keygen, pool seeding, devnet smoke test
tests/             Vitest
e2e/               Playwright: judge path, Phoenix lookup, Earn Yield, Solflare, visual audit, fault injection
```

Cover pools are named `ABG:{SYM}:{DN|UP}:{strike}:{endTs}[:D]`, so every pool is self-describing on-chain and the
keeper can rebuild its state from the program alone.

Link previews are honest by construction: `/api/og/payout` takes the asset, strike, touched-or-not and the
demo/real badge from the keeper, never from the link. Only the two amounts and the leverage figure ride in the
URL; the amounts are capped at the keeper's per-policy limit (plus the 1% a fill can land over), and a link to a
pool the keeper does not know gets the plain site card.

### Deviations from the build spec

- **Premium solver bounds.** The spec's lower bound of `yStar` is above the answer (a premium is a fraction of the
  payout). The solver scans geometrically for a bracket, then bisects 15 steps inside `(0, yStar·1.03]`, always
  through the kit's `quoteSwap` and always with `minOutput`.
- **Strike choice.** Among strikes that still trigger before liquidation, Airbag picks the one *closest* to the
  liquidation price — the cheapest cover that still pays in time — rather than the highest.
- **Price-move cover for positions whose liquidation price is too far to use.** Reading live mainnet accounts showed
  most rows are cross-margin with liquidation 100%+ away. Those rows are never offered *liquidation* cover; they can
  buy cover on a 1–8% price move instead, sized against the loss that move causes. A row whose liquidation price is
  missing (Phoenix's -1) is refused outright, as the spec says: the server cannot verify its margin.
- **Seed size.** Raised from the spec's figure to a $5,000 target (see *Depth bounds cover*), with an hourly keeper
  faucet top-up.
- **Fee sponsorship (`POST /api/cover/gas`).** Predict's faucet supplies the mUSDC, but its devnet-SOL drip can
  be switched off, which leaves a burner unable to sign. The keeper then sends that burner 0.012 devnet SOL (about
  four first trades, since each pool opens a token account) — only to wallets that already hold faucet mUSDC and
  are out of SOL, once per wallet per hour and at most 5 times per wallet ever, at most 60 grants an hour in total,
  within a daily budget of 0.25 SOL (`GAS_DAILY_BUDGET_SOL`), and never below the keeper's own 1 SOL reserve. It is
  not an mUSDC faucet; that is still Predict's.
- **Abuse limits on everything that spends.** Opening a pool costs the keeper rent it never gets back, so a new
  pool is allowed 5 a minute and 6 an hour per visitor IP, and 5 a minute and 12 an hour across everyone (looking
  up or joining an open pool is free and not limited). The simulated wick is limited to 10 a minute per IP and a
  manual keeper tick to 30 a minute, and a tick that arrives within 2 seconds of the last pass shares it. The
  counts live in the keeper's store on its volume, so a restart does not reset them, and IPs are kept only as
  salted hashes. The visitor IP the site forwards is believed only with a secret the site and the keeper share
  (`KEEPER_PROXY_SECRET`); the operator's own local test server is held only to the per-minute cap. Request bodies over 4 KB are refused. A refusal is a 429 (or a 503 when the keeper is short of
  funds) with `retryAfter` and a `Retry-After` header. Before it opens a pool for a live position, the keeper reads
  the position from Phoenix itself; the liquidation price, collateral or strike a browser sends are never used to
  spend keeper funds.
- **Landing allowance.** A swap lands a few seconds after it is quoted and pm-AMM liquidity decays in between, so
  an order quoted at "now" fills a hair under target (measured −0.08% on a 5-minute pool). Executable quotes are
  priced 3 seconds ahead, and the receipt records the YES that actually landed, not the quote.
- **Proof memo.** The receipt transaction is a Memo instruction plus a 0-lamport self-transfer that carries the
  market account as a read-only key, which is what makes it show up in the market's history. (Our first attempt
  referenced the market by calling the program's `accrue`; on devnet that ran out of compute and the receipt
  failed, so it was replaced. A receipt that fails to land is retried on later keeper ticks, up to eight times
  in the hour after the pool ends; the chain is checked first, so one that did land is not sent twice.)
- **Solflare** connects through the extension's injected provider rather than the Wallet Adapter packages: one
  wallet, no extra dependencies. Airbag sends every transaction itself over its devnet connection; Solflare only
  signs. What comes back is checked before anything is sent: the connected account must have signed it. A declined
  request, a request thrown back as a plain object, and a request that never answers (Solflare's window was closed)
  are each reported as what they are, and the button can always be tapped again. The last Solflare address is
  remembered in the browser, so cover bought with it offers "Reconnect Solflare" after a reload. The e2e suite
  drives this path with a stand-in for the extension that signs real devnet transactions with the test wallet; the
  extension's own approval window is the one part no automated test can tap.
- **Pool creation** composes `initializeMarket` + `depositLiquidity` directly so the `endTs` in the pool name is
  exactly the `endTs` in the account. Every pool gets a 25s pad for clock skew and landing time, so a 5-minute
  pool runs 5 min 25 s.

## Design

The interface is **Option D, "Swiss Safety Manual"**: bone paper `#F4F1EA` with a 24px graph grid, jet-black ink, one
rescue-orange accent `#FF4D00`, emerald only for money received, Space Grotesk / Inter / JetBrains Mono, and
**logo C, "Catch"** (orange tile, a white bar falling onto a white dome cushion that catches it). Bone paper is the
default and what every visitor sees first; it is deliberately not a dark trading terminal. A **dark theme** is there
for those who want it: the sun/moon key in the header swaps the paper for dark gray `#1C1B19` with bone ink, keeps
the same orange, and lifts green and red for contrast. The choice is remembered in the browser and applied before
the page paints; a dark-mode system setting on its own changes nothing. The share card and the link previews stay
on bone paper in both. The e2e suite checks the palette, the fonts, the logo's colour and shapes, and the contrast of
every text run, in both themes, on every run.

## Credits

- **[Predict / pm-AMM](https://predict-pm-amm.dev)** — the AMM, the SDK, the devnet faucet and the burner-wallet kit.
- **[Phoenix](https://phoenix.trade)** — perp positions, mark and oracle prices, candles.
- **[Pyth](https://pyth.network)** — optional third price source via Hermes. The public beta's keeper runs without
  a Hermes key, so today it settles on Phoenix mark and oracle alone.
- **[Helius](https://helius.dev)** and **[OrbitFlare](https://orbitflare.com)** — hackathon RPC sponsors. The app
  marks one of them "live" only when its RPC URL actually points there; the public beta currently runs on the public
  devnet endpoint.
- **[Solana Spark](https://www.solanaspark.com)** — the PREDICT bounty.

On-chain addresses (Solana devnet): pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` · mUSDC mint
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Airbag deploys no program of its own.

## License

[MIT](LICENSE). Two parts keep their own terms: `src/lib/pmamm-kit/`, copied unmodified from Predict's pm-AMM
hackathon kit, and the fonts in `src/assets/`, under the SIL Open Font License 1.1.

`AIRBAG PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`
