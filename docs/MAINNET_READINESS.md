> Note: the product was renamed from Airbag to Liqback on Dec 7, 2026. This file is kept as it was written, under the old name.

# AIRBAG — Mainnet Readiness (real USDC)

Written Sat Dec 5, 2026, ~11:30 AM CST. Research only: nothing was sent, funded, deployed or signed. Scripts and sim: `/workspace/airbag/mainnet-sim/`.
Legend: ✅ verified by me on-chain or in primary docs today · 🟡 derived from our sim or math · ❓ not verified

## 0. Bottom line

1. **pm-AMM is live on Solana mainnet with real USDC. ✅** Same program ID as devnet, `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`. Collateral is Circle USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`. Anyone can create markets, and there is no whitelist.
2. **It is a trust-based, unaudited proof of concept.** The pm-AMM team says so itself. Any real money we put in sits behind (a) our own keeper key, which is the sole resolver, and (b) the pm-AMM team's single-key upgrade authority.
3. **Pool rent is a bigger cost than liquidity at tiny scale.** Each pool costs about 0.040 SOL (~$2.2 at $55/SOL), and none of it is reclaimable. A $10–25 cover earns about $0.3–0.8 in premium. Per-cover pools only work if they are shared and few.
4. **Minimum credible beta is about $1,000 USDC + ~3 SOL.** $250 is a pipe-cleaner only. A mainnet beta with the devnet caps ($500 payout, $5,000 seed per pool) needs about $20k.
5. **Recommended path:** submit the devnet build as the judged build. After the freeze, run a capped, allowlisted mainnet beta on a separate deployment with a kill switch and a "beta, unaudited" label. Do not put outside LP money in. Wait for a prize or grant before audit-dependent steps.

## 1. Is pm-AMM on mainnet?

Evidence:
- **Program is deployed and executable on mainnet-beta.** ✅ The program's `getAccountInfo` returns `executable: true`, owner `BPFLoaderUpgradeab1e…`, with programdata `4wBVEijk6s6F9NuYmTRxbMWPfAaFXRsNq54haAf88piF`. It was last deployed slot 457158853 (2026-10-15, ~02:45 CDT), and the program received transactions today.
- **The mainnet binary is byte-identical to devnet.** ✅ I hashed the programdata ELF on both clusters: sha256 prefix `dab7aee15bab8578` on both, 1,513,017 bytes after trimming zero padding. Devnet behaviour therefore predicts mainnet behaviour, and `@pm-amm/sdk@0.2.0` already embeds the current protocol DAO fee wallet `4qXyczAr…`.
- **Official docs say "mainnet-beta (LIVE)".** ✅ `llms.txt`, `hackathon.md` ("same program ID also runs on mainnet with real USDC") and `github.com/sparkfun-labs/pm-amm/MAINNET.md` (an upgrade log matching the on-chain deploy slot).
- **There are real mainnet markets.** ✅ `fetchAllMarkets(443)` on mainnet returns 18 markets, all on real USDC, from 7 different creator wallets. This is on-chain proof that anyone can create markets. No admin or config account or instruction exists, and the IDL has no whitelist. Most are tiny: vaults hold $0–$10 and the biggest is about $10 USDC. Mainnet has essentially no existing liquidity to lean on.
- **Other builders are already running price-barrier markets on mainnet.** ✅ One creator has "SOL +5% / −5% by Dec 4 / Dec 11" markets. This is FYI only: it proves nothing about their product and I did not investigate it.

| Question | Answer |
|---|---|
| Collateral | Real USDC (6 decimals). `createMarket` takes any SPL collateral. Pass the mainnet mint to `PmAmmClient.fromProvider(...)`. Nothing else changes in the SDK ✅ |
| Create markets | Permissionless ✅. Durations are 5 min to 30 days (IDL error 6035) ✅ |
| Fees | 2% on the USDC leg of each swap, split 50% protocol DAO and 50% market creator (us, 1%) ✅. No LP fee. LPs earn the curve spread and time-decay releases |
| Whitelists | None found ✅. The faucet is disabled on mainnet and returns 503 |
| Audit | **None.** `MAINNET.md` lists as knowingly accepted risks: centralized resolution (the resolver can drain via `claim_winnings`), single-key upgrade authority (can swap the program and drain every vault), and no third-party audit ✅ |
| Upgrade authority | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7`, an ordinary wallet and not a multisig ✅. The program was upgraded on Sep 23 and Oct 15, so more upgrades are plausible |
| License | MIT, so we may self-deploy ✅. We do not need to: the existing deployment is usable |
| Self-deploy cost if we had to | About 9.75 SOL of recoverable rent plus ~0.02 SOL of fees, per `MAINNET.md`. Not recommended: it would be our own unaudited fork |
| Solvency invariant | Every swap is checked on-chain: the vault must cover every outstanding winning token ✅ (their site and `MAINNET.md`). Loss per pool is bounded by the collateral in that pool ✅ |

