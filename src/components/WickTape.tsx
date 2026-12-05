"use client";

/**
 * Wick Tape (F3), connected: the 24h Phoenix liquidation stat and the latest
 * liquidations, from the `tape` in the keeper state the app already polls
 * (`/api/keeper/state`, every 3 s). Mount it anywhere inside the app provider:
 *
 *   <WickTape />              stat line + "Latest liquidations" (10 rows)
 *   <WickTape list={false} /> the one-line stat only (the proof strip)
 */
import { useApp } from "@/lib/app-context";
import { WickTapeView } from "./WickTapeView";

export { TAPE_LABEL, WickTapeView } from "./WickTapeView";

export function WickTape({ list = true, rows }: { list?: boolean; rows?: number }) {
  const { keeper, keeperUnreachable, now } = useApp();
  return <WickTapeView tape={keeper?.tape} now={now} loading={!keeper && !keeperUnreachable} list={list} rows={rows} />;
}
