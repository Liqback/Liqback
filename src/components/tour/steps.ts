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
    title: "Liqback pays you when a wick hits your liquidation line.",
    body: "You pay a small premium. If price touches your line, the payout locks, and you claim it once the cover window ends. This is a 60-second tour.",
    chip: "PUBLIC BETA · DEVNET",
    note: "Test money only. No real funds.",
    links: [{ href: "/guide", label: "Prefer to read? Open the guide →" }],
  },
  {
    id: "wallet",
    anchors: ["wallet", "beta"],
    title: "You already have a free test wallet.",
    body: "We made a throwaway devnet wallet and filled it with 1,000 test mUSDC. Nothing here uses real money. You can connect your own wallet instead if you prefer.",
  },
  {
    id: "position",
    anchors: ["position"],
    title: "Start from a position.",
    body: "Use the demo 25x SOL long, try a real liquidated trader, or paste any Phoenix wallet. Real positions are read from Phoenix mainnet, read-only.",
    note: "The demo position is labelled Simulated.",
  },
  {
    id: "cover",
    anchors: ["cover"],
    title: "Choose your cover, then tap Activate.",
    body: "Here is your price and your payout. Tap Activate Liqback. Want to change the window or trigger? Open Adjust.",
    note: "Liqback pays when price touches your line (parametric), not when your account is liquidated.",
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
    body: "Earn Yield: back the payouts and earn estimated yield. Replay: paste a wallet to see what Liqback would have paid. Stats and Safety: the numbers, counted from chain.",
    note: "Reopen any time with the compass button.",
    links: [
      { href: "/earn", label: "Earn Yield →" },
      { href: "/replay", label: "Replay →" },
      { href: "/safety", label: "Safety →" },
      { href: "/guide", label: "Full guide →" },
    ],
  },
];

/**
 * `?tour=1` opens the tour on any page, whatever is stored (tests, recordings, "Replay the tour"). `?tour=0`
 * never opens it and hides the hint. `?tour=auto` is retired (DECLUTTER_SPEC §1.5): it is read as no parameter.
 */
export type TourParam = "1" | "0" | null;

export function tourParam(search: string): TourParam {
  const v = new URLSearchParams(search).get("tour");
  return v === "1" || v === "0" ? v : null;
}

/** What `airbag.tour.v1` holds: how the tour ended, whether the hint was dismissed, and when. */
export interface TourStored {
  state?: "done" | "skipped";
  hint?: "dismissed";
  at?: number;
}

/** The stored record, read tolerantly: nothing, another shape or broken JSON is an empty record. */
export function readTourStored(raw: string | null): TourStored {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return {};
    const out: TourStored = {};
    if (v.state === "done" || v.state === "skipped") out.state = v.state;
    if (v.hint === "dismissed") out.hint = "dismissed";
    if (typeof v.at === "number") out.at = v.at;
    return out;
  } catch {
    return {};
  }
}

/** What the tour stores when it closes: `{ state, at }`, and a dismissed hint stays dismissed. */
export function tourRecord(state: "done" | "skipped", at: number = Date.now(), prev: string | null = null): string {
  const { hint } = readTourStored(prev);
  return JSON.stringify({ state, ...(hint ? { hint } : {}), at });
}

/** What the hint's × stores: `{ hint: "dismissed", at }`, keeping how the tour ended if it did. */
export function hintRecord(at: number = Date.now(), prev: string | null = null): string {
  const { state } = readTourStored(prev);
  return JSON.stringify({ ...(state ? { state } : {}), hint: "dismissed", at });
}

/** The hint chip's one button, and its × (DECLUTTER_SPEC §1.5: exactly these names, no other text). */
export const TOUR_HINT_LABEL = "New here? 20-second tour";
export const TOUR_HINT_DISMISS = "Dismiss tour hint";

/**
 * Whether the hint chip shows (§1.5): on the home page only, until the tour was finished or skipped or the
 * hint dismissed, and never with `?tour=0` or `?tour=1`. It shows under webdriver too. The page adds: not
 * while the tour or a wallet menu is open, and not beside an armed cover.
 */
export function hintShows(a: { pathname: string; param: TourParam; stored: string | null }): boolean {
  if (a.pathname !== "/") return false;
  if (a.param === "0" || a.param === "1") return false;
  const s = readTourStored(a.stored);
  return !s.state && s.hint !== "dismissed";
}
