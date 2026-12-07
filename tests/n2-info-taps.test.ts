/**
 * DECLUTTER_SPEC N2, rank 5: what was left of the info taps (§4.3, §4.4, C6). The real trader's note is one
 * line with a tap; everything the long note said is in the tap. The page is checked by e2e/judge-instant.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REAL_TRADER_LINE, realTraderPicked, TIPS } from "@/lib/cover-face";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

describe("§4.4, C6: the real trader's note", () => {
  const card = read("src/components/PositionCard.tsx");

  it("is the spec's one line, and its tap has the spec's title and body", () => {
    expect(REAL_TRADER_LINE).toBe("A public Phoenix trader, read live from mainnet. Read-only.");
    expect(TIPS.realTrader.title).toBe("Real trader");
    expect(TIPS.realTrader.body).toBe(
      "We read a public Phoenix wallet. Read-only: nothing is simulated or touched, and Airbag never asks you to connect the wallet that holds your perp.",
    );
    expect(TIPS.realTrader.body.split(/\s+/).length, "a tap's body is 45 words at most (§4)").toBeLessThanOrEqual(45);
    expect(REAL_TRADER_LINE.split(/\s+/).length, "a hint is 18 words at most (§4)").toBeLessThanOrEqual(18);
  });

  it("nothing the long note said is lost: which wallet and why it was picked are in the tap", () => {
    expect(realTraderPicked("7xKX…9aB2")).toBe("7xKX…9aB2 was picked from a short list because it holds an open perp with a liquidation price right now.");
    expect(card).toContain('<span data-part="real-trader-line">{REAL_TRADER_LINE}</span>');
    expect(card).toContain('<InfoTip topic={TIPS.realTrader.topic} title={TIPS.realTrader.title} part="tip-real-trader">');
    expect(card).toContain("<span>{TIPS.realTrader.body}</span>");
    expect(card).toContain("{realTraderPicked(shortAddr(p.authority))}");
  });

  it("a pasted wallet keeps the read-only promise at its field; the long note comes back with the switch off", () => {
    expect(card).toContain('{!(DECLUTTER_N2 && p.mode === "real") && (');
    expect(card).toContain("Read-only. Airbag never asks you to connect the wallet that holds your perp, and never touches the position.");
    expect(card).toContain("Picked from a short list because it holds an open perp with a liquidation price right now. Read-only: nothing here is simulated or touched.");
  });
});
