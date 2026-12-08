/**
 * "How a payout happens" on the home page: the three beats (Arm → Wick → Paid), the example ticket each
 * one shows, the candles of its illustration, and the timing of its loop. Pure, so the copy, the chart
 * geometry and the loop are unit-tested.
 *
 * The panel is an ILLUSTRATION. Its figures ($400, 1 hour) are an example, labelled as one on the page
 * (STORY_EXAMPLE_LABEL, STORY_EXAMPLE_NOTE); nothing in it is read from a pool or a price feed.
 */

export type StoryStep = 1 | 2 | 3;
/** 0: the still, complete chart shown before the loop starts and with reduced motion. */
export type StoryPhase = 0 | StoryStep;

export const STORY_TITLE = "How a payout happens";
export const STORY_EXAMPLE_LABEL = "Illustration · example values";
export const STORY_EXAMPLE_NOTE = "An example cover: $400 payout, 1-hour window. Not live data.";
export const STORY_CHART_LABEL =
  "Illustration of a candle chart: cover is armed at your liquidation price, a wick touches it and the payout locks, and the cash is claimable at expiry";

/** The still chart holds this long once the panel is on screen, then the loop starts at step 1. */
export const STORY_STILL_MS = 2400;
/** How long each step stays up in the loop. */
export const STORY_STEP_MS: Record<StoryStep, number> = { 1: 3200, 2: 5000, 3: 6500 };

export const nextStoryStep = (step: StoryStep): StoryStep => (step === 3 ? 1 : ((step + 1) as StoryStep));

export interface StoryRow {
  label: string;
  value: string;
}

export interface StoryBeat {
  step: StoryStep;
  /** "01" */
  n: string;
  /** "Arm" */
  word: string;
  /** The beat's sentence. Two of them are differentiator lines, said once on the page. */
  line: string;
  /** Small print under the sentence. */
  note?: string;
  /** The dashed card's heading. */
  ticket: string;
  rows: StoryRow[];
}

/**
 * The product in three beats. Two of Liqback's differentiators are the captions, each said once on the
 * page: cover at your own liquidation price, and a payout that locks the second the line is touched
 * (with when the cash is claimable). FINAL_SWEEP B8: no "minutes after the wick, not tomorrow", which
 * overstated a 1h or 24h cover, and no "or cash out now" (a touched pool buys no cover back).
 */
export const STORY_BEATS: readonly StoryBeat[] = [
  {
    step: 1,
    n: "01",
    word: "Arm",
    line: "Cover at your exact liquidation price.",
    ticket: "Cover ticket",
    rows: [
      { label: "Trigger", value: "your liquidation price" },
      { label: "Payout if touched", value: "$400" },
      { label: "Cover lasts", value: "1 hour" },
    ],
  },
  {
    step: 2,
    n: "02",
    word: "Wick",
    line: "Price touches your line.",
    ticket: "Touch recorded",
    rows: [
      { label: "Price read", value: "Phoenix mark and oracle" },
      { label: "Proof", value: "on-chain memo" },
      { label: "Payout", value: "locked at $400" },
    ],
  },
  {
    step: 3,
    n: "03",
    word: "Paid",
    line: "Payout locks the second it's touched.",
    // A no-break space keeps "5 minutes" on one line on a phone.
    note: "Cash at expiry, from 5 minutes.",
    ticket: "Payout receipt",
    rows: [
      { label: "Payout locked", value: "$400" },
      { label: "Claimable", value: "at expiry, from 5 min" },
    ],
  },
];

/** Which step's card shows in each phase: the still chart is the finished story, so it shows "Paid". */
export const storyCard = (phase: StoryPhase): StoryStep => (phase === 0 ? 3 : phase);

/**
 * How one step's candles are drawn in a phase:
 *   still  drawn, no motion (the complete chart)
 *   on     drawn in, one candle after another
 *   off    faded out (the loop went back to step 1)
 */
export type CandleState = "still" | "on" | "off";
export const candleState = (group: StoryStep, phase: StoryPhase): CandleState => (phase === 0 ? "still" : phase >= group ? "on" : "off");

/**
 * The step buttons' progress bar: empty, running (the loop is on this step) or full. The still chart is
 * the finished story, so all three are full.
 */
export type BarState = "empty" | "running" | "full";
export function barState(bar: StoryStep, phase: StoryPhase, auto: boolean): BarState {
  const shown = storyCard(phase);
  if (shown > bar) return "full";
  if (shown < bar) return "empty";
  return phase !== 0 && auto ? "running" : "full";
}

// ---- the illustration's geometry -------------------------------------------------------------------

/** One candle: wick from `hi` to `lo`, body from `top` for `h` (SVG y, so smaller is higher). `up` is a hollow body. */
export interface Candle {
  hi: number;
  lo: number;
  top: number;
  h: number;
  up: boolean;
}

