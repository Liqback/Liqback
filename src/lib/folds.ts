/**
 * DECLUTTER_SPEC rank 7 (G1, RR1, F1–F3, W4, Ft4): the words of the rows that open on a tap. Each row names
 * its section and says the section's headline fact; the section itself, word for word, is inside. Pure, so
 * the rows' words are unit-tested.
 */

import { DECLUTTER_N2 } from "@/lib/config";

/** G1, §4.1: `Guardian — automatic cover · Off`. */
export const GUARDIAN_ROW_LABEL = "Guardian — automatic cover";
export const guardianRowNote = (on: boolean) => (on ? "On" : "Off");

/** RR1, §4.1: `Safety rules (7) · max payout $500 per cover`. The count is the number of rule lines inside. */
export const rulesRowLabel = (count: number) => `Safety rules (${count})`;
/** What the guide calls that section, so its pointer matches the row a reader will look for. */
export const RULES_SECTION_NAME = DECLUTTER_N2 ? "Safety rules" : "Risk Rules";
/** `maxPayout` is the panel's own Max payout value: `$500 per cover`, or `unavailable` on a failed read. */
export const rulesRowNote = (maxPayout: string, loading: boolean) => (loading ? "reading…" : `max payout ${maxPayout}`);

/** F1, F2, §4.1: one card, `Live activity`, with the trades and the settled pools as its two lists. */
export const FEED_TITLE = "Live activity";
export const FEED_LISTS_LABEL = "Feed";
export const FEED_LISTS = [
  { value: "activity", label: "Activity" },
  { value: "settled", label: "Settled" },
] as const;
export type FeedList = (typeof FEED_LISTS)[number]["value"];

/** F3: the latest liquidations show this many rows, the rest behind `Show n more`. */
export const TAPE_FOLD_ROWS = 3;
export const tapeMoreLabel = (n: number) => `Show ${n} more`;

/** W4: who resolves a pool and what is real here, as one row. */
export const REAL_ROW_LABEL = "What is real here";

/** Ft4: the footer's trust note, word for word, behind `Trust note` on every page. */
export const TRUST_ROW_LABEL = "Trust note";
export const TRUST_NOTE =
  "Trust note: on devnet the Liqback keeper is the market authority and resolves each pool from recorded Phoenix (and optional Pyth) prices. pm-AMM has no on-chain oracle; Liqback is that oracle adapter for one-touch barrier markets. Resolution proofs — touch price, time and the min/max path — are published on every policy page. Not financial advice.";
