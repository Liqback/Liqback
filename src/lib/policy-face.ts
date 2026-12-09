/**
 * DECLUTTER_SPEC rank 8 (§3.3–3.4, G3): the words of the policy card once cover is bought. One message and
 * one key per moment: armed, the wick; locked, the countdown to the claim; claimable, the claim. Pure, so
 * the words are unit-tested.
 */

import { DECLUTTER_N2 } from "@/lib/config";
import type { PolicyStatus, PoolVenueId } from "@/lib/types";

/** The three moments of a policy that pays, in order. */
export const POLICY_STEPS = ["Arm", "Wick", "Paid"] as const;
export type StepState = "done" | "now" | "next";

/**
 * Where a policy stands on Arm → Wick → Paid: armed it waits for the wick; once touched it waits to be paid;
 * claimed, all three are done. A policy that ended any other way (no touch, sold back) is not on that path,
 * and gets no step row.
 */
export function policySteps(status: PolicyStatus, touched: boolean): readonly [StepState, StepState, StepState] | null {
  if (status === "active") return ["done", "now", "next"];
  if (status === "claimed") return ["done", "done", "done"];
  if (status === "claimable" || status === "triggered" || (status === "settling" && touched)) return ["done", "done", "now"];
  return null;
}

/**
 * Armed: what is being watched, and that there is nothing to press while it is. A Hyperliquid policy's pool settles on
 * Hyperliquid's mark alone (two samples at or through the trigger, keeper/hl-watch.ts): Pyth plays no part in it.
 */
export const keeperWatchLine = (pyth: boolean, venue: PoolVenueId = "phoenix") =>
  venue === "hyperliquid"
    ? "The keeper is watching Hyperliquid's mark. Nothing to do for now."
    : venue === "jupiter"
      ? "The keeper is watching Jupiter's oracle. Nothing to do for now."
      : `The keeper is watching Phoenix mark and oracle${pyth ? " and Pyth" : ""}. Nothing to do for now.`;

/** The venue whose price settles a policy's pool, from its receipt: Hyperliquid's or Jupiter's for cover bought on their positions. */
export const policyVenue = (p: { positionSource: string }): PoolVenueId =>
  p.positionSource === "hyperliquid-live" ? "hyperliquid" : p.positionSource === "jupiter-live" ? "jupiter" : "phoenix";

/** How a Hyperliquid pool is touched (keeper/hl-watch.ts): said on its policy page in place of Phoenix's rule. */
export const HL_TOUCH_RULE =
  "Touch rule: this pool follows Hyperliquid's mark, the price Hyperliquid liquidates on, as the keeper samples it about every 2 seconds. A down barrier is touched when the mark is at or below the strike in two samples at least 2 seconds apart, on different seconds of Hyperliquid's own clock; an up barrier the same way, at or above it. A stretch of more than 90 seconds without samples is judged from Hyperliquid's 1-minute trade candles, and one that cannot be judged holds the pool for review instead of paying NO. /proof checks every result against Hyperliquid's trades.";

/** How a Jupiter pool is touched (keeper/jup-watch.ts): said on its policy page in place of Phoenix's rule. */
export const JUP_TOUCH_RULE =
  "Touch rule: this pool follows Jupiter's oracle, the price Jupiter liquidates on, as the keeper reads it from the oracle account on Solana about every 2 seconds. A down barrier is touched when the oracle is at or below the strike in two reads at least 2 seconds apart, with two different on-chain publish times; an up barrier the same way, at or above it. The receipt names both reads: price, publish time, oracle account and slot. Jupiter keeps no price history, so a stretch of more than 90 seconds without reads is judged from Pyth's 1-minute candles, and one that cannot be judged holds the pool for review instead of paying NO. /proof checks every result against the keeper's own reads and Pyth.";

/** What a real pool resolves from, said under an armed policy. */
export const realPoolLine = (venue: PoolVenueId) =>
  venue === "hyperliquid"
    ? "This is a real pool: it resolves from the keeper's recorded Hyperliquid mark samples only, and /proof checks each result against Hyperliquid's trades. There is no simulator on it."
    : venue === "jupiter"
      ? "This is a real pool: it resolves from the keeper's recorded reads of Jupiter's oracle only, and /proof checks each result against those reads and Pyth's prices. There is no simulator on it."
      : "This is a real pool: it resolves from recorded Phoenix prices only. There is no simulator on it.";

/** The wick key's one label, and what its info tap says (the key's own title, then the two limits). */
export const WICK_TOOL_LABEL = "Demo tool";
export const WICK_TOOL_TITLE = "Records a simulated touch on this sandbox pool. Real pools resolve from recorded Phoenix prices only.";
export const WICK_TIP = {
  topic: "the simulated wick",
  title: "Simulated wick",
  body: WICK_TOOL_TITLE,
  limits: "Sandbox pools only. It cannot resolve a pool early: the claim still opens when the window ends.",
} as const;

/** G3: Guardian's own demo key adds a made-up position. Only the wick key says "Simulate". */
export const GUARDIAN_DEMO_KEY = DECLUTTER_N2 ? "Add a demo position" : "Simulate: open a 25x SOL long";
