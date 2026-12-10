# Liqback for Phoenix

**One tap and your liquidation pays you.**

**Public Beta · Devnet** · *Mainnet coming soon.* Devnet test funds only — no real money.

**Live site:** https://liqback.fun (liqback.vercel.app also serves the site) · **Judges start here:** https://liqback.fun/guide#judges

**Demo video (1:37):** https://liqback.fun/liqback-demo.mp4

**Try it in 60 seconds, no wallet:** open https://liqback.fun, tap “Try it now — no wallet needed”, then **Activate Liqback**.

**Built during the hackathon:** everything in this repository was written during the hackathon; the first commit is dated Dec 3, 2026. Three parts are not ours: Predict's pm-AMM hackathon kit (`src/lib/pmamm-kit/`), unmodified apart from one comment line in `burner.ts`; three open fonts; and the Solflare mark (`public/brand/solflare.svg`), unmodified.

## What it is

Liqback (formerly Airbag) is liquidation cover for traders on [Phoenix](https://phoenix.trade), a perpetual futures exchange on Solana.

- **The problem.** One sharp price spike (a "wick") to your liquidation price closes your leveraged position and takes your margin, even if the price comes straight back.
- **The cover.** You pay a small premium up front and pick a time window, from 5 minutes to 24 hours.
- **The payout.** If the price touches a line just before your liquidation price inside that window, a fixed payout locks for you. You claim it when the window ends.
- **Otherwise.** The cover expires, and the premium was its cost.

**An example.** The site's sample position is a 25x long on SOL with $500 of margin. Full cover on a 5-minute window is quoted at about $19.01 when the pool holds its full $5,000, and it pays $500 if the price touches the line.

![The Get Covered page. The cover card reads: you pay $19.01, you get $500.00 if touched.](docs/guide-shots/home-d.png)

`Position: Phoenix mainnet (read-only) · Cover: Solana devnet (mUSDC)`

Built for the Solana Perps & Prediction Markets hackathon and the PREDICT Spark pm-AMM bounty.

## Try it in 3 steps

No wallet, no extension, no sign-up, and no real money. Open https://liqback.fun in a fresh private window.

1. **Get test funds.** Tap `Try it now — no wallet needed`. The site makes a throwaway wallet in your browser, and Predict's faucet fills it with test mUSDC.
2. **Activate cover.** On the sample 25x Long SOL position, tap **Activate Liqback**. The card reads **LIQBACK ARMED** with a link to the transaction on Solscan.
3. **See the payout lock.** Tap **Simulate -4% Scam Wick**, the demo tool. The payout locks, and you claim it when the 5-minute pool ends.

Stuck, or want the detail? See the [guide](https://liqback.fun/guide), or [`docs/HOW_TO_USE_LIQBACK.md`](docs/HOW_TO_USE_LIQBACK.md) here, with screenshots. Each step in full is in [`docs/TECHNICAL.md`](docs/TECHNICAL.md#try-it-step-by-step).

Next: **Paste Phoenix wallet** reads your own Phoenix position, read-only, and [Earn Yield](https://liqback.fun/earn) shows the underwriters' side.

## What's new

**Dec 10, an early sell-back fee (behind a flag, off)**

- **Selling cover back in its first minutes can carry a fee to the pool's backers.** With the switch on (`EXIT_FEE` in `src/config/lp-levers.ts`), cover cannot be sold back for 2 minutes after it was bought, and a sale back then pays a fee that starts at 3% of what the pool pays and falls in a straight line to nothing 15 minutes after the purchase. The fee goes to the keeper's book in the same transaction as the sale. The cash-out panel shows the value after the fee and a line saying the fee. The switch is off, so the site is unchanged.

**Dec 9, a zoomed price chart (not deployed yet)**

- **The chart's scale fits the price, so its moves show.** The scale is now set by the last 30 minutes of mark and oracle prices, centred on the live price, which fill about the middle 60% of the height (45% to 60%, so the gridlines land on round steps), and it is never narrower than 0.15% of the price. It has 4 or 5 gridlines on a round step (such as $0.25 on SOL or $100 on BTC). A trigger or liquidation line off the scale is not drawn; its tag is pinned to the chart's edge with its distance from the price, as the position card works it out ("3.97% ↓"), and the payout zone shows as a thin strip on that edge. When the price comes near, the lines and the zone are drawn where they are. During a simulated wick the scale takes in the wick, the trigger and the liquidation line, so the touch is drawn where it happened. Before, a 25x position's liquidation line, about 4% away, set the scale, and half an hour of SOL looked like a flat line.

**Dec 9, simpler Get Covered (not deployed yet)**

- **A shorter Get Covered page, and the price in the middle of its chart.** The chart's scale now centres on the live price; the trigger and liquidation lines stay on it when they are within 6% of the price, and a line further away keeps its tag on the chart's edge. Before, the liquidation line set the scale, so the price always sat at the top. Below the proof strip, the safety rules, the latest Phoenix liquidations, "How it works" and "What is real here" are now closed rows in one "More about Liqback" card. The Earn Yield and Replay cards and the live activity feed left the page: Earn Yield is in the header, Replay in the position card and the footer, and the feed is on Earn Yield, under "Advanced: back one pool directly". On a phone, the bar with the price, the payout and Activate Liqback shows from the first screen. The words shown on the page went from about 900 to about 350.

**Dec 9, wallet logos (not deployed yet)**

- **Wallet logos in the picker.** Phantom and Backpack now show their own marks under "Get a wallet", as Solflare already did, each copied unmodified from the wallet's brand page and served from this site. A wallet installed in the browser still shows the icon it registers. Coinbase Wallet keeps its initial: Coinbase publishes no Wallet icon.

**Dec 9 release**

- **Connect your own wallet.** Phantom, Solflare, Backpack and other Solana wallets that support Wallet Standard connect from the wallet picker, beside "Use a test wallet", the no-setup devnet wallet.
- **Pick the site's colour.** A colour picker changes the site's accent and logo colour, in your browser only. The default stays rescue orange (#FF4D00).
- **Profiles and a leaderboard.** Each wallet has a public profile at `/profile/<wallet>` with its covers, read from the keeper's index of chain. A wallet that has bought cover can sign to save a name and a colour. The leaderboard at /leaderboard ranks outside wallets from chain by covers bought, then payouts locked and claimed, then total cover; the keeper's wallets, its test wallets and sandbox pools are left out.
- **Stuck-price guard.** If Phoenix's mark price stops moving while the oracle or Pyth moves, or stays far from both, Liqback pauses new cover on that asset, leaves the stuck mark out of the touch rule, and holds settlement rather than settle a pool as untouched over the stuck stretch. The home page's Safety rules list it, and /safety shows whether each asset's Phoenix price is updating.
- **Touch alerts.** When your cover's payout locks, a "Payout locked" moment shows the amount and the proof. Touches on outside wallets' covers show as small labelled toasts; sandbox ones start with "Sandbox:". The "Touch toasts" switch under "Touch alerts" in the footer turns them off.
- **In the code, switched off:** cover on Hyperliquid and Jupiter Perps positions, read-only Pacifica positions, and an "any position" mode. Their switches are off on the public beta; Phoenix is the only venue live.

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
| **Try a real trader** | A public Phoenix mainnet account, read live and read-only | — |
| Cover, pools, resolution, claims | Real transactions on Solana devnet, through Predict's pm-AMM program | — |
| Money | — | mUSDC is devnet test money from Predict's faucet, with no value |
| The −4% / +4% wick | — | The demo button. It works only on sandbox pools, and its on-chain note marks it as simulated (`sim=1`) |
| A touch on a non-sandbox pool | The keeper's own Phoenix samples, or Phoenix candles | — |
| Wick Tape | Phoenix's real liquidation fills, last 24 h, mainnet | — |
| Replay | The wallet's real Phoenix liquidations | What Liqback would have cost and paid: modelled |
| `/safety` | Vaults and supplies read from chain | The crash test: a simulation on live pool state |
| Earn Yield | The pools and their deposits on devnet | Safe/Boost yield: backtest estimate; tranche deposits off |
| `/embed` card | The position, read from Phoenix | The price: an estimate; the final quote is on Liqback |
| Traction (`/stats`, top bar) | Read from chain | — (our own test wallets and sandbox pools are left out) |

## For judges

- **Judge tour:** https://liqback.fun/guide#judges
- **Live proof:** https://liqback.fun/proof
- **Solvency, read from chain:** https://liqback.fun/safety
- **Usage, counted from chain:** https://liqback.fun/stats
- **[Why Liqback works (math + proof)](docs/WHY_LIQBACK_WORKS.md)**: a worked example you can check by hand, the pricing rules, and the source of each headline number.
- **[Technical notes](docs/TECHNICAL.md):** the safety rules one by one, the devnet transactions, and how to run and deploy it.

### Why Solana

Phoenix, the perps Liqback covers, and Predict's pm-AMM both run on Solana, so the position, its price and the cover market sit on one chain (in this beta, Phoenix is read on mainnet and cover runs on devnet). Each trigger and window gets its own market, opened, bought, resolved and claimed on-chain, for windows as short as 5 minutes. That only works where opening a market per trigger and window is cheap and settlement lands within seconds of the window ending; /stats shows the live settle time.

### Why a pm-AMM

A liquidation is a *barrier event*: did the price touch K before T? That is a yes-or-no market, and its payout is fixed and held in the pool before anyone buys.

| For short-dated liquidation cover | What goes wrong |
|---|---|
| Stop-loss | Closes the perp on the wick and loses the rebound. |
| Options / order book | Short-dated, exact-strike cover has no liquid book. Spreads eat the hedge, and a 5-minute window has no market maker. |
| CPMM (Uniswap-style) | Underwriters bleed to loss-versus-rebalancing as expiry nears, and most of it lands in the last minutes. |
| LMSR | Like a CPMM, it suffers large loss-versus-rebalancing, as a share of pool value, when an outcome's price is near 0 or 1 ([Paradigm's pm-AMM paper](https://www.paradigm.xyz/2024/11/pm-amm)). Cover is priced there, at a few cents. |
| Parimutuel | Pays a share of the final pot, so the payout isn't known when you buy. Liquidation cover needs a fixed payout that matches the margin at risk. |
| **pm-AMM** | Liquidity shrinks as `L·√(T−t)`, so underwriters' expected loss is spread evenly over the window instead of piling up at the end. No order book is needed: pm-AMM pools quote every window Liqback offers, from 5 minutes to 24 hours. |

### pm-AMM usage (PREDICT bounty)

- **Every cover is a pm-AMM pool.** Liqback uses `@pm-amm/sdk@0.2.0` and the throwaway-wallet kit (Predict's burner kit), unmodified apart from one comment line in `burner.ts`: no custom Rust, no fork, and no program of its own.
- **Instructions used on-chain:** `InitializeMarket` + `DepositLiquidity`, `Swap`, `WithdrawLiquidity` + `RedeemPair`, `ResolveMarket`, `ClaimWinnings` and `ClaimLpResiduals`.
- **Both sides, counted from chain.** Traders buy YES, underwriters deposit liquidity, and `/stats` counts Liqback's pools, swaps and fees on pm-AMM.

## Honest limits

- **No outside users yet.** On Dec 8, /stats counts 0 outside cover buyers, 0 policies and $0 premiums; every swap so far came from our keeper, test wallets or sandbox pools. /stats also shows 7 underwriter wallets. They are one automated client we have not identified: every 3 hours since Dec 5 a new site wallet deposits $50 into a live pool and withdraws it within 30 seconds. We do not count them as users.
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
- **[Solflare](https://solflare.com)** — the Solflare mark (`public/brand/solflare.svg`, Solflare's own app icon, unmodified) belongs to Solflare. It is shown only in the wallet picker, beside Solflare's name, to identify the wallet.
- **[Phantom](https://phantom.com)**, **[Backpack](https://backpack.app)**, **[Jupiter](https://jup.ag)** and **[Bitget Wallet](https://web3.bitget.com)** — their marks (`public/brand/wallets/`, each wallet's own file from its brand page, unmodified) belong to them. Each is shown only in the wallet picker, beside the wallet's name, to identify the wallet.

On-chain addresses (Solana devnet): pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` · mUSDC mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`. Liqback deploys no program of its own.

## License

[MIT](LICENSE). Three parts keep their own terms, listed in [NOTICE.md](NOTICE.md): `src/lib/pmamm-kit/`, copied from Predict's pm-AMM hackathon kit and unmodified apart from one comment line in `burner.ts`; the fonts in `src/assets/`, under the SIL Open Font License 1.1; and the wallet marks (`public/brand/solflare.svg` and `public/brand/wallets/`), each belonging to its wallet.

`LIQBACK v0.1 · NON-CUSTODIAL · SOLANA DEVNET`
