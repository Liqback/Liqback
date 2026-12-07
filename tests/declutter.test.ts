/**
 * DECLUTTER_SPEC N1 (Session 3, Dec 6): the copy and the pure rules of the declutter pass. The page itself is
 * checked in a browser by e2e/declutter.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

describe("§4.5: one name for the key that buys cover", () => {
  const card = read("src/components/CoverCard.tsx");

  it("is Activate Airbag on the card and in the phone's quick bar, whose name adds the price", () => {
    expect(card).toContain('export const ACTIVATE_LABEL = "Activate Airbag";');
    expect(card).toContain("idle: ACTIVATE_LABEL,");
    expect(card).toContain("aria-label={funding || busy || cover.requote ? undefined : `${ACTIVATE_LABEL} for ${fmtUsd(q.premiumUsdc)}`}");
    expect(card).not.toMatch(/Arm now|Arm cover now/);
  });

  it("a re-quote and the funding wait read the same on both keys", () => {
    expect(card).toContain("export const acceptLabel = (price: string) => `Accept ${price} and activate`;");
    expect(card).toContain('export const GETTING_FUNDS = "Getting test funds…";');
    expect(card).not.toMatch(/and arm`|Funding wallet…|"Funding…"/);
    // Both keys take their words from the same three names.
    expect(card.match(/acceptLabel\(fmtUsd\(/g)).toHaveLength(2);
    expect(card.match(/\? GETTING_FUNDS/g)).toHaveLength(2);
  });

  it("the busy labels are unchanged", () => {
    for (const label of ["Opening cover pool…", "Pricing on pm-AMM…", "Arming…", "Confirming…"]) expect(card).toContain(`"${label}"`);
    expect(card).toContain('export const PAUSED_BY_BREAKER = "Paused by circuit breaker";');
  });
});

describe("§5.3: simulated is said once per section", () => {
  it("the position card carries one label, Simulated, and only for the demo position", () => {
    const pos = read("src/components/PositionCard.tsx");
    expect(pos).toContain('export const SIMULATED_LABEL = "Simulated";');
    expect(pos).toMatch(/pos\?\.source === "simulated" \? \( \/\/[^<]*<span className="badge" data-part="simulated-label"> \{SIMULATED_LABEL\} <\/span>/);
    expect(pos).not.toContain("Simulated · Demo");
    // A position read from Phoenix keeps its own label.
    expect(pos).toContain("On-chain · Mainnet read");
  });

  it("the feeds are labelled on the section; a row carries a chip only where it differs", () => {
    const feed = read("src/components/PolicyFeed.tsx");
    expect(feed).toContain('export const FEED_SECTION_LABEL = "Sandbox · test wallets";');
    expect(feed.match(/data-part="feed-section-chip"/g)).toHaveLength(1);
    expect(feed).not.toContain("DemoTag");
    // A live pool's row says Live, in both lists; a sandbox pool's row has no chip.
    expect(feed).toContain('{kind === "live" && <LiveTag />}');
    expect(feed).toContain("{!m.demo && <LiveTag />}");
    // Each row still says exactly what it is.
    expect(feed).toContain("data-pool={kind}");
    expect(feed).toContain('data-test-wallet={e.test ? "true" : undefined}');
    expect(feed).toContain("data-pool={feedPoolKind(m)}");
    // Off a sandbox pool a test wallet's row keeps its visible chip; the keeper's other exclusions keep theirs.
    expect(feed).toContain('{e.test && kind !== "sandbox" && (');
    expect(feed).toContain('data-part="feed-excluded-tag"');
  });

  it("the proof row names a sandbox pool in plain words, with no chip", () => {
    const strip = read("src/components/ProofStrip.tsx");
    expect(strip).toContain('export const PROOF_SANDBOX = "sandbox pool";');
    expect(strip).toContain('{proof.demo && ( <span className="mono text-[11px] text-ink-3" data-part="proof-sandbox"> {PROOF_SANDBOX} </span> )}');
    expect(strip).not.toContain("{proof.demo && <DemoTag />}");
  });
});
