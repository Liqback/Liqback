# How to use Liqback

**Liqback is liquidation cover for Phoenix perp traders. One tap, and a price wick that would liquidate you pays you instead.**

> **Public Beta · Devnet.** Everything you buy, earn or claim here uses free test mUSDC on Solana devnet. Positions and prices are read from Phoenix mainnet, read-only. **No real money is involved.** Mainnet is coming soon, after an audit and with small caps.

Live site: <https://liqback.fun> · Written Dec 6, 2026 · Screenshots are in [`guide-shots/`](guide-shots/), taken Dec 8, 2026 on a local build with its own test keeper, so their pools, balances and counts are not the live site's. A paused card is explained in section 7.

---

## 1. The idea in 30 seconds

1. **Arm.** You pick a position and pay a small premium for cover at your liquidation price.
2. **Wick.** If price touches your line during the window, your payout locks in.
3. **Paid.** When the window ends (as short as 5 minutes) you claim it.

A stop-loss sells your position at the bottom. Liqback leaves your position alone and pays you instead. Each cover is a real pool on Predict's pm-AMM, so the premium is a live market quote, not a hidden spread. People who back the pools (underwriters) earn the premiums.

It pays when price **touches your line** (this is called *parametric* cover), not when your account is liquidated. It does not guarantee you won't be liquidated.

## 2. The 60-second tour

Open the site. A short guided tour starts on your first visit (7 steps, skippable). Reopen it any time with the **?** button in the header. If you'd rather read, keep going.

![Home page](guide-shots/home-d.png)

## 3. Get covered, step by step

**1. Check the badge.** Look for `PUBLIC BETA · DEVNET` at the top. That means test money only.

**2. Your free test wallet.** The site creates a throwaway devnet wallet in your browser and fills it with 1,000 test mUSDC. You'll see it in the top right (for example `39VZ…sJFr 1,000.00 mUSDC`). You can connect your own wallet instead if you prefer: Connect wallet lists the Solana wallets in your browser, such as Phantom, Solflare or Backpack (set yours to Devnet). Liqback checks the network your wallet reports, where it reports one, and stops if it says mainnet. Not every wallet reports it, so that check is only a reminder: the real protection is that Liqback builds every transaction for devnet and sends it over its own devnet connection, so nothing your wallet signs here can land on mainnet. Clearing your browser data deletes the throwaway wallet, which is fine because it's test money.

**3. Pick a position** on **Get Covered**:
- **Demo position:** a simulated 25x Long or Short SOL, labelled `SIMULATED · DEMO`.
- **Try a real trader:** loads a real Phoenix trader's open position, read-only.
- **Paste Phoenix wallet:** paste any Phoenix wallet address to see its open SOL, BTC or ETH positions. The site only reads; it never asks for keys or a signature for this.

You'll see entry, mark, **LIQ PRICE**, how far away it is, and a red **LIQBACK PAYOUT ZONE** under your liquidation line on the chart.

![Position card with the payout zone](guide-shots/home-instrument-d.png)

**4. Choose your cover** in the **Crash cover** card:

| Control | Options | What it does |
|---|---|---|
| Window | 5m Fast · 15m · 1h · 24h | How long the cover lasts. Longer costs more. First time? Use 5m Fast or 1h. |
| Pays when price hits | Liquidation · −1% · −2% · −3% · −5% · −8% | The line the cover pays at. Closer to price pays more often and costs more. Some options grey out when too close to price. |
| Cover, share of margin | 50% · 80% · 100% | A cover pays at most your verified Phoenix margin and **$500 per cover** in this beta. |
| Stay covered (auto-renew) | Off · 3 windows · 10 windows | Buys the next window for you, with a cap so premiums can't snowball. |

![Cover card](guide-shots/home-quote-d.png)

**5. Read the quote and tap Activate Liqback.** The premium is a live quote. Your wallet signs a normal devnet swap and you'll see **LIQBACK ARMED** with a transaction link.

**6. What triggers the payout.** If the Phoenix mark price (the price Phoenix liquidates on) touches your line during the window, confirmed by more than one sample, the payout **locks in immediately**. One stray print doesn't count. Open your policy page (`/cover/<pool>`) to see the proof: pool opened, barrier touched, resolved on-chain.

![Policy proof page](guide-shots/policy-d.png)

