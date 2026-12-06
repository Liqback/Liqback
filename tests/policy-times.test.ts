/**
 * D7 (FINAL_SWEEP item 1 of the P2 list): the policy page printed "before 16:37:45", a clock with no
 * zone or date in the reader's own time zone. It reads "before 4:37 PM CST, Dec 6" now, as /safety
 * prints its times.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fmtCstDateTime, fmtCstClock } from "../src/lib/format";

// 4:37 PM in Chicago on Dec 6 2026 (CST, UTC−6).
const TS = Date.UTC(2026, 11, 6, 22, 37, 45) / 1000;

describe("policy page times", () => {
  it("say the time, the zone and the date", () => {
    expect(fmtCstClock(TS)).toBe("4:37 PM CST");
    expect(fmtCstDateTime(TS)).toBe("4:37 PM CST, Dec 6");
    // Past midnight UTC it is still the evening before in Chicago.
    expect(fmtCstDateTime(Date.UTC(2026, 11, 7, 3, 5) / 1000)).toBe("9:05 PM CST, Dec 6");
  });

  it("the policy page prints no zone-less clock", () => {
    const src = readFileSync("src/app/cover/[market]/policy-page.tsx", "utf8");
    expect(src).not.toMatch(/fmtClock\(/);
    expect(src).toMatch(/before\{" "\}\s*<span className="mono">\{fmtCstDateTime\(endTs\)\}<\/span>\?/);
  });
});