## 2. Minimum viable real-USDC liquidity

### Assumptions
- 5-minute covers, one pool each. Seed price at the 3% floor, as the devnet keeper does today. 2% swap fee included. Premiums come from `solvency-sim/sim.cjs` and `mainnet-sim/tiers.cjs`.
- **Probe V6 is now partly resolved. ✅** I compared our sim's seed-to-liquidity mapping against real devnet `ABG:` markets. For a 5,000 mUSDC seed at p0 = 3%, T = 325 s, the sim gives L0 = 146.5591 and the chain shows 146.5591 (identical across several pools). So the **seed→L0 mapping and the vault-backing assumption are right at creation.** ❓ Not yet verified on-chain: trade-by-trade price impact after swaps, and the keeper's pull-liquidity behaviour (V5).
- **The hard on-chain bound on loss is the pool's seed.** Pools are permissionless, so a per-pool "aggregate payout cap" in our UI is **UX only**. Anyone calling pm-AMM directly can buy up to the pool's depth. Treat `N open pools × seed` as the real worst-case loss, and size seeds accordingly. Premiums received offset the loss a little.
- Premium depends only on (cover ÷ seed), so it scales:

| cover ÷ seed | premium (% of payout, incl. 2% fee) |
|---|---|
| ≤ 0.04 | ~3.1% |
| 0.10 | ~3.8% |
| 0.25 | ~5.3% |
| 0.50 | ~8.9% |
| 1.00 | ~21% |

  Example from the sim: $100 cover costs $21 on a $100 seed, $7.3 on $250, $3.8 on $1,000 and $3.2 on $5,000. A $500 cover costs 3.8% only on a $5,000 seed, 8.9% on $1,000, and 51% on $250.
- I applied a rule of thumb: **cap each cover at ~10% of seed, and risk at most ~50% of capital at once**. The other half is a reserve for reseeding after a loss and is never at risk.

### Budget tiers

| | **Tier A: $250** (pipe-cleaner) | **Tier B: $1,000** (credible tiny beta) | **Tier C: $5,000** (real beta) |
|---|---|---|---|
| USDC float | $250 | $1,000 | $5,000 |
| SOL float (non-reclaimable) | 1 SOL (~$55, ~25 pools) | 2–3 SOL (~$110–165) | 4–6 SOL (~$220–330) |
| Open pools at once | 1 | 2 | 2 |
| Seed per pool | $125 | $250 | $1,250 |
| Max payout per cover (~10% of seed) | $10 | $25 | $125 |
| Premium for a max cover | ~3.8% ($0.40) | ~3.8% ($0.95) | ~3.8% ($4.75) |
| Soft aggregate sold per pool | ≤ $30 | ≤ $60 | ≤ $300 |
| **Worst-case loss** (every open pool is taken to full depth) | **$125 (50%)** | **$500 (50%)** | **$2,500 (50%)** |
| Realistic worst case with our caps and halts working | ~$30 | ~$60–120 | ~$300–600 |
| Fits | 5–10 invited testers and a video of a real payout | A small public beta on SOL long and short | Many users, BTC/ETH, a visible "real money" story |

