/**
 * Every venue switch is committed OFF (security review): a screenshot build turns one on locally, and this fails if
 * that ever reaches a commit. The owner turns a venue on by changing this test together with the switch.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VENUES } from "../src/config/venues";

describe("venue switches", () => {
  it("every boolean in VENUES is false", () => {
    const on = Object.entries(VENUES).filter(([, v]) => (v as unknown) === true).map(([k]) => k);
    expect(on).toEqual([]);
    expect(Object.values(VENUES).filter((v) => typeof v === "boolean").length).toBeGreaterThanOrEqual(3);
  });

  it("the source holds no switched-on line and no screenshot marker", () => {
    const src = readFileSync(join(__dirname, "..", "src", "config", "venues.ts"), "utf8");
    expect(src).not.toMatch(/_ENABLED:\s*true/);
    expect(src).not.toMatch(/SCREENSHOT/i);
  });
});
