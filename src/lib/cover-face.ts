/**
 * DECLUTTER_SPEC §1.1, §4.1–4.3: what the cover card says on its face, and what sits one tap away.
 *
 * The face is one price, one payout and one key. The four choices (window, trigger, size, auto-renew) sit
 * behind Adjust, and the line above it always says what they are, so a closed Adjust hides no choice. The
 * math and the fine print sit behind an info tap each. Pure: the card renders what this returns.
 */
import type { CoverBaseKind } from "@/lib/engine/cover-base";
import type { RealTraderSource } from "@/lib/engine/real-trader";
import type { Trigger } from "@/lib/engine/strikes";
import { fmtPct, fmtPrice } from "@/lib/format";
import type { CoverPct, DurationPreset, Side, Sym } from "@/lib/types";

/** What the card starts on (ProtectView): the choices Adjust is closed over. */
export const ADJUST_DEFAULTS = { duration: "5m", trigger: "liq", coverPct: 100, renewLeft: 0 } as const;

export const WINDOW_WORDS: Record<DurationPreset, string> = { "5m": "5 min", "15m": "15 min", "1h": "1 hour", "24h": "24 hours" };

export interface AdjustChoice {
  duration: DurationPreset;
  trigger: Trigger;
  coverPct: CoverPct;
  /** Renewals left on the auto-renew plan (0 = off). */
  renewLeft: number;
  /** The position's side; null with no position loaded (read as a long). */
  side: Side | null;
  /** What the cover size is a share of (cover-base.ts). */
  coverBaseKind: CoverBaseKind;
}

const signOf = (side: Side | null) => (side === "short" ? "+" : "−");

/** `5 min · pays at liquidation · covers 100% of margin · no auto-renew`: the current choice, in words. */
export function adjustSummary(c: AdjustChoice): string {
  const at = c.trigger === "liq" ? "liquidation" : `${signOf(c.side)}${c.trigger}%`;
  const of = c.coverBaseKind === "margin" ? "margin" : c.coverBaseKind === "liq-loss" ? "the loss at liquidation" : `the loss at ${at}`;
  const renew = c.renewLeft > 0 ? `auto-renew: ${c.renewLeft} ${c.renewLeft === 1 ? "window" : "windows"}` : "no auto-renew";
  return `${WINDOW_WORDS[c.duration]} · pays at ${at} · covers ${c.coverPct}% of ${of} · ${renew}`;
}

/** True when any choice is not the one the card starts on. */
export function adjustChanged(c: Pick<AdjustChoice, "duration" | "trigger" | "coverPct" | "renewLeft">): boolean {
  return (
    c.duration !== ADJUST_DEFAULTS.duration ||
    c.trigger !== ADJUST_DEFAULTS.trigger ||
    c.coverPct !== ADJUST_DEFAULTS.coverPct ||
    c.renewLeft !== ADJUST_DEFAULTS.renewLeft
  );
}

export const adjustLabel = (changed: boolean) => (changed ? "Adjust (changed)" : "Adjust");

/**
 * §1.1: a choice that is not on offer says why under its control, not only in a tooltip (a disabled pill
 * cannot be tapped, and a phone has no hover). One line per reason, in the pills' order:
 * `Not on offer: −5%, −8%. Past your liquidation line: use Liquidation instead.`
 */
export function whyNotLines(options: readonly { label: string; disabled?: boolean; title?: string }[]): string[] {
  const by = new Map<string, string[]>();
  for (const o of options) if (o.disabled && o.title) by.set(o.title, [...(by.get(o.title) ?? []), o.label]);
  // Finding 15: past liquidation is said as a sentence about the pills themselves.
  return [...by].map(([why, labels]) =>
    why === PAST_LIQ_TITLE
      ? `Not offered: ${andLabels(labels)} ${labels.length === 1 ? "is" : "are"} past your liquidation price.`
      : `Not on offer: ${labels.join(", ")}. ${why}`,
  );
}

