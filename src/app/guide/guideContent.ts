/**
 * The words of /guide (GUIDE_AND_TOUR_SPEC §2, §5), kept as data so the page, the tour and the tests share one source.
 * Figures that live elsewhere are not repeated here: the page reads them from the same config the pages use.
 */

/** SESSION M, M1: the one quiet roadmap line, exactly as Nathan decided it on Dec 6. Plain text, nothing else. */
export const ROADMAP_LINE = "Multi-venue next: Drift, Jupiter Perps, Hyperliquid.";

export const GUIDE_TITLE = "How Airbag works";

export const JUDGES_TITLE = "Judging Airbag? Sixty seconds, in this order.";

/** What every stop but the cover purchase needs: nothing. Said once, above the list. */
export const JUDGES_NO_PURCHASE =
  "Stops 1 to 4 and the last one need no wallet, no test funds and no purchase, so they work while cover is paused or the faucet is busy.";

export interface JudgeStop {
  /** Stable id: the anchor (`#judge-<id>`) and the test hook. */
  id: string;
  at: string;
  page: string;
  href: string;
  /** What to do. The cover stop swaps this for the pause note while the keeper reports a pause. */
  todo: string;
  see: string;
  /** True only for the one stop that buys (sandbox) cover. */
  buys: boolean;
}

/** §5: the 60-second path. The first four stops buy nothing. */
export const JUDGE_STOPS: JudgeStop[] = [
  {
    id: "home",
    at: "0:00",
    page: "Home",
    href: "/",
    todo: "Look at the devnet proof strip and the Wick Tape line under the headline.",
    see: "Pools created, settled on-chain and the settle lag, counted from chain, with the create, touch, resolve and claim transactions of one real pool. Real Phoenix liquidations from the last 24 hours, read from mainnet.",
    buys: false,
  },
  {
    id: "replay",
    at: "0:15",
    page: "Replay",
    href: "/replay",
    todo: "Tap one of the “Try a liquidated trader” chips.",
    see: "A real wallet's liquidations next to what a cover would have paid, marked “Modelled, not a quote.”",
    buys: false,
  },
  {
    id: "safety",
    at: "0:30",
    page: "Safety",
    href: "/safety",
    todo: "Read the status pill, then open any “vault ↗” link.",
    see: "Each open pool's vault on Solscan next to what it owes. “LP liquidity pulled” means the keeper pulled its liquidity on a touch or a pause: the safety system doing its job.",
    buys: false,
  },
  {
    id: "earn",
    at: "0:40",
    page: "Earn Yield",
    href: "/earn",
    todo: "Move the calculator: Safe or Boost, Typical or Stress.",
    see: "Backtest estimates with the max loss beside them. “Token boost: not live.”",
    buys: false,
  },
  {
    id: "cover",
    at: "0:50",
    page: "Get Covered",
    href: "/",
    todo: "Tap “Try it now — no wallet needed”, pick 5m Fast, tap Activate Airbag, then simulate a wick on the demo position.",
    see: "AIRBAG ARMED, then PAYOUT LOCKED, labelled SIMULATED · DEMO. The claim opens when the 5-minute window ends.",
    buys: true,
  },
  {
    id: "stats",
    at: "any",
    page: "Stats",
    href: "/stats",
    todo: "Find “Check one pool end to end”.",
    see: "The four Solscan links for one pool, and honest traction numbers: zero if nobody outside the team has used it yet.",
    buys: false,
  },
];

/** The cover stop while new SOL cover is paused (the demo position is SOL): what to do instead, honestly. */
export const JUDGE_COVER_PAUSED =
  "New SOL cover is paused right now by the safety system. If Get Covered offers the sandbox, it still runs on test funds; otherwise come back in about 20 minutes, or open a settled pool's proof from Stats.";

/** Under the list: the pause, read as the system working (FINAL_SWEEP §3 J6). */
export const JUDGES_PAUSE_NOTE =
  "If you see “Cover paused” or “Circuit breaker on”, the market is moving fast and Airbag has paused new cover on purpose. That is the safety system working: covers already bought keep tracking and settle as usual.";

/** §2.2, What Airbag is. */
export const WHAT_PARAGRAPHS: { lead: string; body: string }[] = [
  {
    lead: "Airbag is liquidation cover for Phoenix perp traders.",
    body: "You pay a small premium. If the price touches a line you chose, usually just above your liquidation price for a long (just below it for a short), your payout locks in. When the cover window ends you claim it.",
  },
  {
    lead: "Why it exists.",
    body: "A stop-loss sells your position at the bottom. Airbag leaves your position alone and pays you instead.",
  },
  {
    lead: "How it's priced.",
    body: "Each cover is a real pool on Predict's pm-AMM, a market that asks “will SOL touch $X before time T?”. The premium is the live price of that bet, not a black-box spread. People who back the pool (underwriters) earn the premiums.",
  },
  {
    lead: "What it is not.",
    body: "It pays when price touches your line, not when your account is liquidated: this is called parametric cover. It does not promise you will not be liquidated. It is not an exchange order and it never holds your Phoenix position.",
  },
  {
    lead: "Where this is today.",
    body: "Public Beta · Devnet. Positions and prices are read live from Phoenix mainnet. Cover is bought, settled and claimed on Solana devnet with free test mUSDC: test money only, no real money. Mainnet is coming soon, after an audit and with small caps.",
  },
];

/** The home page's three beats, in other words: each differentiator line is said once in the product (brand.test.ts). */
export const WHAT_BEATS: { n: string; word: string; line: string }[] = [
  { n: "01", word: "Arm", line: "Pick a line at or near your liquidation price." },
  { n: "02", word: "Wick", line: "Price touches your line: payout locks." },
  { n: "03", word: "Paid", line: "Claimable at expiry, from 5 minutes." },
];

/**
 * §4: words the tour and the guide never use (the tests grep the page for them). "APY" is left to the yield page's
 * backtest context; the guide says "%/yr".
 */
export const BANNED_COPY = /guaranteed|risk-free|can.t lose|instant(ly)? paid|instant payout|trustless|\$AIRBAG|\bAPY\b/i;
