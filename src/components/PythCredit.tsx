"use client";

import { useAppMaybe } from "@/lib/app-context";
import type { KeeperState } from "@/lib/types";

/**
 * What the sponsor strip says about Pyth, from the setting the keeper itself reports (`pythEnabled` on
 * /api/keeper/state): touch detection counts Pyth only when the keeper has it on. Until a real keeper
 * answer is in (none yet, or the route's stand-in when the keeper could not be read), it claims neither.
 */
export function pythCreditNote(keeper: Pick<KeeperState, "ok" | "lastTickTs" | "pythEnabled"> | null | undefined): string {
  if (!keeper || keeper.ok === false || keeper.lastTickTs == null) return "supported";
  return keeper.pythEnabled ? "price-feed verification, on" : "supported, off on this beta";
}

/**
 * True only when a real keeper answer says Pyth is off: the policy page then adds what the touch rule comes down to
 * without it. No answer yet, or the stand-in, claims neither (as the credit above).
 */
export function pythKnownOff(keeper: Pick<KeeperState, "ok" | "lastTickTs" | "pythEnabled"> | null | undefined): boolean {
  if (!keeper || keeper.ok === false || keeper.lastTickTs == null) return false;
  return !keeper.pythEnabled;
}

export function PythCredit() {
  const app = useAppMaybe();
  return (
    <>
      <b className="font-semibold text-ink-2">Pyth</b> (<span data-part="pyth-credit">{pythCreditNote(app?.keeper)}</span>)
    </>
  );
}
