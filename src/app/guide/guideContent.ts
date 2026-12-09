/**
 * The words of /guide (GUIDE_AND_TOUR_SPEC §2, §5), kept as data so the page, the tour and the tests share one source.
 * Figures that live elsewhere are not repeated here: the sections that state one take them from guideNumbers.ts.
 */
import { RULES_SECTION_NAME } from "@/lib/folds";
import { SURGE_CARD_COPY } from "@/lib/risk/modes";
import type { GuideNumbers } from "./guideNumbers";

/** SESSION M, M1: the one quiet roadmap line, exactly as the owner decided it on Dec 6. Plain text, nothing else. */
export const ROADMAP_LINE = "Multi-venue next: Drift, Jupiter Perps, Hyperliquid.";

export const GUIDE_TITLE = "How Liqback works";

export const JUDGES_TITLE = "Judging Liqback? Sixty seconds, in this order.";

/** The one line at the top of /guide that takes a judge to the checklist; a trader reads on to getting covered. */
export const JUDGES_LINK = "Judging? Your 60-second path →";

/** What every stop but the cover purchase needs: nothing. Said once, above the list. */
export const JUDGES_NO_PURCHASE =
  "Stops 1 to 4 and the last one need no wallet, no test funds and no purchase, so they work while cover is paused or the faucet is busy.";

/**
 * The written argument (docs/WHY_LIQBACK_WORKS.md), linked once under the judge list. The site serves it as plain
 * text from src/app/why-liqback-works.md/route.ts (and still at /why-airbag-works.md, its address before the
 * rename); the label is the README's.
 */
export const WHY_DOC = { href: "/why-liqback-works.md", label: "Why Liqback works (math + proof)", note: "Opens as a text file." };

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
    todo: "Tap “Try it now — no wallet needed”, then “Activate Liqback”, then simulate a wick on the demo position.",
    see: "LIQBACK ARMED, then PAYOUT LOCKED, labelled SIMULATED WICK. The claim opens when the 5-minute window ends.",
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
  "If you see “Cover paused” or “Circuit breaker on”, the market is moving fast and Liqback has paused new cover on purpose. That is the safety system working: covers already bought keep tracking and settle as usual.";

