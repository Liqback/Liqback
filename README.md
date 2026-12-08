# Liqback for Phoenix

**One tap and your liquidation pays you.**

**Public Beta · Devnet** · *Mainnet coming soon.* Devnet test funds only — no real money.

Liqback (formerly Airbag) is liquidation cover for [Phoenix](https://phoenix.trade) perp traders. You pay a small premium, and if the
price touches a line just before your liquidation price inside the cover window, the pool pays you a fixed amount. A
stop-loss sells your position on the wick; Liqback leaves the position open and pays you for the wick. Each cover is a
YES share in its own [Predict pm-AMM](https://predict-pm-amm.dev) market on Solana, so the premium is a live on-chain
quote and the payout is held in the pool's vault before you buy. A keeper watches Phoenix's prices, records the touch
on-chain and settles the market. Built for the Solana Perps & Prediction Markets hackathon and the PREDICT Spark pm-AMM
bounty.

> Payout locks in on touch, claimable at settlement.

`Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`

**Live:** https://liqback.vercel.app · **Live proof:** https://liqback.vercel.app/proof · **For judges:**
https://liqback.vercel.app/guide#judges

Keeper liveness: https://airbag-keeper.fly.dev/live · keeper health with its alerts (JSON):
https://airbag-keeper.fly.dev/health

## Try it in 3 steps

No wallet, no extension, no sign-up. Open https://liqback.vercel.app in a fresh private window.

1. **Get test funds.** Tap `Try it now — no wallet needed`. A burner wallet made in your browser asks Predict's
   faucet for test mUSDC on that first tap (a page you only read asks the faucet nothing). Wait for an mUSDC balance
   in the wallet pill (top right). If Predict's faucet refuses (it has a daily cap shared by everyone and answers 429
   once that is hit, so asking it again does not help), the card says "Predict's test-money faucet is busy." Tap
   **Get test funds from Liqback** and Liqback's own test-funds wallet sends 100 test mUSDC and 0.02 SOL for fees
   instead, one claim per wallet per 24 hours.
2. **Activate cover on the demo position.** The card shows a simulated **25x Long SOL** position ($500 collateral,
   opened at the live Phoenix price, so its liquidation line starts 4% below it). Pick a window (5m / 15m / 1h / 24h)
   and a cover level (50% / 80% / 100%), or keep what the card offers, and tap **Activate Liqback**. That is one real
   devnet swap, mUSDC → YES, and the card reads **LIQBACK ARMED** with the transaction on Solscan. The premium is a
   live pm-AMM quote: about 4% of margin for full cover on a 5-minute window when the pool has its full $5,000 seed
   ($19.01 for $500), under half that at 50%, and more when the keeper's balance seeds a thinner pool.
3. **See the payout path.** Tap the badged **Demo tool · Simulate -4% Scam Wick**. The keeper writes a touch memo
   on-chain, marked `sim=1`, and the payout locks. The claim opens when the pool ends (a 5-minute pool runs
   5 min 25 s). **Claim** pays $1.00 for each YES.

If new SOL cover is paused by the circuit breaker when you visit and Get Covered offers the sandbox, the sandbox
still runs on test funds; `/guide#judges` says what to do.

Then, in any order:

- **Short side.** Switch the demo position to Short. The wick button becomes +4% and the cover pays on an up-wick.
- **Real positions.** **Try a real trader** opens a public Phoenix mainnet account, and **Paste Phoenix wallet**
  reads yours. Both are read-only.
- **Cash-Out.** An armed policy shows **Cover value now** and can be sold back to the pool before a touch.
- **Guardian.** Turn it on and it arms cover by itself for new positions and ones near liquidation (details below).
- **Earn Yield** (`/earn`). The underwriter's side of the same pools.

The wick simulator only acts on sandbox pools (names ending `:D`), and everything it produces is labelled
simulated. It refuses a pool where any wallet but yours holds cover, since its wick would pay them from the keeper's
seed: open the demo position with a different window to get a pool of your own. Real pools resolve only from prices
the keeper recorded or Phoenix's own candles.

## Architecture in one picture

```mermaid
flowchart LR
  P["Phoenix position<br/>mainnet, read-only:<br/>mark price, liquidation price"]
  M["pm-AMM cover market<br/>Solana devnet:<br/>one pool per trigger and window,<br/>YES pays $1 on a touch"]
  K["Keeper settlement<br/>samples Phoenix prices, pulls its<br/>liquidity on a touch, writes the proof<br/>memo, resolves after expiry"]
  P -->|"trigger set just before liquidation"| M
  M -->|"trader swaps mUSDC for YES"| K
  K -->|"resolved YES: claim $1.00 per YES"| M
```

The site (Next.js on Vercel) reads Phoenix and builds the swap; one keeper worker (Fly.io) opens the pools and settles
them. Liqback deploys no program of its own. The full diagram is under *How it works*.

## Solvency

**[Why Liqback works (math + proof)](docs/WHY_LIQBACK_WORKS.md)** is the full argument: a worked example you can
check by hand, the pricing rules, the keeper's guards, the simulations and a verification table that gives the source
of each headline number and how to check it. In short:

- **Each pool backs itself.** A pm-AMM pool's vault holds one mUSDC for each complete YES+NO set, so it can pay every
  winning token whichever way it settles, and a pool can lose at most its seed. `/safety` reads this from chain, pool
  by pool.
- **The keeper defends the seed.** It withdraws its liquidity on a touch before it publishes the touch, stops
  selling within 1% of a strike, and pulls live pools when an asset moves 1.5% in 5 minutes or 4% in 60 minutes, or
  when its volatility is over 2× its base.
- **Simulated, not live:** 0 underfunded pools and 0 losses beyond a pool's seed in 840 simulated runs per rule set
  (real Binance prices, assumed buyers, including informed and arbitrage bots). The worst simulated LP book result
  was −40.3% against arbitrage bots and −3.0% with honest buyers, so underwriters can lose money.
- **Safe and Boost, simulated:** Safe ended every simulated run above principal; it dipped up to 3.1% within a run.
  That is 582 runs of a fixed book with no deposits or withdrawals during a run, under an older crisis rule than the
  live one; it says nothing about runs in which LPs deposit or withdraw. Boost takes the first loss and can lose
  everything.
- **Not live:** the SURGE pricing tier (built behind a flag that is off), Pyth as a settlement feed (off), a sponsor
  RPC, and Safe/Boost deposits. Token boost: not live.

The rules themselves, one by one, are under *Solvency & Safety* below.

## How it works

```mermaid
flowchart LR
  subgraph Mainnet["Phoenix · mainnet (read-only)"]
    PX["Phoenix API<br/>positions · mark · oracle<br/>1-min candles · liquidation fills"]
  end
  subgraph Site["Liqback site · Next.js on Vercel"]
    UI["Get Covered · Earn Yield<br/>burner wallet in the browser"]
  end
  subgraph Keeper["Liqback keeper · Fly.io"]
    K["tick every 2 s: sample prices,<br/>open pools, pull on touch,<br/>write the proof memo, resolve"]
  end
  subgraph Devnet["Solana devnet"]
    AMM["Predict pm-AMM pools<br/>ABG:SYM:DN|UP:K:endTs"]
    MEMO["Touch proof memo"]
  end
  PX -->|"prices, positions"| UI
  PX -->|"prices, candles"| K
  UI -->|"find or open a pool"| K
  K -->|"initializeMarket + depositLiquidity"| AMM
  UI -->|"swap mUSDC to YES = the cover"| AMM
  K -->|"first touch: withdraw, then memo"| MEMO
  K -->|"resolveMarket after endTs"| AMM
  AMM -->|"claimWinnings: $1.00 per YES"| UI
```

1. **Strike.** The barrier sits 0.5% to 1.5% on the safe side of the liquidation price, so the payout locks just
   before Phoenix liquidates. Inside that band Liqback joins the open pool nearest the liquidation price. With none
   open it uses a standard strike (a round distance from the live price) when one falls in the band, and 0.5% from
   liquidation otherwise. Cover is sized as a share of the margin (50 / 80 / 100%).
2. **Price-move cover.** Pick a trigger of 1 / 2 / 3 / 5 / 8% from the live price instead of the liquidation line.
   It exists because many real Phoenix accounts are cross-margin, with liquidation prices far from the mark. A
   position Phoenix reports no liquidation price for gets no cover of either kind: the server cannot verify its margin.
3. **Pool.** If no pool fits, the keeper opens one with `initializeMarket` + `depositLiquidity` in one transaction
   and seeds it from its own mUSDC. Every pool gets a 25s pad for clock skew and landing time, so a 5-minute pool
   runs 5 min 25 s. Pools are named `ABG:{SYM}:{DN|UP}:{strike}:{endTs}[:D]`, so each one describes itself on-chain.
   The keeper also keeps standing pools open on its own: one 24 h pool per asset and side at a 5% move, seeded
   1,000 mUSDC and never opened in a crisis pause, so a visitor at any hour finds a pool to buy from or underwrite.
4. **Cover.** The trader's one tap is a pm-AMM swap from mUSDC into YES. For a real position it needs a quote the
   server signed after reading that position from Phoenix itself. The burner (or Solflare) signs the swap; Liqback
   never takes custody.
5. **Watch.** The keeper watches every open pool. Every 2 seconds it samples Phoenix **mark** and **oracle** (and Pyth Hermes when a key is configured)
   and tracks each open pool's running min/max. Once a touch is confirmed it withdraws its own liquidity, then writes
   the proof memo (see *Solvency & Safety*).
6. **Settle.** After `endTs` the keeper resolves the pool, and each YES holder redeems with `claimWinnings`.

The site is Next.js 15 App Router on Vercel; every keeper request goes through it to one keeper worker on Fly.io,
so one process signs with the keeper key.

**The pages**

| Page | What it is |
|---|---|
| `/` Get Covered | The position card, the live quote and **Activate Liqback**, with **My policies**, **Cash-Out** on each armed policy, **Guardian**, and the proof strip with the Wick Tape (Phoenix's real liquidations, last 24 h). |
| `/cover/[market]` | The policy page: the pool, the touch price and time, the min/max path, the proof memo and Solscan links, and the share card. |
| `/earn` Earn Yield | The underwriter's side. Safe and Boost tranches over a house book, shown as backtest estimates; tranche deposits are switched off in this beta. Direct deposits into a single pool work with test mUSDC. |
| `/stats` | Traction and pm-AMM usage counted from chain, each number linked to its source. Our own test wallets are left out, and the left-out trades are counted. |
| `/safety` | Proof of Solvency: every open pool's vault against what it owes, on Solscan, plus a crash test on the live pools. |
| `/proof` | Live proof. |
| `/guide` | How to use Liqback, with a path for judges at `/guide#judges`. |
| `/why-liqback-works.md` | [`docs/WHY_LIQBACK_WORKS.md`](docs/WHY_LIQBACK_WORKS.md) as plain text, linked from the judge path. |
| `/replay` | A Phoenix wallet's recent real liquidations, each beside what a Liqback cover would have paid and cost (modelled). |
| `/embed`, `/embed/docs` | A 360×220 cover card any perp UI can iframe (no script inside), and a cover link, `/?wallet=…&symbol=SOL`. |

**Cash-Out.** Before a touch, an armed policy shows **Cover value now** (what the pool would pay today) and can sell
back to the pool in two steps. After a touch the pool stops trading, so there is no sell-back: the claim pays $1.00
per YES at expiry.

**Guardian.** Reads the card's positions every 15 seconds while the tab is open. It arms a 1-hour, 80% cover
on a position that is new or within 5% of its liquidation price, at most 3 an hour, 5 a day and $60 of premium a day
(the devnet cap). It stops after 24 hours, and a later cover never costs more than 1.5x the first. It buys with a
signed quote, through the same pool lookup and checks as **Activate Liqback**.

## Why a pm-AMM, not a CPMM or an order book

A liquidation is a *barrier event*: did the price touch K before T? That is a binary market, and its payout is fixed
and held in the pool before anyone buys. There is no slippage at the moment of the wick and no stop that fails to
fill.

| For short-dated liquidation cover | What goes wrong |
|---|---|
| Stop-loss | Closes the perp on the wick and loses the rebound. |
| Options / order book | Short-dated, exact-strike cover has no liquid book. Spreads eat the hedge, and a 5-minute window has no market maker. |
| CPMM (Uniswap-style) | Underwriters bleed to loss-versus-rebalancing as expiry nears, and most of it lands in the last minutes. |
| LMSR | Like a CPMM, it suffers large loss-versus-rebalancing, as a share of pool value, when an outcome token's price is near 0 or 1 ([Paradigm's pm-AMM paper](https://www.paradigm.xyz/2024/11/pm-amm)). Cover tokens live there, at a few cents. |
| Parimutuel | Pays a share of the final pot, so the payout isn't known when you buy. Liquidation cover needs a fixed payout that matches the margin at risk. |
| **pm-AMM** | Liquidity decays as `L·√(T−t)`, so the underwriters' loss is spread evenly to expiry. No LP wipe at the bell, and no book is needed: the pool quotes any window from 5 minutes up. |

Liqback uses `@pm-amm/sdk@0.2.0` unmodified: no custom Rust, no fork, no token, and no program of its own.

## Solvency & Safety

Only what is in the code and logged in [`PROGRESS.md`](PROGRESS.md) with its tests and devnet runs.

- **Each pool backs itself.** A pm-AMM pool's vault holds one mUSDC for each complete YES+NO set, so it can pay every
  winning token whichever way it settles, and an underwriter loses at most their seed. `/safety` reads this pool
  by pool from chain: vault, owed if touched, owed if not, LP seed, premiums in and maximum LP loss, with Solscan
  links for each pool, vault and YES mint. The badge reads FULLY BACKED only when every open pool was read and is
  backed, UNKNOWN when any read fails and UNDERFUNDED when one is short by 0.01 mUSDC or more. A gap under 0.01
  mUSDC, left by pm-AMM's withdraw rounding, reads BACKED · ROUNDING DUST with the exact gap shown. The badge is
  never green by default.
- **Pull on touch.** On a touch the keeper withdraws all of its liquidity from the pool in one priority-fee
  transaction, prepared in advance, and redeems the YES+NO pairs. A later buy fails with InsufficientLiquidity
  (6004), and cover already sold still pays. The touch memo goes out only after the withdraw lands. On devnet, a
  script tried to buy at +1 s, +5 s and +30 s after a touch: on the final code every buy it sent failed with 6004.
- **Halt zone.** A live pool stops selling, and the keeper pulls its liquidity, once the price is within 1% of the
  strike, measured from the price feed furthest from it. A new live pool's trigger sits more than 1% from the price
  (at least 1.5% for a 5-minute window), so no pool opens already halted; the ±0.25% 5-minute trigger is for the
  simulated preset only. A simulated pool halts within min(1%, half the strike's opening distance).
- **Crisis pause.** If any feed ranges 1.5% or more within 5 minutes, or 4% within 60 minutes (high to low), the
  keeper pulls every pool on that asset and opens none there until 20 calm minutes have passed. An asset is also in
  CRISIS when its newest price is older than 30 s, or when its realized σ is over 2× the base σ: then the keeper pulls
  its liquidity from every live pool on it, and the pause ends after 20 minutes in a row back under 1.5× the base σ.
  Get Covered then says cover is **Paused by circuit breaker**, and covers already bought keep tracking and settle as
  usual. Between 1.5× and 2× (ELEVATED) no live 24 h cover is sold. On the public devnet beta the badged sandbox
  (`:D`) pools are left running during a crisis (`DEMO_IN_CRISIS`), so a visitor can still try the flow; live pools
  stay paused. The base σ is 0.85 for SOL, 0.75 for BTC and 0.80 for ETH.
- **Sale rules.** A cover for a real position needs a quote the server signs after reading the position from Phoenix
  itself: an open position on that side, a real liquidation price at least 1% from the mark, at least $10 of
  collateral, and a payout of at most the margin and $500. The quote is good for 20 s, is bound to the buyer, the
  account, the pool and the payout, and is limited to 20 a minute per visitor; the keeper refuses a live sale without
  one. Nothing sells on a price older than 10 s, in a pool's last 60 s, or on an asset in CRISIS. The simulated
  preset is exempt, and badged so.
- **Price floor.** A live pool is seeded at 1.3 × the touch probability at σ_eff = max(base σ, 1.25 × 15-minute
  realized σ), never under a 3% or over a 95% price, and the buy page refuses a live pool priced under 0.85 × 1.3 =
  1.105 × that probability. Both rise with the **busy-side surcharge**, min(3, 1 + imbalance + 0.5 × the last hour's
  move toward the side's trigger in %), where imbalance is how far cover sold on one side of an asset outweighs the
  other. The quote breakdown shows it. Simulated pools are seeded at 1.05 × the touch probability (the same 3% and
  95% bounds) and their floor is that probability itself.
- **Caps.** One policy pays at most $500. A pool's seed is up to $5,000 or half the keeper's mUSDC, whichever is
  less. Seed in open pools stays within 80% of the keeper's mUSDC overall and 40% per asset, and a new live pool
  also needs it within 60% overall and 40% on its side (every DN pool, or every UP pool). If the seed would be more
  than 40% of the keeper's mUSDC, a live pool's seed and the $500 cap shrink in proportion. Live 24 h pools hold at
  most 25% of it. Open pools are capped (`KEEPER_MAX_OPEN_MARKETS`, default 16, never over 40). These are the devnet
  profile's values, the one the public beta runs; it sets no per-wallet cap. `PROFILE=mainnet-beta` requires every
  cap, per side and per wallet included, with no defaults, refuses a share above 80% overall, 40% per asset or 50%
  per side (the 60% and 40% above still apply), and will not start with the wick simulator, burner fee grants or the
  faucet on. The keeper still refuses a mainnet RPC under either profile, so today that profile is a rehearsal on
  devnet.
- **Kill switch.** `ADMIN_KILL=1`, `POST /admin/kill` (the admin token, from an allow-listed IP, rate-limited) or a
  daily loss stop (`DAILY_LOSS_STOP_PCT`, off on the devnet profile unless set) turns it on. The keeper then opens no
  pool, sells no cover, refuses the simulated wick and pulls its own liquidity from every open pool; resolution, touch
  memos and claims keep running. Health pages while it is on.
- **Seed recycling.** After a pool resolves, the keeper takes its liquidity back to fund the next pool, and records a
  pool as done only when the chain shows it holds nothing there; a daily sweep re-checks resolved pools older than
  24 h. It never claims ahead of a buyer: pm-AMM's withdraw math can leave a few micro-tokens more of one side than
  the vault holds, so before claiming, the keeper burns whatever of its own winning tokens the vault could only pay
  by taking from another holder.
- **Touch rule.** A down barrier is touched when the Phoenix **mark** (what Phoenix liquidates on) is ≤ K, or when
  two of mark, oracle and Pyth are ≤ K within 0.3% of each other; an up barrier the same way with ≥ K. Either way
  it must hold in two consecutive samples at least 2 s apart, so one bad print on one feed pays nothing. Pyth counts
  only when its `publish_time` is within 10 s and its confidence interval is within 0.5% of price. The live keeper
  runs without Pyth, so there a touch is the mark at or through K twice, 2 s apart.
- **Proof memo.** `ABG-TOUCH/1|name|px=…|src=…|ts=…|mark=…|oracle=…|min=…|max=…|sim=0`, with `pyth=…` after `oracle`
  when Pyth counted, then `|rule=…|cts=…|cpx=…|mts=…|ots=…|pts=…` on a live touch: the rule that fired, the
  confirming sample's time and price, and each feed's own timestamp. It sits in a transaction that also references
  the market account, so it shows in the market's history. A memo that fails to land is retried on later keeper
  ticks, up to eight times in the hour after the pool ends.
- **Resolution.** A pool with a touch memo resolves YES just after `endTs`. Any other pool waits until two minutes
  after `endTs`, so the last 1-minute candle is final, and is judged from evidence about its own window: a
  keeper-signed memo in the market's history, or Phoenix's 1-minute mark candles for the window. It resolves NO only
  when every minute of the window has a candle and none reaches K. A failed read, a missing minute or a cross only
  at the window's edge holds the pool and raises an alert. A one-minute candle cannot show two samples, so a whole
  candle through K still counts as YES there. One keeper ticks at a time, under a lease file on its volume.
- **Resolution verifier.** Every 5 minutes a separate checker (`keeper/verifier.ts`, sharing no code with the
  resolver) re-derives the outcome of every pool resolved in the last hour from Phoenix's candles and the touch
  receipts. A mismatch turns health red, and the last run's counts are in `/api/health`.
- **Program pin.** The pm-AMM program is pinned by its deploy slot and code hash and re-checked every 2 minutes. An
  upgrade turns health red.
- **Health.** `/api/health` (site) and `/health` (keeper) report green, amber or red with the alerts behind it, and
  answer 503 when red. Fly's machine check asks `/live` instead (has the keeper run a pass in the last 60 s?),
  because a red alert is not something a restart fixes.
- **Spend limits.** Opening a pool costs the keeper rent it never gets back, so a new pool is allowed 5 a minute and
  6 an hour per visitor IP, and 5 a minute and 12 an hour across everyone. A sandbox pool needs no signed quote, so
  sandbox pools have their own caps that never touch those: 3 a minute and 6 an hour per visitor IP, 3 a minute and
  10 an hour across everyone, and at most 6 open at once. Joining an open pool is free. The
  simulated wick is limited to 10 a minute per IP and a manual keeper tick to 30 a minute, and a tick that arrives
  within 2 seconds of the last pass shares it. Request bodies over 4 KB are refused. A pool for a live position
  opens only after the keeper reads that position from Phoenix itself, so a browser cannot send it a made-up
  liquidation price.
- **Fee sponsorship.** When Predict's faucet sends no devnet SOL, the keeper sends that burner 0.012 devnet SOL,
  only to wallets that already hold faucet mUSDC and are out of SOL: once per wallet per hour and at most 5 times per
  wallet ever, at most 60 grants an hour in total, within a daily budget of 0.25 SOL (`GAS_DAILY_BUDGET_SOL`), and
  never below the keeper's own 1 SOL reserve.
- **Test funds from Liqback.** Whenever a wallet holds less than one cover costs, "Get test funds from Liqback"
  (`POST /api/cover/faucet`, keeper `POST /faucet`) sends it 100 test mUSDC, and 0.02 SOL for fees to a wallet holding
  less, in one transaction out of a separate test-funds wallet the keeper derives from its own key. The keeper's own
  wallet never pays: when the test-funds wallet runs short, claims are refused. Limits: one claim per wallet per 24
  hours, 15 per network (a hashed IP, kept 24 hours) and 40 in all per 24 hours. `/api/health` shows the test-funds
  wallet's balances and claims left, amber under 20. It is our own wallet, so traction leaves it out. Predict's
  faucet is asked again after its `retry-after`.

**Survives crashes and pumps.** We replayed Liqback's pool math against real Binance SOL 1-minute prices from nine
market regimes: the FTX collapse (−62% in 9 days), the Aug 5 2024 flash crash, the Jan 2025 run to $295, an +80% bull
grind, a choppy sideways month, two bear markets and the last 30 days (−38%). Across 42,048 simulated runs, no pool
ever owed more than the collateral in its own vault, because every cover is fully backed in its own pm-AMM vault. With
our hardened risk rules (volatility pauses, a 1% no-sale zone near strikes, 24h exposure caps and busy-side pricing),
the underwriting pool's worst result in any regime was −6.3%, with a worst drawdown of 11%. Cover sales paused
automatically for 76% of the FTX window, so new covers weren't sold into the crash. Backtest on assumed buyer demand.
It is not a guarantee, and underwriters can lose their deposit.

## What is real and what is simulated

| | Real | Simulated or estimated |
|---|---|---|
| Prices, candles, positions | Phoenix mainnet, read-only | — |
| The default position | Opened at the live Phoenix price | The position itself: badged SIMULATED · DEMO |
| **Try a real trader** | A public Phoenix mainnet account from a fixed list, read live. If no account on the list holds a position, one of the most recent traders on Phoenix: the signers of the newest fills, looked up on Solana mainnet's public RPC (`api.mainnet-beta.solana.com`, read-only, public transactions only) | — |
| Cover, pools, resolution, claims | Real transactions on Solana devnet, through Predict's pm-AMM program | — |
| Money | — | mUSDC is a devnet test token from Predict's faucet, with no value |
| The −4% / +4% wick | — | The Demo tool button: sandbox pools (`:D`) only, memo `sim=1` |
| A touch on a non-sandbox pool | The keeper's own Phoenix samples, or Phoenix candles | — |
| Wick Tape | Phoenix's real liquidation fills, last 24 h, mainnet | — |
| Replay | The wallet's real Phoenix liquidations | What Liqback would have cost and paid: modelled |
| `/safety` | Vaults and supplies read from chain | The crash test: a simulation on live pool state |
| Earn Yield | The pools and their deposits on devnet | Safe/Boost yield: backtest estimate; tranche deposits off |
| `/embed` card | The position, read from Phoenix | The price: an estimate; the final quote is on Liqback |
| Traction (`/stats`, top bar) | Read from chain | — (our own test wallets and sandbox pools are left out) |

## Devnet proof

Pools the live keeper opened, read from `GET /api/keeper/state` and checked on Solscan. These are our own test runs,
not user traction.

The whole loop, with the pull before the memo: sandbox pool `ABG:SOL:DN:55.4000:1796509040:D`
([`2kH6QH…`](https://solscan.io/account/2kH6QHggiQwxkwxU8PVWUFabDobZ4PLUEeRAzMMZkQ5T?cluster=devnet)), 5 Dec 2026.

| Step | Transaction |
|---|---|
| Keeper creates and seeds the pool | [`4QGDny…`](https://solscan.io/tx/4QGDnyrcDVrnYDjEMAf6HdJuAGUo5HtCLYpkwv216fP6BzZmeN7oqdaX1unJjxoUiUa4n8Q7JB7fVSrf8eBnDT8V?cluster=devnet) |
| Buyer arms cover (swap mUSDC → YES) | [`4S2BsF…`](https://solscan.io/tx/4S2BsFmh3QVdFf8yy9tF5DJNJ65CzjY4kLVPcyTFq8Ut9Q8BYgscVPJ2Mgx9ivkRbtkQTP2QBoPmjzo6aUB8xrxg?cluster=devnet) |
| Simulated wick: keeper withdraws its liquidity | [`3KyrBz…`](https://solscan.io/tx/3KyrBz1NHFnmJgLHmcrbsiqw2Z6KJKPG125r5WgM6oUgjxxrGDfhNJq1TjCm5smeQkD1Y4cQBraF7MYY8jKniikB?cluster=devnet) |
| Touch proof memo, after the withdraw (`sim=1`) | [`3SwMpg…`](https://solscan.io/tx/3SwMpggYbwbFuhh3P1hBsBogvw4f7ZTbGQgw71xCrXDgRNtNaVHbmzejNNnDjR3pJEEDv6fjmT5ub6kWCFGpxdY3?cluster=devnet) |
| Keeper resolves YES after expiry | [`2f1LEr…`](https://solscan.io/tx/2f1LEr4mFBv2Gg1ofwHVeEy252NLksteFawPw4b2xpSAnSvoPVKPNTYAyYBKf5HDeYfgHkVGZ6ZCnjQZmHWcEWt9?cluster=devnet) |
| Buyer claims | [`2aDuJH…`](https://solscan.io/tx/2aDuJHMiB2YbeVSKkys3mWPBSFHnZUbWJKfjZmn6oVmUQLB1ZH93ZoiUo41kPwwrK3MFZYJN2nYyTo4zX2C5humg?cluster=devnet) |

A pool nobody touched resolves NO from Phoenix's candles, two minutes after it ends: `ABG:BTC:DN:42567.0000:1796508685`
([`2wcZNd…`](https://solscan.io/account/2wcZNdzMrzz2EkiqnjtxvMvUB71ipPq8k3sMAfACVg8y?cluster=devnet)).

| Step | Transaction |
|---|---|
| Keeper creates and seeds the pool | [`2VonkF…`](https://solscan.io/tx/2VonkfNtNC5JFxtN36fydidxpiJpYD7FNkQwXFTSQ24f6SCtJHEifchnDJfdSgzab4kz1JGYJBcCQBkQbwsNCeXy?cluster=devnet) |
| Keeper resolves NO | [`3ABQcC…`](https://solscan.io/tx/3ABQcCjeYwrdNKU2zWhpxUFWS6YtnvtawRkZPTCNzz3rYXi8t39o12SyZzXQKUvvSwcUXaPsdyMGVgLgUDtYjCMQ?cluster=devnet) |

The site's proof strip and `/stats` pick their links live from the keeper. `npm run smoke` runs the whole loop through
the same code the app uses; its runs and signatures are logged in [`PROGRESS.md`](PROGRESS.md), the latest output in
[`artifacts/smoke-latest.log`](artifacts/smoke-latest.log).

## pm-AMM usage (PREDICT bounty)

- **Every cover is a pm-AMM pool.** Liqback deploys no program. It uses `@pm-amm/sdk@0.2.0` and Predict's burner
  kit (`src/lib/pmamm-kit/`, copied unmodified) against the devnet program and Predict's mUSDC.
- **Instructions used on-chain:** `InitializeMarket` + `DepositLiquidity` (one transaction per pool, so the `endTs` in
  the pool's name is the one in the account), `Swap` (buy cover, and sell it back on Cash-Out), `WithdrawLiquidity` +
  `RedeemPair` (the pull on touch, and underwriter exits), `ResolveMarket`, `ClaimWinnings` and `ClaimLpResiduals`.
  Between them, the histories of the two pool accounts linked above hold every one.
- **Both sides of each pool.** Traders buy YES on Get Covered. Underwriters deposit liquidity on Earn Yield and
  claim their residuals after settlement.
- **Pricing through the kit's quote.** Every premium comes from `quoteSwap`. The solver scans geometrically for a
  bracket, then bisects 15 steps inside `(0, yStar·1.03]`, always with `minOutput`. Executable quotes are priced 3
  seconds ahead, because a swap lands a few seconds after it is quoted and pm-AMM liquidity decays in between. When a pool
  is too shallow, a fair-fill guard sells less at a fair price instead of the full amount at a poor one: the average
  fill may be at most 2.5× the pool's marginal price.
- **Time decay is the point.** Windows run from 5 minutes to 24 hours, the range where `L·√(T−t)` matters most.
- **Counted from chain.** `/stats` counts Liqback's pools, swaps and fees on pm-AMM, with our own test swaps shown
  apart from traction.
- **Where to read it:** `src/lib/engine/quote.ts` (pricing), `keeper/core.ts` (pool creation and caps),
  `keeper/pull.ts` (pull on touch), `keeper/resolver.ts` (resolution), `src/lib/safety/` (the solvency ledger).

## Honest limits

- **Parametric.** Liqback pays when the price touches the strike, not when Phoenix actually liquidates you. It can
  pay when you were not liquidated, and it does not pay if you are liquidated without the price touching the strike
  in the window (for example, after your margin changed).
- **Keeper-resolved.** The keeper wallet creates every pool, is its market authority and resolves it. You trust that
  it reports the price honestly. You can check it: the pool, the swap, the memo, the resolution and the claim are all
  on Solscan, linked from every policy page.
- **Permissionless pools.** Anyone can create a pm-AMM market or add liquidity to one. Only `ABG:` pools the keeper
  created are Liqback cover. Underwriters lose when a barrier is touched.
- **Devnet play money.** Cover is devnet mUSDC. Positions are read from Phoenix mainnet; no real money moves anywhere.
  Liqback never places or routes orders on Phoenix.
- **Unaudited.** Neither Liqback nor the pm-AMM program has had an audit.
- **Depth bounds cover.** A pool can sell roughly its seed in YES, and price impact grows with payout ÷ depth.
  Measured at a 3% seed price on a 5-minute pool: a $5,000 pool sells a $400 payout for $14.56 (27.5x); a $500
  pool sells $200 for $14.51. The keeper is the first underwriter, and repeated wick demos thin the next pool until
  Predict's faucet refills it.
- **Selling back pays the pool's price, not $1**, minus the fee. The UI says so before you confirm.
- **Estimates are estimates.** Earn Yield figures are backtest estimates, never a promise. The embed card's price is
  an estimate. Replay is modelled.
- **The keeper's memory is bounded.** It keeps about 400 pools and the last 2,000 events. Past that the counts on the
  site undercount; the pools, memos and resolutions stay on-chain.
- **Price sources.** The public beta's keeper runs without a Pyth key, so its touches come from the Phoenix mark
  alone. The keeper reads through Helius's devnet RPC; the site and visitors' browsers use the public devnet RPC.

## What's next

- **Mainnet, in this order:**
  1. **Audit first**, of the keeper and of how it uses pm-AMM.
  2. **A mainnet beta with tiny caps**, on its own deployment and a fresh keeper key: a wallet adapter only (no
     burner, no faucet, no fee sponsorship), per-cover and per-wallet limits, and a kill switch that stops sales but
     never resolution or claims. Those caps and the switch already exist in code (`PROFILE=mainnet-beta`, rehearsed
     on devnet); the keeper refuses a mainnet RPC until this step.
  3. **Outside LPs** in the Safe and Boost tranches, only after the audit.
- A multisig keeper authority, and resolution from a signed oracle feed instead of the keeper's own samples.
- Once Phoenix and Predict share a cluster, arm the cover in the same transaction as the trade.

## Run it

Needs Node 20 or newer.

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
| `npm test` | Unit tests (Vitest), including checks that this README's figures match the code |
| `npm run test:e2e` | Playwright against a production build and real devnet, at 1440×900 and 390×844. Uses the system Edge/Chrome if Playwright's own browser is not installed. Do not run it next to `npm run dev` |
| `npm run lint` / `npm run typecheck` / `npm run build` | ESLint / type-check / production build |

Both `npm run smoke` and `npm run test:e2e` run an in-process **test keeper** with a devnet key of its own, made on
the first run under the git-ignored `.data/e2e/`. Fund that wallet with at least 1.5 devnet SOL from a devnet faucet
before the first run; it asks Predict's faucet for its mUSDC. Neither command signs with your keeper key or adds to
the traction bar. Progress and gate results are logged in [`PROGRESS.md`](PROGRESS.md);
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
curl https://<your-app>.fly.dev/live         # {"ok":true,"lastTickAgeSecs":…}
```

`fly.toml`'s machine check asks `/live` (a pass in the last 60 s). `/health` is the full status with its alerts and
answers 503 on any red one, such as low SOL, which a restart cannot fix.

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
- Run *Try it in 3 steps* on the live URL, through to **Claim**.
- Keep the keeper at ≥ 2 devnet SOL. Its mUSDC balance is the depth of every new pool. Under 2 SOL the top bar
  reads **KEEPER LOW ON SOL**; under its 1 SOL reserve it opens no pool and pays no new wallet's fees, and the bar
  reads **KEEPER OUT OF SOL**.
- Once the worker is live, add the same `NEXT_PUBLIC_KEEPER_URL` to your local `.env.local`, so `npm run dev` on
  your laptop does not act as a second keeper on the same key.

The type-check, the linter, the unit tests and a production build run locally before every push to `main`.
`.github/workflows/ci.yml` runs the same four checks on GitHub, but only when started by hand from the Actions tab.
From 4 Dec 2026 GitHub stopped starting those runs on this repository (a GitHub account setting, not the code), so
on 8 Dec 2026 the workflow's push and pull-request triggers were removed, and a missing check on a commit says
nothing about it. The record of each change is the local gate, logged with its results in [`PROGRESS.md`](PROGRESS.md).
The three fonts are files in the repo (`src/assets/webfonts`), so the build downloads nothing.

## Credits

- **[Predict / pm-AMM](https://predict-pm-amm.dev)** — the AMM, the SDK, the devnet faucet and the burner-wallet kit.
- **[Phoenix](https://phoenix.trade)** — perp positions, mark and oracle prices, candles and liquidation fills.
- **[Pyth](https://pyth.network)** — optional third price source via Hermes. The public beta's keeper runs without
  a Hermes key, so today its touches come from the Phoenix mark alone.
- **[Helius](https://helius.dev)** and **[OrbitFlare](https://orbitflare.com)** — hackathon RPC sponsors. The app
  marks one of them "live" only where it is wired. On the public beta the keeper reads through Helius's devnet RPC
  (the site says "keeper RPC · live", from the keeper's own report); the site and visitors' browsers use the public
  devnet RPC, and OrbitFlare is not in use.
- **Solana Spark** — the PREDICT bounty.
- **[Solflare](https://solflare.com)** — the Solflare mark (`public/brand/solflare.svg`, Solflare's own app icon,
  unmodified) belongs to Solflare. It is shown only beside "Connect Solflare", to identify the wallet.

On-chain addresses (Solana devnet): pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` · mUSDC mint
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Liqback deploys no program of its own.

## License

[MIT](LICENSE). Two parts keep their own terms: `src/lib/pmamm-kit/`, copied unmodified from Predict's pm-AMM
hackathon kit, and the fonts in `src/assets/`, under the SIL Open Font License 1.1.

`LIQBACK PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`