**7. Claim.** Cash is claimable when the window ends. Each winning share pays 1 mUSDC. If price never touches your line, the cover expires worth nothing; the premium was the cost of cover. **Claim promptly:** nothing sweeps the payout to you automatically yet.

**The wick simulator.** On the demo position, a button marked `DEMO TOOL` simulates a wick on a sandbox pool so you can watch a payout in seconds. It's labelled `SIMULATED · DEMO` everywhere and can't make a real pool pay.

**Guardian (optional, off by default).** Turn it on and Liqback buys small covers for you on new positions and on any uncovered position within 5% of its liquidation price. Each is a 1h cover on 80% of margin. It works only while the tab stays open and has hard caps: at most 3 covers an hour, 5 a day, $60 of premium a day, and it stops while cover is paused. It is on for 24 hours at most.

## 4. See what Liqback would have paid: Replay

Open **/replay** (link: "Liquidated on Phoenix before?"). Paste a Phoenix wallet or tap one of the example traders. You'll see the real liquidations next to what a cover would have paid. It is *modelled, not a quote*, covers SOL, BTC and ETH only, and shows liquidated positions only.

![Replay result](guide-shots/replay-result-d.png)

## 5. Earn yield: the other side

Underwriters put mUSDC behind cover pools and earn the premiums. When a cover pays, the underwriters' money pays it. Open **Earn Yield**.

| | **Safe** (senior) | **Boost** (junior, first loss) |
|---|---|---|
| Paid | First: 40% of its share of the income before anyone else | The rest of the income |
| Loses | Last: only if Boost is wiped out | First: pays every claim first |
| Backtest estimate | ~39–40%/yr typical, honest range about 7–40%/yr | ~54–83%/yr typical, range −100% to +85%/yr |
| Worst test window | FTX crash Nov 2022: +1.3% | Aug 5 2024 flash crash: −50.8% |
| Max loss | Your deposit, but only after Boost is at zero | Your whole deposit |

![Earn Yield](guide-shots/earn-d.png)