/** §2.2, What Liqback is. */
export const WHAT_PARAGRAPHS: { lead: string; body: string }[] = [
  {
    lead: "Liqback is liquidation cover for Phoenix perp traders.",
    body: "You pay a small premium. If the price touches a line you chose, usually just above your liquidation price for a long (just below it for a short), your payout locks in. When the cover window ends you claim it.",
  },
  {
    lead: "Why it exists.",
    body: "A stop-loss sells your position at the bottom. Liqback leaves your position alone and pays you instead.",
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
 * §2.0: the table of contents, in reading order. What Liqback is and how to get covered come first, for the trader;
 * the judge path follows them, and the line at the top of the page (JUDGES_LINK) takes a judge straight there.
 */
export const TOC: { id: string; label: string }[] = [
  { id: "what", label: "What Liqback is" },
  { id: "get-covered", label: "Getting covered" },
  { id: "judges", label: "Judge quick-start" },
  { id: "earn", label: "Earning yield" },
  { id: "safety", label: "Safety and solvency" },
  { id: "why-paused", label: "Why is cover paused?" },
  { id: "faq", label: "FAQ" },
  { id: "glossary", label: "Glossary" },
];

export interface GuideStep {
  title: string;
  body: string;
  /** "What you'll see". */
  see?: string;
  /** Sub-points (the three position sources). */
  points?: string[];
}

const pctList = (xs: number[], sign: string) => xs.map((x) => `${sign}${x}%`).join(", ");

/** §2.3: getting covered, step by step. Labels checked against the running app's components. */
export function getCoveredSteps(n: GuideNumbers): GuideStep[] {
  return [
    {
      title: "Open Liqback.",
      body: "Look for the PUBLIC BETA · DEVNET badge at the top. It means test money only.",
    },
    {
      title: "Your devnet wallet.",
      body: "Liqback makes a throwaway wallet in your browser and funds it with test mUSDC from Predict's devnet faucet, plus a little devnet SOL for fees. Prefer your own? Connect wallet lists the Solana wallets in your browser (Phantom, Solflare, Backpack and others); switch yours to Devnet to see the balances there. The throwaway wallet lives in this browser only: clearing site data deletes it, which is fine because it is test money.",
      see: "a pill like 39VZ…sJFr 1,000.00 mUSDC in the top right.",
    },
    {
      title: "Test funds.",
      body: `If the balance is still 0 after your first tap, Predict's test-money faucet is busy: it has a daily cap shared by everyone, so asking it again does not help. Tap Get test funds from Liqback on the cover card or in the wallet pill's menu: Liqback sends ${n.testFundsUsdc} test mUSDC and ${n.testFundsSol} SOL for fees, one claim per wallet per 24 hours.`,
    },
    {
      title: "Pick a position.",
      body: "On Get Covered, choose one:",
      points: [
        "Demo position: a simulated 25x Long or 25x Short SOL, labelled Simulated.",
        "Try a real trader: loads a real Phoenix trader's open position.",
        "Paste Phoenix wallet: any Phoenix wallet's open SOL, BTC or ETH positions. Read-only: it never asks for a signature or keys.",
      ],
      see: "entry, mark, LIQ PRICE and how far away it is, and the LIQBACK PAYOUT ZONE under your liquidation price on the chart.",
    },
    {
      title: "Choose your window.",
      body: `${n.windows.join(", ")}. Longer costs more. First time? Pick ${n.windows[0]} or 1h: the premium is lower and you can claim sooner.`,
    },
    {
      title: "Choose where it pays.",
      body: `Liquidation (at your liquidation price) or ${pctList(n.movesPct, "−")} (a line that much above it, for a long). Closer to the current price pays out more often and costs more. Some choices grey out when they are too close to the price or past your liquidation line.`,
    },
    {
      title: "Choose how much to cover.",
      body: `A share of your margin. A cover pays at most your verified Phoenix margin and $${n.maxPayoutUsd} per cover in this beta (the simulated demo position skips the margin check).`,
    },
    {
      title: "Optional: stay covered.",
      body: "Auto-renew (Off, 3 windows or 10 windows) buys the next window for you, with a premium ceiling so renewals can't snowball.",
    },
    {
      title: "Read the quote, then pay.",
      body: "The card shows the premium and the payout. Tap Activate Liqback: your wallet signs a normal devnet swap for YES shares of that cover pool.",
      see: "LIQBACK ARMED and a transaction link.",
    },
    {
      title: "What triggers the payout.",
      body: "If the Phoenix mark price (the price Phoenix liquidates on) touches your line during the window, in two samples at least 2 seconds apart, the payout locks in at once. One stray print doesn't count. Your policy page (/cover/<pool>) shows the proof: pool opened, line touched, resolved on-chain.",
      see: "LIQBACK TRIGGERED — PAYOUT LOCKED.",
    },
    {
      title: "Claim.",
      body: "Cash is claimable when the cover window ends. Tap Claim on your policy or on the cover card: each winning share pays 1 mUSDC. If price never touches your line, the cover expires worth nothing; the premium was the cost of cover. Claim promptly: nothing sweeps the payout to you automatically yet.",
    },
    {
      title: "The wick simulator.",
      body: "On the demo position, and only on sandbox pools, a DEMO TOOL button simulates a wick so you can watch a payout in seconds. The payout it locks is labelled SIMULATED WICK, and it cannot make a real pool pay.",
    },
  ];
}

/** §2.4: earning yield. Figures from the Earn Yield backtest file, each next to its max loss. */
export function earnParagraphs(n: GuideNumbers): { lead: string; body: string }[] {
  const y = n.yield;
  return [
    {
      lead: "The other side of the cover.",
      body: "Underwriters put mUSDC behind the cover pools and earn the premiums traders pay. When a cover pays out, the underwriters' money pays it.",
    },
    {
      lead: "Safe (senior).",
      body: `Paid first, loses last. It gets ${n.safeFirstPct}% of its share of the income before anyone else, and only loses money if Boost is wiped out.`,
    },
    {
      lead: "Boost (junior, first loss).",
      body: "Earns the rest of the income and pays every claim first. It can lose everything.",
    },
    {
      lead: "Estimates, not promises.",
      body: y
        ? `The numbers on Earn Yield are backtest estimates on real SOL prices with assumed trader demand: ${y.safeTypical} for Safe and ${y.boostTypical} for Boost in the typical case. The honest range is wider: Safe ${y.safeRange}, Boost ${y.boostRange}. The backtest used an older crisis rule than the live keeper's. They are not a forecast.`
        : "The numbers on Earn Yield are backtest estimates on real SOL prices with assumed trader demand. They are not a forecast.",
    },
    {
      lead: "Max loss, plainly.",
      body: y
        ? `Safe can lose money only after Boost is at zero. Boost can lose its whole deposit: it returned ${y.boostWorst} in its worst test window (${y.boostWorstWindow}). You can lose your deposit.`
        : "Safe can lose money only after Boost is at zero. Boost can lose its whole deposit. You can lose your deposit.",
    },
    {
      lead: "Withdrawals",
      body: "are paid at the next daily close (6 PM CST) after the pools you are backing expire, usually within 1–2 days. You can't step out of pools that are already open, so nobody can pull out right before a crash.",
    },
    {
      lead: "In this beta.",
      body: `Tranche deposits are switched off. Earn Yield shows a read-only live house book (the keeper's own test capital, split about ${n.safeSharePct}% Safe and ${n.boostSharePct}% Boost, with the waterfall run on real settlements). You can also back one pool directly under "Advanced". The calculator shows what a year in the backtest would have done for an amount you choose, with the max loss next to it.`,
    },
    { lead: "No token.", body: "Liqback has no token. Earn Yield's yield figures are USDC only." },
  ];
}

/** §2.5: safety and solvency. */
export function safetyParagraphs(n: GuideNumbers): { lead: string; body: string }[] {
  return [
    {
      lead: "Every cover is its own funded pool.",
      body: "The mUSDC in a pool's vault covers every winning share, whichever way it settles. The Solvency ledger (/safety) shows each open pool's vault, what it owes if it's touched, and its status. Every number links to Solscan.",
    },
    {
      lead: "Pull on touch.",
      body: "The moment price touches a line, the keeper withdraws the underwriters' liquidity from that pool, so nobody can buy cheap cover after the wick. The ledger then reads “LP liquidity pulled”: the system doing its job.",
    },
    {
      lead: "Halt zone.",
      body: `No cover is sold within ${n.haltPct}% of a pool's trigger, in the last ${n.lastSaleSecs} seconds before it ends, or once it has touched. A live ${n.windows[0]} trigger sits at least ${n.live5mStrikePct}% from the price.`,
    },
    {
      lead: "Fresh prices only.",
      body: `No sale on a price older than ${n.staleSalesSecs} seconds. At ${n.staleCrisisSecs} seconds old the asset's circuit breaker turns on until the price is fresh again.`,
    },
    {
      lead: "Caps.",
      body: `A cover pays at most your verified Phoenix margin and $${n.maxPayoutUsd}. Each pool's seed is capped (the live caps are in ${RULES_SECTION_NAME} on Get Covered), and open 24-hour pools hold at most ${n.day24SharePct}% of the keeper's capital.`,
    },
    {
      lead: "Priced above fair.",
      body: `Live pools are priced at ${n.priceMult}× the model's touch odds, more on the side buyers crowd into.`,
    },
    {
      lead: "How it was tested.",
      body: "A backtest over 9 market regimes on real 1-minute Binance candles (including the FTX crash and the Aug 2024 flash crash), and attack tests on devnet. Every vault on every resolved pool held enough to pay its winners. The risks that remain are listed on Earn Yield and in the trust note: pm-AMM is unaudited and upgradeable, the keeper resolves on devnet, and demand is assumed.",
    },
    {
      lead: "Who resolves it.",
      body: "On devnet the Liqback keeper is the market authority. pm-AMM has no on-chain oracle, so the keeper records the Phoenix price path, stamps a proof on-chain at the first touch, and resolves at expiry. You are trusting its recorded path, which is published on every policy page.",
    },
  ];
}

/**
 * §2.6, with PAUSE_REDUCTION_SPEC §4.5 and FINAL_SWEEP §3 J2's words: the circuit breaker is the safety system
 * working, never a fault.
 */
export const CIRCUIT_BREAKER_TITLE = "Circuit breaker on — Liqback's safety system is working";

export function whyPaused(n: GuideNumbers): { intro: string; steps: string[]; banner: string; example: string } {
  return {
    intro: `When a market moves too fast, prices are least reliable and cover is easiest to game. Liqback watches SOL, BTC and ETH separately. An asset's circuit breaker turns on when its volatility passes ${n.crisisX}× its usual level, or its price moves ${n.move5Pct}% in 5 minutes or ${n.move60Pct}% in an hour. Then:`,
    steps: [
      "New cover on that asset pauses. Other assets keep selling if they are calm.",
      "The keeper pulls its liquidity from that asset's open pools within seconds.",
      "Covers you already bought keep tracking and settle as usual. A pause never cancels your cover.",
      `New cover resumes by itself after ${n.calmMin} calm minutes.`,
    ],
    banner: `On the site this reads as an amber “${CIRCUIT_BREAKER_TITLE}” banner (older screens say “Cover paused”), with each asset's state. It is never red: red is kept for real faults.`,
    example:
      "That is what happened on Dec 6 around 6:30 AM CST: a sharp move turned on the circuit breaker for SOL, BTC and ETH, liquidity was pulled from the open pools, and every pool stayed backed. A system that never pauses is a system that can be drained in a crash.",
  };
}

/**
 * PAUSE_REDUCTION_SPEC §4.5 item 2: shown only while the keeper publishes risk modes (RISK_MODES_V2 on).
 * It quotes the cover card's own sentence (src/lib/risk/modes.ts), so the two cannot drift apart.
 */
export const SURGE_TERMS = `Between calm and a full pause there is a middle step, surge terms: “${SURGE_CARD_COPY}”`;

export interface Faq {
  id: string;
  q: string;
  a: string;
}

/** §2.7: twelve questions. Each has its own anchor (`#faq-<id>`). */
export function faqs(n: GuideNumbers): Faq[] {
  return [
    {
      id: "what",
      q: "What is Liqback, in one sentence?",
      a: "Cover that pays you if price touches a line you choose near your Phoenix liquidation price, priced by a live pm-AMM market.",
    },
    {
      id: "real-money",
      q: "Is this real money?",
      a: "No. This is Public Beta · Devnet. Cover is bought with free test mUSDC on Solana devnet. Positions and prices are read from Phoenix mainnet, read-only. Nothing you do here moves real funds.",
    },
    {
      id: "mainnet",
      q: "When is mainnet?",
      a: "Coming soon, with no date. Mainnet waits for an audit and funding, and will start with small caps. Today's site is devnet only: don't send real money anywhere because of it.",
    },
    {
      id: "paused",
      q: "Why is cover paused?",
      a: `Because the market is moving too fast. SOL, BTC or ETH has its circuit breaker on, which pauses new cover on that asset and pulls liquidity until ${n.calmMin} calm minutes pass. Covers you already bought still settle as usual.`,
    },
    {
      id: "liquidated",
      q: "Does Liqback pay if I'm actually liquidated?",
      a: `It pays if price touches your cover line during the window (parametric). That is usually just before liquidation, but a line touched with no liquidation still pays, and a liquidation without a touch of your line doesn't. ${NOT_COVER_OF_ACCOUNT}`,
    },
    {
      id: "when-paid",
      q: "How long until I get paid?",
      a: `The payout locks the moment price touches your line. You claim it when the window ends: a ${n.windows[0]} window is claimable in about 5 minutes. Settlement on devnet takes seconds after expiry; Stats shows the live average.`,
    },
    {
      id: "max",
      q: "What's the most I can lose or win?",
      a: `As a buyer, you can lose the premium you paid. The payout is at most your verified margin and $${n.maxPayoutUsd} per cover in this beta.`,
    },
    {
      id: "touch",
      q: "Who decides that price touched my line?",
      a: "The Liqback keeper, from recorded Phoenix mark and oracle prices: a touch needs two samples at least 2 seconds apart, so one stray print doesn't count. It publishes the touch price, time and min/max path on your policy page. On devnet you are trusting that record; you can check it, but it is the keeper's record.",
    },
    {
      id: "yield",
      q: "Can I earn yield? Is it promised?",
      a: "Underwriters earn the premiums, but can lose money when covers pay. The yield shown is a backtest estimate on assumed demand, and Boost can lose everything. Tranche deposits are switched off in this beta.",
    },
    {
      id: "token",
      q: "Is there a token?",
      a: "No. Liqback has no token.",
    },
    {
      id: "custody",
      q: "Do you hold my funds or my Phoenix position?",
      a: "No. Your Phoenix position stays in your Phoenix account; Liqback only reads it. Cover is a pm-AMM position held by your own wallet.",
    },
    {
      id: "demo",
      q: "What does “SIMULATED · DEMO” mean?",
      a: "The position or the wick is a sandbox: the demo position, or the wick button that simulates a price touch on a sandbox pool so you can watch a payout in seconds. Demo pools are left out of the traction counts and can't be used on live pools.",
    },
  ];
}

/** §2.8: the glossary, alphabetical. */
export function glossary(n: GuideNumbers): { term: string; def: string }[] {
  return [
    { term: "Backtest estimate", def: "A simulated result on past prices with assumed demand. Not a forecast." },
    { term: "Boost", def: "The junior, first-loss tranche. Higher potential yield, loses first, can lose everything." },
    { term: "Circuit breaker", def: `The market pause. New cover on the asset stops, liquidity is pulled, and it resumes after ${n.calmMin} calm minutes. The keeper calls this state CRISIS.` },
    { term: "Claim", def: "Redeeming winning cover shares for mUSDC after the window ends." },
    { term: "Cover / policy", def: "Your cover on one pool: the shares you bought and the line they pay at." },
    { term: "Epoch", def: "The daily 6 PM CST close when the tranche books update and withdrawals are paid." },
    { term: "Guardian", def: "An opt-in helper that buys small covers for you while the tab stays open, within hard daily caps. Off by default." },
    { term: "Halt zone", def: `The stretch within ${n.haltPct}% of a pool's trigger where no cover is sold.` },
    { term: "Keeper", def: "Liqback's server that opens pools, tracks prices, stamps proofs and settles." },
    { term: "Liqback Replay", def: "Paste a Phoenix wallet to see its real liquidations next to what a cover would have paid. Modelled, not a quote." },
    { term: "Liquidation price", def: "The price at which Phoenix closes your position." },
    { term: "mUSDC", def: "Free test USDC on Solana devnet." },
    { term: "Parametric", def: "Pays on a price event (a touch), not on a loss in your account." },
    { term: "pm-AMM", def: "Predict's prediction-market maker; each cover is one of its pools." },
    { term: "Pull on touch", def: "The keeper withdraws a pool's liquidity when price touches, so nobody buys cheap cover after the wick." },
    { term: "Safe", def: "The senior tranche. Paid first, loses last." },
    { term: "Strike / line", def: "The price level a cover pays at." },
    { term: "Underwriter / LP", def: "Someone who backs cover pools and earns the premiums." },
    { term: "Wick", def: "A sharp, brief price spike that can liquidate leveraged positions." },
    { term: "Wick Tape", def: "The live list of real Phoenix liquidations." },
    { term: "Window", def: `How long the cover lasts: ${n.windows.join(", ")}.` },
  ];
}

/**
 * §4: words the tour and the guide never use (the tests grep the page for them). "APY" is left to the yield page's
 * backtest context; the guide says "%/yr".
 *
 * The last two alternatives are whole words the site's copy rules ban everywhere (tests/guide.test.ts reads every
 * file under src/ for them). One sentence may use the first of them, because it is the denial: the FAQ's
 * NOT_COVER_OF_ACCOUNT below. The pattern lets that exact wording through and nothing else.
 */
export const BANNED_COPY =
  /guaranteed|risk-free|can.t lose|trustless|\$LIQBACK|\bAPY\b|\binstant(ly)?\b|(?<!It is not )\binsurance\b|\binsurance\b(?! on your Phoenix account\.)/i;

/** The one sentence BANNED_COPY lets through: what the cover is not. It closes the FAQ's answer on liquidation. */
export const NOT_COVER_OF_ACCOUNT = "It is not insurance on your Phoenix account.";
