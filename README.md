# Liqback for Phoenix

**One tap and your liquidation pays you.**

**Public Beta · Devnet** · *Mainnet coming soon.* Devnet test funds only — no real money.

**Live site:** https://liqback.vercel.app · **Judges start here:** https://liqback.vercel.app/guide#judges

## What it is

Liqback (formerly Airbag) is liquidation cover for traders on [Phoenix](https://phoenix.trade), a perpetual futures exchange on Solana.

- **The problem.** One sharp price spike (a "wick") to your liquidation price closes your leveraged position and takes your margin, even if the price comes straight back.
- **The cover.** You pay a small premium up front and pick a time window, from 5 minutes to 24 hours.
- **The payout.** If the price touches a line just before your liquidation price inside that window, a fixed payout locks for you. You claim it when the window ends.
- **Otherwise.** The cover expires, and the premium was its cost.

> Payout locks in on touch, claimable at settlement.

**An example.** The site's sample position is a 25x long on SOL with $500 of margin. Full cover on a 5-minute window is quoted at about $19.01 when the pool holds its full $5,000, and it pays $500 if the price touches the line.

![The Get Covered page. The cover card reads: you pay $19.01, you get $500.00 if touched.](docs/guide-shots/home-d.png)

`Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`

Built for the Solana Perps & Prediction Markets hackathon and the PREDICT Spark pm-AMM bounty.

## Try it in 3 steps

No wallet, no extension, no sign-up, and no real money. Open https://liqback.vercel.app in a fresh private window.

1. **Get test funds.** Tap `Try it now — no wallet needed`. The site makes a throwaway wallet in your browser and
   asks Predict's faucet for test mUSDC. Wait for a balance in the wallet pill (top right). If the faucet is busy,
   tap **Get test funds from Liqback**, and Liqback's own test-funds wallet sends 100 test mUSDC and 0.02 SOL for
   fees instead, one claim per wallet per 24 hours.
2. **Activate cover on the demo position.** The card shows a simulated **25x Long SOL** position ($500 collateral,
   opened at the live Phoenix price, so its liquidation line starts 4% below it). Pick a window (5m / 15m / 1h / 24h)
   and a cover level (50% / 80% / 100%), or keep what the card offers, and tap **Activate Liqback**. That is one real
   transaction on Solana devnet, and the card reads **LIQBACK ARMED** with a link to it on Solscan. The premium is a
   live quote: about 4% of margin for full cover on a 5-minute window when the pool has its full $5,000 seed
   ($19.01 for $500), under half that at 50%, and more when the keeper's balance seeds a thinner pool.
3. **See the payout lock.** Tap the badged **Demo tool · Simulate -4% Scam Wick**. It simulates a price spike on
   your sandbox pool only, and the payout locks. The claim opens when the pool ends (a 5-minute pool runs
   5 min 25 s). **Claim** pays $1.00 for each YES share.

Then:

- **Read the guide:** https://liqback.vercel.app/guide, or [`docs/HOW_TO_USE_LIQBACK.md`](docs/HOW_TO_USE_LIQBACK.md) here, with screenshots.
- **Check your own position:** **Paste Phoenix wallet** reads a real Phoenix account, read-only.
- **See the other side:** [Earn Yield](https://liqback.vercel.app/earn) is for underwriters, the people who fund the pools.

## How it works

- **Each cover is its own small market** with one yes-or-no question: will the price touch this line before the window ends? The markets run on [Predict's pm-AMM](https://predict-pm-amm.dev), an on-chain market maker made for prediction markets.
- **Buying cover is buying YES shares** in that market. Each YES share pays $1.00 if the price touches the line, and the pool's vault holds the money to pay every share it has sold.
- **A keeper watches the price.** One server process samples Phoenix's prices every 2 seconds. On a touch it records the proof on-chain, and after the window it settles the market.
- **Underwriters fund the pools.** They earn the premiums, and they lose when a line is touched.
- **Nothing here touches your Phoenix account.** Positions and prices are read from Phoenix mainnet, read-only. Cover is bought with test mUSDC on Solana devnet. Liqback never takes custody and never places orders on Phoenix.

```mermaid
flowchart LR
  P["Phoenix position<br/>mainnet, read-only:<br/>mark price, liquidation price"]
  M["pm-AMM cover market<br/>Solana devnet:<br/>one pool per trigger and window,<br/>YES pays $1 on a touch"]
  K["Keeper settlement<br/>samples Phoenix prices, pulls its<br/>liquidity on a touch, writes the proof<br/>memo, resolves after expiry"]
  P -->|"trigger set just before liquidation"| M
  M -->|"trader swaps mUSDC for YES"| K
  K -->|"resolved YES: claim $1.00 per YES"| M
```

The site is Next.js on Vercel and the keeper runs on Fly.io. The full diagram, each step and every page are in [`docs/TECHNICAL.md`](docs/TECHNICAL.md).

## What is real and what is simulated

| | Real | Simulated or estimated |
|---|---|---|
| Prices, candles, positions | Phoenix mainnet, read-only | — |
| The default position | Opened at the live Phoenix price | The position itself: badged SIMULATED · DEMO |
| **Try a real trader** | A public Phoenix mainnet account from a fixed list, read live. If no account on the list holds a position, one of the most recent traders on Phoenix: the signers of the newest fills, looked up on Solana mainnet's public RPC (`api.mainnet-beta.solana.com`, read-only, public transactions only) | — |
| Cover, pools, resolution, claims | Real transactions on Solana devnet, through Predict's pm-AMM program | — |
| Money | — | mUSDC is devnet test money from Predict's faucet, with no value |
| The −4% / +4% wick | — | The Demo tool button: sandbox pools (`:D`) only, memo `sim=1` |
| A touch on a non-sandbox pool | The keeper's own Phoenix samples, or Phoenix candles | — |
| Wick Tape | Phoenix's real liquidation fills, last 24 h, mainnet | — |
| Replay | The wallet's real Phoenix liquidations | What Liqback would have cost and paid: modelled |
| `/safety` | Vaults and supplies read from chain | The crash test: a simulation on live pool state |
| Earn Yield | The pools and their deposits on devnet | Safe/Boost yield: backtest estimate; tranche deposits off |
| `/embed` card | The position, read from Phoenix | The price: an estimate; the final quote is on Liqback |
| Traction (`/stats`, top bar) | Read from chain | — (our own test wallets and sandbox pools are left out) |

## For judges

- **Judge tour:** https://liqback.vercel.app/guide#judges
- **Live proof:** https://liqback.vercel.app/proof
- **Solvency, read from chain:** https://liqback.vercel.app/safety
- **Usage, counted from chain:** https://liqback.vercel.app/stats
- **[Why Liqback works (math + proof)](docs/WHY_LIQBACK_WORKS.md)** ([PDF](docs/WHY_LIQBACK_WORKS.pdf)): a worked example you can check by hand, the pricing rules, and the source of each headline number.
- **[Technical notes](docs/TECHNICAL.md):** the safety rules one by one, the devnet transactions, and how to run and deploy it.

### Why a pm-AMM

A liquidation is a *barrier event*: did the price touch K before T? That is a yes-or-no market, and its payout is
fixed and held in the pool before anyone buys.

| For short-dated liquidation cover | What goes wrong |
|---|---|
| Stop-loss | Closes the perp on the wick and loses the rebound. |
| Options / order book | Short-dated, exact-strike cover has no liquid book. Spreads eat the hedge, and a 5-minute window has no market maker. |
| CPMM (Uniswap-style) | Underwriters bleed to loss-versus-rebalancing as expiry nears, and most of it lands in the last minutes. |
| LMSR | Like a CPMM, it suffers large loss-versus-rebalancing, as a share of pool value, when an outcome's price is near 0 or 1 ([Paradigm's pm-AMM paper](https://www.paradigm.xyz/2024/11/pm-amm)). Cover is priced there, at a few cents. |
| Parimutuel | Pays a share of the final pot, so the payout isn't known when you buy. Liquidation cover needs a fixed payout that matches the margin at risk. |
| **pm-AMM** | Liquidity decays as `L·√(T−t)`, so the underwriters' loss is spread evenly to expiry. No LP wipe at the bell, and no book is needed: the pool quotes any window from 5 minutes up. |

### pm-AMM usage (PREDICT bounty)

- **Every cover is a pm-AMM pool.** Liqback uses `@pm-amm/sdk@0.2.0` and Predict's burner kit unmodified: no custom Rust, no fork, and no program of its own.
- **Instructions used on-chain:** `InitializeMarket` + `DepositLiquidity`, `Swap`, `WithdrawLiquidity` + `RedeemPair`, `ResolveMarket`, `ClaimWinnings` and `ClaimLpResiduals`.
- **Both sides, counted from chain.** Traders buy YES, underwriters deposit liquidity, and `/stats` counts Liqback's pools, swaps and fees on pm-AMM.

## Honest limits

- **It pays on a price touch, not on your liquidation.** It can pay when you were not liquidated, and it does not pay if you are liquidated without the price touching the line in the window.
- **You trust the keeper.** One keeper wallet creates every pool and resolves it. You can check it: the pool, the swap, the memo, the resolution and the claim are all on Solscan, linked from every policy page.
- **Test money only.** Cover is devnet mUSDC. No real money moves anywhere.
- **Unaudited.** Neither Liqback nor the pm-AMM program has had an audit. Mainnet comes after one.
- **Underwriters can lose money.** Earn Yield figures are backtest estimates, never a promise.

The full list, and what comes next, is in [`docs/TECHNICAL.md`](docs/TECHNICAL.md#honest-limits).

## Run it locally

Needs Node 20 or newer.

```bash
npm install
cp .env.example .env.local
npm run keeper:keygen     # generates a DEVNET-ONLY keeper keypair into .env.local and calls the faucet
npm run dev               # http://localhost:3000
```

The keeper needs about 2 devnet SOL, from https://faucet.solana.com. The other commands, the tests and deployment are in [`docs/TECHNICAL.md`](docs/TECHNICAL.md#run-it).

## Credits

- **[Predict / pm-AMM](https://predict-pm-amm.dev)** — the AMM, the SDK, the devnet faucet and the burner-wallet kit.
- **[Phoenix](https://phoenix.trade)** — perp positions, mark and oracle prices, candles and liquidation fills.
- **[Pyth](https://pyth.network)** — optional third price source via Hermes. It is off on the public beta.
- **[Helius](https://helius.dev)** and **[OrbitFlare](https://orbitflare.com)** — hackathon RPC sponsors. On the public beta the keeper reads through Helius's devnet RPC; the site and visitors' browsers use the public devnet RPC, and OrbitFlare is not in use.
- **Solana Spark** — the PREDICT bounty.
- **[Solflare](https://solflare.com)** — the Solflare mark (`public/brand/solflare.svg`, Solflare's own app icon,
  unmodified) belongs to Solflare. It is shown only beside "Connect Solflare", to identify the wallet.

On-chain addresses (Solana devnet): pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` · mUSDC mint
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Liqback deploys no program of its own.

## License

[MIT](LICENSE). Two parts keep their own terms: `src/lib/pmamm-kit/`, copied unmodified from Predict's pm-AMM
hackathon kit, and the fonts in `src/assets/`, under the SIL Open Font License 1.1.

`LIQBACK PROTOCOL v0.1 · NON-CUSTODIAL SOLANA INSTRUMENT`