Notes on the table:
- **Devnet parity** (a $500 cover cap on $5,000 seeds, several pools) needs roughly **$20,000+**. I would not do it before an audit.
- A stress Monte Carlo (5-min pool, −1% strike, annualized vol 300%) is **illustrative, not calibrated.** It shows about 25% of pools touched, an average pool loss of ~8% of seed and a worst case of ~46% of seed (with only 50% of seed sold). Calm conditions: the pool keeps its premium and loses nothing, but premiums are tiny.
- **The seeder profits in calm markets and loses in crashes.** A 5-min cover on a −1% strike has a real touch probability near 0 at normal vol, yet the floor price is ≥3%. Buyers are overpaying for far strikes, which is a product-credibility issue worth fixing. Pricing should come from the model price, not from the floor.
- **Not profitable at this size:** premiums on a $10–25 cover ($0.3–0.8) are below the ~$2.2 rent for the pool. Break-even needs ≥ ~$70 of payout sold per pool at ~3.2%. See §3.
- **Outside LPs (Underwrite) should stay off on mainnet** in the beta: it means holding strangers' real money under a resolver key and an unaudited program.
- **Capital recycles.** After resolution the keeper reclaims seed with `claimLpResiduals` / `claimWinnings`. ❓ Verify the exact reclaim path in a $20 dry run.

## 3. Keeper costs on mainnet

Measured from a real mainnet market-creation transaction (`4LGPweMR…`, authority `4uS5oM…`): about **0.0399 SOL per pool**. 🟡 It includes some extra accounts, so treat it as an upper bound of ~0.04 SOL. At $54.93/SOL (CoinGecko today) that is **~$2.2 per pool**.

| Item per pool | Lamports | SOL |
|---|---|---|
| 2 Metaplex metadata accounts (YES/NO) | 13,733,800 each | 0.0275 (~70% of cost) |
| Market account (443 B) | 2,900,680 | 0.0029 |
| YES + NO mints | 1,066,800 each | 0.0021 |
| Vault token account | 1,488,440 | 0.0015 |
| LP position + keeper YES/NO ATAs | ~1.46M + 2×1.49M | ~0.0044 |
| Tx fees (create 802k CU, resolve, claims) | 5k/sig + priority | ≤ 0.001 |

- **Rent is NOT reclaimable.** ✅ The program's 34-instruction IDL has no close-market or close-account instruction. The Metaplex fee is non-refundable anyway. At most ~0.003 SOL of the keeper's own YES/NO ATAs can be closed with the SPL token program.
- **Pool count drives the cost.** 288 five-minute pools a day would cost ~11.5 SOL/day. Tier A allows ~25 pools per SOL. Plan pools as **on-demand and shared**: one pool per (asset, direction, strike bucket, expiry), created when the first paying buyer arrives. Add a minimum cover size, or pass the ~$2.2 creation cost into the premium. Judge-style pre-seeded standing pools should stay on devnet.
- **Users need their own SOL** for fees and ATAs (~0.003 SOL for YES/NO accounts). Do not sponsor gas on mainnet; `/api/cover/gas` stays devnet-only.
- **RPC (Helius).** ✅ Free plan: 1M credits a month, 10 req/s, 1 `sendTransaction`/s. Developer is $49/mo (10M credits, 5 sends/s). The free plan likely covers Tiers A–B if the keeper polls sensibly. Move to Developer for Tier C or a public launch. `getProgramAccounts` costs 10 credits, so avoid listing all markets. The browser RPC key is public: use a separate, rate-limited front-end key.
- **Keeper working float:** 0.5 SOL on top of the pool rent for fees and priority fees.

## 4. Risks (ranked)

