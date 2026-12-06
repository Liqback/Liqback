import { crisisAssets } from "@/lib/risk/panel";
import type { KeeperState } from "@/lib/types";

/**
 * Whether the judge path's cover stop is paused: the demo position is SOL, so it is while new SOL cover is paused,
 * by the same reading the home page's pause banner uses. An unread or unreachable keeper is not a pause.
 */
export function judgeCoverPaused(keeper: KeeperState | null | undefined, unreachable: boolean): boolean {
  return crisisAssets(keeper, unreachable).some((a) => a.symbol === "SOL");
}
