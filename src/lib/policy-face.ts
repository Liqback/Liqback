/**
 * DECLUTTER_SPEC rank 8 (§3.3–3.4, G3): the words of the policy card once cover is bought. One message and
 * one key per moment: armed, the wick; locked, the countdown to the claim; claimable, the claim. Pure, so
 * the words are unit-tested.
 */

import { DECLUTTER_N2 } from "@/lib/config";
import type { PolicyStatus } from "@/lib/types";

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

/** Armed: what is being watched, and that there is nothing to press while it is. */
export const keeperWatchLine = (pyth: boolean) => `The keeper is watching Phoenix mark and oracle${pyth ? " and Pyth" : ""}. Nothing to do for now.`;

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