1. **Unaudited pm-AMM + a single-key upgrade authority.** ✅ The pm-AMM team's wallet can upgrade the program and drain every vault, ours included. We cannot mitigate this beyond small caps. Monitor the programdata slot (`getAccountInfo` on `4wBVEijk…`) and halt sales automatically if it changes.
2. **Unaudited Airbag keeper and API with real funds.** The mock judging review already found open endpoints that create pools and sponsor gas without limits. On mainnet those become real-SOL and real-USDC drains. All R-API, R-KEEP and R-SOLV rules in `SOLVENCY_ANTIGAMING_SPEC.md` are **mandatory**, not nice-to-have.
3. **Resolver trust and key custody.** ✅ The resolver is the only party that can resolve a market. There is **no transfer-authority or void instruction for plain markets**, so a lost key means funds locked forever and a stolen key means every open pool is taken. Use a **dedicated mainnet keeper key** holding only the float. Keep treasury funds in a separate wallet, sweep profits daily, back up the key offline, and never put it in the repo. Avoid keeping it in a Vercel env var for the beta if you can run the keeper elsewhere. Publish the resolution rule and a verifier script.
4. **Parametric payouts can feel like a scam.** Pays on a price touch, not on your liquidation. This must be stated plainly in the UI and terms ("beta, unaudited, parametric, you can lose the premium").
5. **Phoenix ToS and data.** ✅ Phoenix's Terms (updated Nov 23, 2026) list **US, Canada and UK** as Restricted Persons, plus sanctioned jurisdictions, for interactive use. Read-only public data is allowed, and the API terms are mostly about not harming the service. ❓ I found no clause on commercial reuse of public data, and public rate limits are unspecified. Poll gently, cache, and consider an authenticated key.
6. **Legal.** ❓ I am not a lawyer and this is not legal advice. What I found:
   - A parametric payout with no proof of loss, sold by an unlicensed party, is **not safe-harbored as insurance** in the US. A secondary source says it risks being treated as a swap or event contract (CFTC). Nexus Mutual avoids "insurance" by offering discretionary cover where members decide on claims, which is not our design.
   - **Geo-block the US, Canada, UK and sanctioned countries on the mainnet deployment.** Phoenix traders are by definition outside those places anyway. A Vercel middleware on `x-vercel-ip-country` is enough for a beta, plus a ToS checkbox. Neither is a legal shield.
   - **Nathan's own location matters more than the host.** His timezone and phone number are US, and I do not know where he is resident. "Hosting offshore" does not change an operator's exposure if the operator is a US person, and anonymity does not either. A real-money derivative-like product run by a US-based individual without advice is the single biggest non-technical risk.
   - Funding the keeper from a KYC'd exchange leaves a name trail, so "anonymous" is weaker than it sounds.
7. **Pricing / informed-flow risk** (T2 in the solvency spec). A stale pool price near the strike is where direct on-chain buyers can take value. The halt zone and price guardian must be in the mainnet build. ❓ Whether the keeper can pull liquidity on halt (V5) is still unproven.
8. **USDC and RPC factors.** USDC can be frozen by Circle, and RPC downtime delays resolution. Both are low probability.
9. **Reputation.** A real-money failure in public during judging could hurt the devnet submission. Keep the mainnet beta on a separate domain, with a separate keeper key, and do not link it from the judged build until it has run clean.

## 5. Recommended path

**Do not go to mainnet before the Dec 8 deadline.** The hackathon asks for a deployed devnet URL, the code freeze is Mon 6 PM, and any mainnet change now risks the judged build. The pm-AMM bounty wants real on-chain usage, and judging runs through **Tue Dec 15**, so a short mainnet beta inside that window is worth trying only if the dry run goes clean.

**Timeline (CST):**
- **Sat–Mon 6 PM:** Devnet only. Finish the P0 fixes. The dev may prepare the mainnet config in a branch behind an env flag, but must not merge it into the judged deployment.
- **Tue Dec 8:** Submit the devnet build. Make the repo public after the 10 AM freeze. Nathan creates and funds a **fresh mainnet keeper wallet** (details below).
- **Wed Dec 9 (about 4–6 hours of dev):** The dev runs a **$20 mainnet dry run** with a separate keeper key: create a market, seed it, swap, resolve, claim, reclaim seed. Record the real SOL and USDC deltas, then close open questions V1, V3, V4 and V5.
- **Thu Dec 10:** Deploy a **separate mainnet site** (its own Vercel project, domain and env), with caps, kill switch, geo-block, ToS and the "beta, unaudited" label. Start at **Tier A with 5–10 invited testers**.
- **Fri Dec 11–Mon Dec 14:** Move to **Tier B** only if A runs clean for ~48 hours (every pool resolved and reclaimed, no cap breaches, all kill-switch drills passed).
- **After Dec 15:** If a prize or grant lands, spend it on (1) an audit, (2) a multisig keeper authority, and (3) outside LPs. Until then, **no outside LP money and no Tier C**.

