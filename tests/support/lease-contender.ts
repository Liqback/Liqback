/**
 * A keeper-shaped process that only contends for the tick lease, for tests/lease.test.ts. The parent sets
 * KEEPER_STORE_PATH to a throwaway directory and no keeper key. Prints "HELD <self>" or
 * "STANDBY <holder> <self>" whenever its state changes; exits cleanly on any input.
 */
import { holdLease, leaseSelf } from "../../keeper/lease";

let last = "";
const beat = () => {
  const s = holdLease();
  const line = s.held ? `HELD ${leaseSelf().id}` : `STANDBY ${s.holder} ${leaseSelf().id}`;
  if (line !== last) console.log(line);
  last = line;
};
beat();
setInterval(beat, 150);
process.stdin.on("data", () => process.exit(0));