const c = (hi: number, lo: number, top: number, h: number, up: boolean): Candle => ({ hi, lo, top, h, up });

/** Price drifts down toward the line (Arm), a wick touches it (Wick), then it recovers (Paid). */
export const STORY_CANDLES: Record<StoryStep, readonly Candle[]> = {
  1: [
    c(80, 94, 84, 6, true),
    c(71, 93, 78, 6, true),
    c(74, 99, 78, 14, false),
    c(77, 97, 84, 8, true),
    c(80, 110, 84, 16, false),
    c(87, 108, 94, 6, true),
    c(90, 118, 94, 18, false),
    c(99, 116, 106, 6, true),
    c(102, 127, 106, 12, false),
    c(105, 125, 112, 6, true),
  ],
  2: [
    c(108, 133, 112, 16, false),
    c(115, 138, 122, 6, true),
    c(118, 148, 122, 18, false),
    c(127, 146, 134, 6, true),
    c(130, 154, 134, 16, false),
    c(137, 159, 144, 6, true),
    c(140, 165, 144, 14, false),
    // The wick: its low is the chart's own (it runs through the liquidation line).
    c(154, Number.NaN, 158, 6, false),
  ],
  3: [
    c(154, 174, 158, 6, true),
    c(151, 174, 158, 8, false),
    c(148, 172, 152, 14, true),
    c(145, 162, 152, 6, false),
    c(142, 167, 146, 12, true),
    c(139, 157, 146, 4, false),
    c(136, 155, 140, 10, true),
    c(133, 156, 140, 6, false),
    c(132, 154, 136, 10, true),
  ],
};

/** Seconds between one candle and the next as a step draws in: quick for the lead-in, 0.2 s for the wick and the recovery. */
export const STORY_STAGGER_S: Record<StoryStep, number> = { 1: 0.06, 2: 0.2, 3: 0.2 };
/** When each step's marker (the label, the touch ring) comes in, seconds after its first candle. */
export const STORY_MARK_DELAY_S: Record<StoryStep, number> = { 1: 0.6, 2: 1.7, 3: 1.9 };

/** One drawing of the chart: the wide one, and a small-screen one with fewer pixels and larger labels. */
export interface StoryChart {
  id: "wide" | "small";
  w: number;
  h: number;
  /** x of the first candle, and the distance to the next. */
  x0: number;
  dx: number;
  /** Candle body width. */
  body: number;
  gridY: number[];
  /** y of the liquidation line, where its label sits, and how low the wick goes. */
  liqY: number;
  liqLabelY: number;
  wickLow: number;
  ringR: number;
  /** Label font size, px in the viewBox. */
  font: number;
  liqLabel: string;
  /** The three markers: the candle each sits on (index across all candles), the tick from y1 to y2, the text and its y. */
  marks: Record<StoryStep, { at: number; y1: number; y2: number; textY: number; text: string }>;
}

export const STORY_CHARTS: Record<StoryChart["id"], StoryChart> = {
  wide: {
    id: "wide",
    w: 820,
    h: 320,
    x0: 20,
    dx: 29,
    body: 13,
    gridY: [40, 110, 180, 290],
    liqY: 220,
    liqLabelY: 242,
    wickLow: 238,
    ringR: 15,
    font: 12,
    liqLabel: "YOUR LIQUIDATION PRICE · COVER ARMED",
    marks: {
      1: { at: 4, y1: 42, y2: 72, textY: 32, text: "01 ARM" },
      2: { at: 17, y1: 0, y2: 0, textY: 270, text: "02 WICK · PAYOUT LOCKED" },
      3: { at: 23, y1: 92, y2: 128, textY: 82, text: "03 PAID" },
    },
  },
  small: {
    id: "small",
    w: 400,
    h: 300,
    x0: 14,
    dx: 14.3,
    body: 8,
    gridY: [40, 110, 180, 280],
    liqY: 212,
    liqLabelY: 237,
    wickLow: 228,
    ringR: 13,
    font: 15,
    liqLabel: "LIQUIDATION PRICE",
    marks: {
      1: { at: 4, y1: 45, y2: 72, textY: 35, text: "01 ARM" },
      2: { at: 17, y1: 0, y2: 0, textY: 264, text: "02 LOCKED" },
      3: { at: 23, y1: 95, y2: 128, textY: 85, text: "03 PAID" },
    },
  },
};

/** The index of a step's first candle across the whole chart. */
export const storyOffset = (step: StoryStep): number =>
  step === 1 ? 0 : step === 2 ? STORY_CANDLES[1].length : STORY_CANDLES[1].length + STORY_CANDLES[2].length;

/** x of the candle at index `i` (across all candles), rounded to a tenth. */
export const candleX = (chart: StoryChart, i: number): number => Math.round((chart.x0 + chart.dx * i) * 10) / 10;