- **These are estimates, not promises.** They come from a backtest on real SOL prices (Nov 2022 – Dec 2026) with *assumed* trader demand. Past backtests don't predict returns. You can lose your deposit.
- **Calculator.** Choose an amount, tranche and scenario (Typical or Stress). It shows a backtest estimate for a year with the max loss next to it.
- **When tranche deposits open, withdrawals will pay** at the next 6 PM CST close after the pools you back expire, usually within 1–2 days. You can't step out of pools that are already open, which stops anyone pulling out right before a crash.
- **In this beta**, tranche deposits are switched off. You can read the live house book (the keeper's own test capital, split ⅔ Safe and ⅓ Boost) and back one pool directly under "Advanced".

## 6. How we stay solvent

- **Every cover is its own funded pool.** Its vault holds at least the mUSDC owed to winners, whichever way it settles. Check any pool on the **Solvency ledger** (`/safety`); every number links to Solscan.

![Solvency ledger](guide-shots/safety-d.png)

- **Pull on touch.** The moment price touches a line, the keeper withdraws its own liquidity from that pool, so its seed can't be sold as cheap cover after the wick. The ledger shows "LP liquidity pulled". That's the system working.
- **Halt zone.** No cover is sold within 1% of a pool's trigger, in the last minute before it ends, or after it has touched.
- **Fresh prices only.** No sale on a price older than 10 seconds.
- **Caps.** $500 maximum payout per cover (a sandbox pool can fill a few cents over, as in the demo video's $500.42) and at most $5,000 mUSDC seed per pool.
- **Priced above fair.** Live pools cost 1.3× the model's touch odds, more on the crowded side.
- **Tested** in a backtest across 9 market regimes (including the FTX crash and the Aug 2024 flash crash) and with attack tests on devnet.
- **Honest limits.** pm-AMM is unaudited and upgradeable. On devnet the Liqback keeper is the market authority and resolves from recorded Phoenix prices, published on every policy page: verifiable, not trustless. Demand in the yield estimates is assumed.

## 7. "Cover paused" means the system is working

Liqback watches SOL, BTC and ETH. An asset enters **CRISIS** when its volatility passes 2× its usual level, or price moves 1.5% in 5 minutes or 4% in an hour. Then:
1. New cover on that asset pauses (calm assets keep selling).
2. The keeper pulls its liquidity from that asset's open pools within about 30 seconds.
3. **Covers you already bought keep tracking and settle as usual.**
4. It resumes by itself after 20 calm minutes.

A system that never pauses can be drained in a crash. While you wait, check the Solvency ledger, run a Replay, or open a settled pool's proof.

## 8. Judge quick-start: 60 seconds

| Time | Go to | Do | You should see |
|---|---|---|---|
| 0:00 | Home `/` | Look at the devnet proof strip and Wick Tape. | Pools, on-chain settlements and settle lag counted from chain, with create/touch/resolve/claim links for a real pool; real Phoenix liquidations from the last 24h. |
| 0:15 | `/replay` | Tap an example trader. | Real liquidations next to what a cover would have paid. |
| 0:30 | `/safety` | Read the status pill and click a "vault ↗". | "FULLY BACKED" and each pool's vault on Solscan. |
| 0:40 | `/earn` | Move the calculator. | Estimates with max loss beside them; "Token boost: not live". |
| 0:50 | Home | "Try it now — no wallet needed", pick 5m Fast, Activate, then simulate a wick on the demo position. | LIQBACK ARMED → PAYOUT LOCKED (SIMULATED · DEMO). Claim opens when the 5-minute window ends. |
| any | `/stats` | "Check one pool end to end". | Four Solscan links for one pool; honest traction (0 if no outside users). |

If cover is paused, steps 1–4 still work; come back in about 20 minutes for step 5.

## 9. FAQ

**Is this real money?** No. Public Beta · Devnet: free test mUSDC on Solana devnet. Nothing here moves real funds.

**When is mainnet?** Soon, with no date. It waits for an audit and funding, and will start with small caps.

**Why is cover paused?** The market is moving fast and an asset is in CRISIS. See section 7.

**Does Liqback pay if I'm actually liquidated?** It pays when price touches your cover line during the window (parametric). That's usually just before liquidation. A touch with no liquidation still pays; a liquidation without a touch of your line doesn't.

**How long until I get paid?** The payout locks on the touch; you claim when the window ends (5 minutes for 5m Fast). Devnet settlement averages about 25 seconds after expiry (live figure on /stats).

**What's the most I can lose or win as a buyer?** You can lose the premium. The payout is at most your verified margin and $500 per cover in this beta.

**Who decides price touched my line?** The Liqback keeper, from recorded Phoenix mark prices: the mark at or through your line in two samples at least 2 seconds apart (Pyth is off on this beta). It publishes the touch price, time and path on your policy page.

**Is yield guaranteed?** No. Underwriters can lose money when covers pay. Figures are backtest estimates on assumed demand. Boost can lose everything.

**Is there a token?** No. Liqback has no token and no token sale.

**Do you hold my funds or my Phoenix position?** No. Your Phoenix position stays in your Phoenix account; Liqback only reads it.

**What does SIMULATED · DEMO mean?** A sandbox position or a simulated wick on a sandbox pool. Demo pools are excluded from traction stats and can't pay out a live pool.

## 10. Glossary

**Backtest estimate**: simulated result on past prices with assumed demand; not a forecast. · **Boost**: junior first-loss tranche. · **Claim**: redeem winning shares for mUSDC after the window ends. · **CRISIS**: market pause state (new cover stops, liquidity pulled, 20 calm minutes to resume). · **Epoch**: the daily 6 PM CST close. · **Guardian**: opt-in helper that buys small covers within hard caps. · **Halt zone**: the 1% around a trigger where no cover is sold. · **Keeper**: Liqback's server that opens pools, tracks prices and settles. · **Liquidation price**: where Phoenix closes your position. · **mUSDC**: free devnet test USDC. · **Parametric**: pays on a price event, not on a loss in your account. · **pm-AMM**: Predict's prediction-market maker; each cover is a pool. · **Pull on touch**: the keeper withdraws its own liquidity from a pool when price touches. · **Safe**: senior tranche. · **Underwriter / LP**: someone backing cover pools for the premiums. · **Wick**: a sharp, brief price spike. · **Wick Tape**: live list of real Phoenix liquidations. · **Window**: how long a cover lasts.

---
*Liqback for Phoenix · Built on Predict's pm-AMM. Devnet test funds only. Not financial advice.*