/** §1.1 row 5: the demo position's side, inside Adjust while the demo position is the one on screen. */
export const DEMO_SIDE_LABEL = "Practice position";

/** The payout row (R6), before a strike is known. */
export const YOU_GET_LABEL = "You get if touched";
/** Finding 15: the payout row with the asset and the trigger price: "You get if SOL hits $58.24". */
export const youGetLabel = (symbol: string, strike: string | null): string => (strike ? `You get if ${symbol} hits ${strike}` : YOU_GET_LABEL);

/** The trigger a price-move pill cannot have because it is past the position's liquidation price (its hover title). */
export const PAST_LIQ_TITLE = "Past your liquidation line: use Liquidation instead.";

/** "−5%", "−5% and −8%", "−3%, −5% and −8%". */
const andLabels = (xs: readonly string[]): string => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** Beside the price until the live pool has been read (R8: the math line's "indicative", in one word). */
export const ESTIMATE_WORD = "Estimate";
/** The one sentence under the key (R9, §4.1). */
export const UNDER_KEY_LINE = "Test money. You claim your payout when the window ends.";
/** The parametric line, as the trigger's info tap says it (§4.2). */
export const PARAMETRIC_SHORT = "Liqback pays when price touches the line. It does not check your account or your liquidation.";

/** `09:26`: the window's end on the face, without seconds (R7). */
export function fmtClockHm(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export interface TriggerFacts {
  symbol: Sym;
  side: Side;
  /** A made-up position (the demo), not one read from Phoenix. */
  simulated: boolean;
  trigger: Trigger;
  /** The price the cover pays at; null until a pool line is picked. */
  strike: number | null;
  liqPrice: number | null;
  markPrice: number;
}

/** A gap this small is rounding, not a different line: the tap then says nothing about it (§4.2). */
export const TRIGGER_GAP_MIN = 0.001;

/**
 * The trigger sentence on the face (§4.1, §4.2): `Pays if SOL touches $59.78 by 09:26.`, or for a price-move
 * trigger `Pays if SOL falls 3% to $59.83 by 09:26. Your position stays open.`
 */
export function triggerSentence(t: Pick<TriggerFacts, "symbol" | "side" | "trigger" | "strike">, endsAt: number): string {
  const price = fmtPrice(t.symbol, t.strike);
  const by = `by ${fmtClockHm(endsAt)}`;
  if (t.trigger === "liq") return `Pays if ${t.symbol} touches ${price} ${by}.`;
  return `Pays if ${t.symbol} ${t.side === "short" ? "rises" : "falls"} ${t.trigger}% to ${price} ${by}. Your position stays open.`;
}

/**
 * The info tap beside the trigger sentence (§4.2). On a liquidation trigger it explains why the cover pays at
 * a price that is not the liquidation price, when the two differ; on a price-move trigger, what was chosen.
 * `far` is how far the line is from the price right now.
 */
export function triggerTip(t: TriggerFacts): { title: string; body: string[]; far: string | null } {
  const strike = fmtPrice(t.symbol, t.strike);
  const far =
    t.strike != null && t.markPrice > 0 ? `${signOf(t.side)}${fmtPct((Math.abs(t.strike - t.markPrice) / t.markPrice) * 100, 2)} from the price right now.` : null;
  if (t.trigger !== "liq") {
    return {
      title: "A price move, not your liquidation line",
      body: [
        `You chose a price move instead of your liquidation line. Liqback pays when ${t.symbol} has ${t.side === "short" ? "risen" : "fallen"} that much, even if you are not near liquidation.`,
      ],
      far,
    };
  }
  const gap = t.strike != null && t.liqPrice != null && t.liqPrice > 0 ? Math.abs(t.strike - t.liqPrice) / t.liqPrice : 0;
  if (t.strike == null || t.liqPrice == null || gap <= TRIGGER_GAP_MIN) return { title: "Pays on a price touch", body: [], far };
  const liq = fmtPrice(t.symbol, t.liqPrice);
  // The demo's liquidation price is its own, not one Phoenix holds: the sentence says so.
  const where = t.simulated ? `${liq} is where this practice position would be liquidated.` : `${liq} is where Phoenix liquidates you.`;
  const safeSide = t.side === "short" ? "the closest line on the safe side of that price (above it)" : "the closest line on the safe side of that price";
  return {
    title: `Why ${strike} and not ${liq}?`,
    body: [`${where} Cover pools use shared price lines, so we pick ${safeSide}. Price touches ${strike} first, so you are paid before you are liquidated.`],
    far,
  };
}

/** §4.3: the info taps of the cover card and the demo position, title and body. */
export const TIPS = {
  price: {
    topic: "the price",
    title: "What you pay",
    body: "The price comes from a live market on Predict's pm-AMM, so it moves with price and time. You see the exact amount before you tap.",
  },
  math: {
    topic: "the math",
    label: "See the math",
    title: "The math, short",
    body: "Pool price is the market's chance of a touch. Your average price is a little higher after fees and price impact.",
    link: { href: "/guide#get-covered", label: "How the price is set →" },
  },
  stopLoss: { topic: "Liqback and a stop-loss", label: "Liqback vs a stop-loss", title: "vs a stop-loss" },
  window: { topic: "the window", title: "Window", body: "How long the cover lasts. Shorter is cheaper. 5 minutes is the fastest way to see a payout." },
  trigger: {
    topic: "when it pays",
    title: "Pay when price hits",
    body: "Liquidation pays at your liquidation line. A percent pays when price has moved that far, and your position stays open.",
  },
  size: { topic: "cover size", title: "Cover size" },
  renew: {
    topic: "auto-renew",
    title: "Auto-renew",
    body: "Buys the same cover again when a window ends with no touch. Works only while this tab is open. Never costs more than 1.5× the first premium.",
  },
  simulated: { topic: "the practice position", title: "Practice position" },
  realTrader: {
    topic: "the real trader",
    title: "Real trader",
    body: "We read a public Phoenix wallet. Read-only: nothing is simulated or touched, and Liqback never asks you to connect the wallet that holds your perp.",
  },
} as const;

/** §4.4, C6: the one line under the source buttons while a real trader is on screen; the rest is in its tap. */
export const REAL_TRADER_LINE = "A public Phoenix trader, read live from mainnet. Read-only.";
/**
 * In the tap: which wallet, and why this one (the sentence the long note carried). True for where
 * the account came from: the fixed list, or, when no account on the list held a position, the most
 * recent traders on Phoenix (the route's `source`).
 */
export const realTraderPicked = (wallet: string, source: RealTraderSource = "list") =>
  source === "recent"
    ? `${wallet} was among the most recent traders on Phoenix and holds an open perp with a liquidation price right now.`
    : `${wallet} was picked from a short list because it holds an open perp with a liquidation price right now.`;
/** The same reason in the long note (the note that returns with the declutter switch off). */
export const realTraderWhy = (source: RealTraderSource = "list") =>
  source === "recent"
    ? "Among the most recent traders on Phoenix, and it holds an open perp with a liquidation price right now."
    : "Picked from a short list because it holds an open perp with a liquidation price right now.";

/** The cover-size tap: the spec's words where the size is a share of margin, the plain fact where it is a share of a loss. */
export const sizeTipBody = (kind: CoverBaseKind) =>
  kind === "margin" ? "How much of your margin to protect. 100% pays back about all of it." : "How much of that loss to cover. 100% covers about all of it.";

/** The Simulated tap on the demo position: what it is, then that no margin check is run on it (R10). */
export const practiceBody = (side: Side) => `A made-up 25x ${side}, priced against the live SOL price, with test money. Nothing real is at risk.`;
export const NO_MARGIN_CHECK = "No margin check is run on it.";
