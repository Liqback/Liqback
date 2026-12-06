/**
 * The guided tour's seven steps (GUIDE_AND_TOUR_SPEC §1.3), exact copy. Each step marks elements carrying
 * `data-tour="<anchor>"`; with several anchors the spotlight covers them together, and a step whose anchors
 * are not on the page shows centred with no spotlight.
 */

export const TOUR_STORAGE_KEY = "airbag.tour.v1";

export interface TourLink {
  href: string;
  label: string;
}

export interface TourStep {
  id: string;
  /** `data-tour` values to spotlight, together. Empty: a centred card. */
  anchors: string[];
  title: string;
  body: string;
  /** Small print under the body. */
  note?: string;
  chip?: string;
  links?: TourLink[];
  /** When the first anchor is missing (Guardian not mounted), the step's other half alone. */
  fallback?: { title: string; body: string };
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    anchors: [],
    title: "Airbag pays you when a wick hits your liquidation line.",
    body: "You pay a small premium. If price touches your line, the payout locks, and you claim it once the cover window ends. This is a 60-second tour.",
    chip: "PUBLIC BETA · DEVNET",
    note: "Test money only. No real funds.",
    links: [{ href: "/guide", label: "Prefer to read? Open the guide →" }],
  },
  {
    id: "wallet",
    anchors: ["wallet", "beta"],
    title: "You already have a free test wallet.",
    body: "We made a throwaway devnet wallet and filled it with 1,000 test mUSDC. Nothing here uses real money. You can connect Solflare instead if you prefer.",
  },
  {
    id: "position",
    anchors: ["position"],
    title: "Start from a position.",
    body: "Use the demo 25x SOL long, try a real liquidated trader, or paste any Phoenix wallet. Real positions are read from Phoenix mainnet, read-only.",
    note: "The demo position is labelled SIMULATED · DEMO.",
  },
  {
    id: "cover",
    anchors: ["cover"],
    title: "Choose your cover, then tap Activate.",
    body: "Pick a window (5m to 24h), where it pays (down to your liquidation price), and how much of your margin to cover. The premium is a live quote.",
    note: "Airbag pays when price touches your line (parametric), not when your account is liquidated.",
  },
  {
    id: "safety",
    anchors: ["rules", "proof"],
    title: "Built so it can't be gamed, and it shows its work.",
    body: "Cover pauses in wild markets and every pool's backing is public. If you see “Cover paused”, the safety system is working, not broken.",
    links: [
      { href: "/guide#why-paused", label: "Why is cover paused?" },
      { href: "/safety", label: "Solvency ledger" },
    ],
  },
  {
    id: "extras",
    anchors: ["guardian", "wick-tape"],
    title: "Guardian and Wick Tape.",
    body: "Guardian can buy small covers for you while this tab stays open, within hard daily caps. Wick Tape shows real Phoenix liquidations, live.",
    fallback: { title: "Wick Tape: the real thing, live.", body: "Wick Tape shows real Phoenix liquidations, live." },
  },
  {
    id: "nav",
    anchors: ["nav"],
    title: "Where to next.",
    body: "Earn Yield: back the payouts and earn estimated yield. Replay: paste a wallet to see what Airbag would have paid. Stats and Safety: the numbers, counted from chain.",
    note: "Reopen any time with the ? button.",
    links: [
      { href: "/earn", label: "Earn Yield →" },
      { href: "/replay", label: "Replay →" },
      { href: "/safety", label: "Safety →" },
      { href: "/guide", label: "Full guide →" },
    ],
  },
];

/** `?tour=1` starts it anywhere, `?tour=0` never, `?tour=auto` acts as a real first visit even under webdriver. */
export type TourParam = "1" | "0" | "auto" | null;

export function tourParam(search: string): TourParam {
  const v = new URLSearchParams(search).get("tour");
  return v === "1" || v === "0" || v === "auto" ? v : null;
}

/**
 * Whether the tour starts by itself (§1.1.10): on the home page only, once (no stored state), never under
 * webdriver unless `?tour=auto`, and never with `?tour=0`. `?tour=1` is handled separately: it always starts.
 */
export function shouldAutoStart(a: { pathname: string; param: TourParam; stored: string | null; webdriver: boolean }): boolean {
  if (a.param === "0") return false;
  if (a.pathname !== "/") return false;
  if (a.stored) return false;
  if (a.webdriver && a.param !== "auto") return false;
  return true;
}

/** What the tour stores when it closes: `{ state, at }`. */
export function tourRecord(state: "done" | "skipped", at: number = Date.now()): string {
  return JSON.stringify({ state, at });
}