**Dev changes required for mainnet** (all behind `AIRBAG_NETWORK=mainnet-beta`, with the devnet build untouched):
1. **Network config.** Add a mainnet profile with the Helius mainnet RPC (server) and a restricted front-end key, USDC mint `EPjF…`, the same program ID. Relax the `config.ts` cluster guard only for the mainnet build, and keep a check that the mint matches the cluster. Display the real cluster, so drop the "Cover: devnet mUSDC" label.
2. **Wallets.** Wallet adapter only (Phantom/Solflare). **Disable the burner wallet, the faucet and the gas sponsor on mainnet.** Burner keys in `localStorage` must never hold real funds. Keep demo mode and the "Simulate wick" button on devnet and simulator only.
3. **Caps in code and config.** Per-cover max, per-pool seed, max open pools, max total seeded capital, a minimum cover size, and a per-wallet daily limit. Server-enforced, and echoed in the UI as "beta limits". Remember the on-chain bound is the seed.
4. **Pool economics.** Shared pools only, created on demand, with the creation cost covered by a minimum cover or built into the premium. No pre-seeded standing pools on mainnet. Price from the model, not the 3% floor.
5. **Kill switch.** A server flag in KV (`SALES_ENABLED`, plus a `HALT_ALL` flag) that is checked by `/api/cover/quote` and `/api/cover/market`. It must stop sales but never stop resolution or claims. Add a one-command runbook (stop sales, pull keeper liquidity, resolve, sweep funds). Drill it before Tier A.
6. **Keeper hardening.** The spec's R-KEEP, R-API and R-SOLV rules. A separate keeper and treasury wallet. Halt sales on low SOL, a stale oracle, pm-AMM program upgrade (slot change), Phoenix errors, or touch/halt-zone conditions. An alerting hook (Telegram or email) on any halt.
7. **Geo-block and legal text.** Middleware blocking US, CA, UK and sanctioned countries, a ToS and risk checkbox, and "beta, unaudited, parametric" copy next to every buy button.
8. **Transparency.** A public proof page (pools, seeds, resolutions, the verifier script) and a plain "not insurance, a parametric price-touch payout" statement.
9. **Tests.** Mainnet-profile unit tests (caps, kill switch, geo-block, config guard), the 13 attack tests from the solvency spec against the mainnet config, and the dry-run script committed to the repo.

**What Nathan needs to do himself** (nothing was done for him):
- Create a fresh mainnet keeper wallet and a separate treasury wallet, and back up the keeper key offline. Do not share it in chat.
- Fund the keeper with Tier A's float: $250 USDC and 1 SOL, plus the $20 dry-run funds. This is real money and his decision.
- Decide on jurisdiction and legal exposure (see risk 6) before opening the site to anyone outside the invited testers.
- Keep Underwrite devnet-only until there is an audit.

## 6. Unverified, or limits of this research

- ❓ I did not execute any mainnet transaction (no funded wallet), so mainnet create/swap/resolve/claim/reclaim behaviour is inferred from the identical binary, the docs and existing mainnet markets.
- ❓ Trade-by-trade price impact after swaps (only the creation-time seed→L0 mapping is verified), plus V1 (complete-set backing), V3/V4 (once-only resolve and claim) and V5 (pulling keeper liquidity on halt).
- 🟡 Per-pool rent is from one bundled mainnet transaction (~0.0399 SOL). Treat it as ~0.04 SOL upper bound; exact figures need the dry run.
- 🟡 Premium table and Monte Carlo come from our own sim on a 5-minute, 3%-floor, σ = 0.85 model. The stress vol (300%) is arbitrary.
- ❓ Legal analysis is a secondary source plus common sense. It is not a legal opinion. Nathan's residency is unknown to me.
- ❓ Phoenix's rate limits for public endpoints are "not specified"; I found no clause on commercial reuse of public data.
- ❓ I did not investigate the competing price-barrier markets on mainnet. The "209 submissions" overlap check is handled separately.
- SOL price $54.93 (CoinGecko, Dec 5 ~11 AM CST). Tier SOL budgets move with it.

## Sources
- On-chain: mainnet and devnet `getAccountInfo` for the program and programdata, `fetchAllMarkets(443)`, a market-creation tx (`4LGPweMR…`), and devnet `ABG:` market accounts (calibration).
- https://github.com/sparkfun-labs/pm-amm: `MAINNET.md`, `README.md` (Known Limitations), `SECURITY.md` (no bug bounty), `LICENSE` (MIT).
- https://predict-pm-amm.dev (§3 What's deployed), `llms.txt`, `hackathon.md`, MetaDAO page for PREDICT.
- https://www.phoenix.trade/terms-of-service (§2.2, §2.8, §6), https://www.helius.dev/pricing.
- https://nexusmutual.io/defi-insurance and the Yirifi parametric-insurance regulation summary.
