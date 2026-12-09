/**
 * DECLUTTER_SPEC N2, rank 7 (G1, RR1, F1–F3, W1, W4, Ft4): the sections that open on a tap. Their rows' words
 * are pure (src/lib/folds.ts); the sections keep every word, tour anchor and data-part they had. The page is
 * checked in a browser by e2e/n2-collapse.spec.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Fold } from "@/components/Fold";
import { Footer } from "@/components/Footer";
import { HowItWorks } from "@/components/WhyPmAmm";
import { WickTapeView } from "@/components/WickTapeView";
import {
  FEED_LISTS,
  FEED_LISTS_LABEL,
  FEED_TITLE,
  GUARDIAN_ROW_LABEL,
  guardianRowNote,
  REAL_ROW_LABEL,
  RULES_SECTION_NAME,
  rulesRowLabel,
  rulesRowNote,
  TAPE_FOLD_ROWS,
  tapeMoreLabel,
  TRUST_NOTE,
  TRUST_ROW_LABEL,
} from "@/lib/folds";
import { RISK_RULE_LINES, riskRulesView, UNAVAILABLE } from "@/lib/risk/panel";
import type { TapeRow, TapeSnapshot } from "@/lib/tape/tape";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("the row itself", () => {
  it("is a native disclosure: closed unless told otherwise, its label then its headline fact, its section inside", () => {
    const closed = renderToStaticMarkup(createElement(Fold, { part: "x-fold", label: "Guardian — automatic cover", note: "Off" }, createElement("p", null, "inside")));
    expect(closed).toMatch(/^<details class="group" data-fold="true" data-part="x-fold">/);
    expect(closed).not.toMatch(/<details[^>]* open/);
    expect(text(closed)).toBe("Guardian — automatic cover · Off inside");
    expect(closed).toContain("<summary");
    expect(closed).toContain('data-part="fold-body"');
    // The words stay in the page while it is closed.
    expect(closed).toContain("<p>inside</p>");
    const open = renderToStaticMarkup(createElement(Fold, { part: "x-fold", label: "Safety rules (7)", defaultOpen: true }, "inside"));
    expect(open).toMatch(/<details[^>]* open=""/);
    // No headline fact, no dot.
    expect(text(open)).toBe("Safety rules (7) inside");
  });

  it("starts where it is told and then stays as the reader left it", () => {
    const fold = read("src/components/Fold.tsx");
    expect(fold).toContain("const [picked, setPicked] = useState<boolean | null>(null);");
    expect(fold).toContain("const open = picked ?? defaultOpen;");
    expect(fold).toContain("onToggle={(e) => setPicked(e.currentTarget.open)}");
  });
});

describe("G1: Guardian is one row", () => {
  it("says `Guardian — automatic cover · Off`, or On", () => {
    expect(`${GUARDIAN_ROW_LABEL} · ${guardianRowNote(false)}`).toBe("Guardian — automatic cover · Off");
    expect(guardianRowNote(true)).toBe("On");
  });

  it("the section keeps its tour anchor and name; the panel, switch included, is inside, and it starts open while Guardian is on", () => {
    const panel = read("src/components/GuardianPanel.tsx");
    expect(panel).toContain('<section aria-label="Guardian" data-part="guardian" data-tour="guardian"');
    expect(panel).toContain('<Fold part="guardian-fold" label={GUARDIAN_ROW_LABEL} note={guardianRowNote(g.on)} defaultOpen={g.on}> {body} </Fold>');
    // One copy of the panel, in the row or (switch off) as the open block it was.
    expect(count(panel, 'data-part="guardian-switch"')).toBe(1);
    expect(count(panel, 'data-part="guardian-caps"')).toBe(1);
    expect(panel).toContain("{DECLUTTER_N2 ? (");
    expect(panel.indexOf("const body = (")).toBeLessThan(panel.indexOf('data-part="guardian-switch"'));
  });
});

describe("RR1: the safety rules are one row", () => {
  it("says how many rule lines are inside, and the keeper's own max payout", () => {
    expect(rulesRowLabel(RISK_RULE_LINES.length)).toBe("Safety rules (8)");
    const live = riskRulesView({ maxPayoutUsdc: 500 } as never, false);
    const maxPayout = live.rows.find((r) => r.key === "max-payout")!.value;
    expect(`${rulesRowLabel(live.rules.length)} · ${rulesRowNote(maxPayout, false)}`).toBe("Safety rules (8) · max payout $500 per cover");
  });

  it("the guide points at the row by the name on it", () => {
    expect(RULES_SECTION_NAME).toBe("Safety rules");
    expect(read("src/app/guide/guideContent.ts")).toContain("(the live caps are in ${RULES_SECTION_NAME} on Get Covered)");
  });

  it("a failed read says unavailable, and a read in flight says so: never a number that was not read", () => {
    const down = riskRulesView(null, true);
    expect(rulesRowNote(down.rows.find((r) => r.key === "max-payout")!.value, false)).toBe(`max payout ${UNAVAILABLE}`);
    expect(rulesRowNote("$500 per cover", true)).toBe("reading…");
  });

  it("the section keeps its tour anchor; the numbers and the rule lines are inside, and a pause opens it", () => {
    const rules = read("src/components/RiskRules.tsx");
    expect(rules).toContain('aria-label="Risk rules" data-part="risk-rules" data-tour="rules">');
    expect(rules).toContain('<Fold part="rules-fold" label={rulesRowLabel(v.rules.length)} note={rulesRowNote(maxPayout, loading)} defaultOpen={pauseOn}> {body} </Fold>');
    // Inside HOME_SIMPLE's "More about Liqback" card (inCard) it stays closed through a pause (Nathan, Dec 9).
    expect(rules).toContain('const pauseOn = !inCard && !loading && v.rows.some((row) => row.key === "pause" && row.tone === "warn");');
    expect(read("src/components/HomeMore.tsx")).toContain("<RiskRules inCard />");
    expect(rules).toContain("{v.rules.map((line) => ( <li key={line}>{line}</li> ))}");
    expect(count(rules, "data-risk={r.key}")).toBe(1);
  });
});

describe("F1, F2: the feeds are one card", () => {
  it("is titled Live activity, with two lists", () => {
    expect(FEED_TITLE).toBe("Live activity");
    expect(FEED_LISTS_LABEL).toBe("Feed");
    expect(FEED_LISTS.map((l) => l.label)).toEqual(["Activity", "Settled"]);
  });

  it("the list that is not picked stays in the page; the way to all stats is on the card for both", () => {
    const feed = read("src/components/PolicyFeed.tsx");
    expect(feed).toContain('const [list, setList] = useState<FeedList>("activity");');
    expect(feed).toContain('<span className="label">{DECLUTTER_N2 ? FEED_TITLE : "Live policy feed"}</span>');
    expect(feed).toContain('{DECLUTTER_N2 && <Pills label={FEED_LISTS_LABEL} options={[...FEED_LISTS]} value={list} onChange={setList} className="mt-3" />}');
    expect(feed).toContain('hidden={DECLUTTER_N2 && list !== "activity"} data-part="activity-rows">');
    expect(feed).toContain('data-part="settled-feed" hidden={DECLUTTER_N2 && list !== "settled"}>');
    expect(feed).toContain("{DECLUTTER_N2 && allStats}");
    // Each row keeps its proof link.
    expect(feed).toContain("tx ↗");
    expect(feed).toContain('{r.sig ? "resolve tx ↗" : "pool ↗"}');
    // Still one section chip (§5.3).
    expect(count(feed, 'data-part="feed-section-chip"')).toBe(1);
  });
});

describe("F3: the latest liquidations fold after three rows", () => {
  const now = 1_800_000_000;
  const row = (i: number): TapeRow => ({ sig: `sig${i}`, ts: now - 60 * (i + 1), asset: "SOL", liquidated: "long", baseQty: 1 + i, price: 100, notionalUsd: 100 * (1 + i), fills: 1 });
  const stat = (n: number) => ({ fills: n, txs: n, notionalUsd: 100 * n, complete: true, pages: 1 });
  const tape = (n: number): TapeSnapshot => ({
    asOf: now - 30,
    windowStart: now - 86_400,
    windowEnd: now,
    byAsset: { SOL: stat(n), BTC: stat(0), ETH: stat(0) },
    total: { fills: n, txs: n, notionalUsd: 100 * n, complete: true },
    latest: Array.from({ length: n }, (_, i) => row(i)),
    requests: 3,
    source: "phoenix-mainnet",
  });
  const view = (n: number, fold?: number) => renderToStaticMarkup(createElement(WickTapeView, { tape: tape(n), now, stat: false, fold }));

  it("three rows show and the rest sit behind `Show n more`, every row still in the page", () => {
    expect(TAPE_FOLD_ROWS).toBe(3);
    expect(tapeMoreLabel(7)).toBe("Show 7 more");
    const html = view(10, TAPE_FOLD_ROWS);
    expect(count(html, 'data-part="wick-tape-row"')).toBe(10);
    const more = html.match(/<details[^>]*data-part="wick-tape-more"[^>]*>([\s\S]*?)<\/details>/);
    expect(more).not.toBeNull();
    expect(more![0]).not.toMatch(/<details[^>]* open/);
    expect(count(more![1], 'data-part="wick-tape-row"')).toBe(7);
    expect(text(more![1])).toMatch(/^▸ Show 7 more/);
    // The label is a caption, not a chip.
    expect(html).toMatch(/<span class="mono text-\[10\.5px\] text-ink-3" data-part="wick-tape-label">/);
  });

  it("nothing to fold, no key: three rows or fewer show as they are", () => {
    const html = view(3, TAPE_FOLD_ROWS);
    expect(html).not.toContain('data-part="wick-tape-more"');
  });

  it("without the fold the list is as it was: every row, and the chip", () => {
    const html = view(10);
    expect(html).not.toContain('data-part="wick-tape-more"');
    expect(html).toContain('class="badge badge-muted"');
  });

  it("the home page folds its list; the proof strip's stat line is not touched", () => {
    const page = read("src/app/page.tsx");
    expect(page).toContain("<WickTape stat={false} fold={DECLUTTER_N2 ? TAPE_FOLD_ROWS : undefined} />");
    expect(page).toContain("<WickTape list={false} />");
    expect(page).toContain('data-part="wick-tape-mount" data-tour="wick-tape">');
  });
});

describe("W1, W4: how it works", () => {
  const how = renderToStaticMarkup(createElement(HowItWorks));

  it("three one-line items, each sentence a tap away, word for word", () => {
    const items = [...how.matchAll(/<details class="group" data-part="how-item">([\s\S]*?)<\/details>/g)];
    expect(items).toHaveLength(3);
    expect(items.map((m) => text(m[1].match(/<summary[\s\S]*?<\/summary>/)![0]))).toEqual([
      "01 Both sides of the market: get covered or earn yield.",
      "02 Priced by live on-chain markets.",
      "03 Verifiable settlement, zero custody.",
    ]);
    expect(how).toContain("Traders buy cover here. Underwriters back the payouts on Earn Yield and earn the premiums traders pay (estimated yield, not a promise).");
    expect(how).toContain("Every cover is a real Predict pm-AMM pool backed by underwriter liquidity, so the premium is a live quote, not a black-box spread.");
    expect(how).toContain("Your Phoenix perp stays in your wallet. The keeper publishes a price-proof receipt. Shareable payout cards are ready for X.");
    expect(how).toMatch(/^<section id="how-it-works"/);
  });

  it("who resolves a pool and what is real here are one row, closed, with every word inside", () => {
    expect(REAL_ROW_LABEL).toBe("What is real here");
    const real = how.match(/<details class="group" data-fold="true" data-part="real-fold">([\s\S]*?)<\/details>/);
    expect(real).not.toBeNull();
    const inside = text(real![1]);
    expect(inside).toMatch(/^What is real here Who resolves it pm-AMM has no on-chain oracle and no barrier-touch market type\./);
    expect(inside).toContain("On devnet the keeper is the market authority — you are trusting its recorded price path, and it publishes that path so you can check it.");
    for (const line of [
      "· Prices and positions are read live from Phoenix on mainnet.",
      "· Cover is bought, resolved and claimed on Solana devnet with test mUSDC.",
      "· The wick simulator is labelled and only works on sandbox pools.",
      "· Traction counts come from on-chain Liqback pools, with our own test wallets left out. If it is zero, it says zero.",
    ]) {
      expect(inside, line).toContain(line);
    }
    expect(count(how, "On devnet the keeper is the market authority")).toBe(1);
  });
});

describe("Ft4: the footer's trust note", () => {
  it("is behind `Trust note` on every page, word for word, and open where the page is about trust", () => {
    expect(TRUST_ROW_LABEL).toBe("Trust note");
    expect(TRUST_NOTE).toBe(
      "Trust note: on devnet the Liqback keeper is the market authority and resolves each pool from recorded Phoenix (and optional Pyth) prices. pm-AMM has no on-chain oracle; Liqback is that oracle adapter for one-touch barrier markets. Resolution proofs — touch price, time and the min/max path — are published on every policy page. Not financial advice.",
    );
    const closed = renderToStaticMarkup(createElement(Footer));
    const note = closed.match(/<details([^>]*data-part="trust-note"[^>]*)>([\s\S]*?)<\/details>/);
    expect(note).not.toBeNull();
    expect(note![1]).not.toMatch(/\bopen\b/);
    // The arrow is an icon, not a character: the row's own text is its label and nothing else.
    expect(note![2]).toMatch(/<summary[^>]*>\s*<svg[^>]*aria-hidden="true"/);
    expect(text(note![2])).toBe(`Trust note ${TRUST_NOTE}`);
    expect(count(closed, "the Liqback keeper is the market authority")).toBe(1);
    const open = renderToStaticMarkup(createElement(Footer, { trustOpen: true }));
    expect(open).toMatch(/<details[^>]*data-part="trust-note"[^>]* open=""/);
    for (const page of ["src/app/safety/page.tsx", "src/app/guide/page.tsx"]) expect(read(page), page).toContain("<Footer trustOpen />");
    expect(read("src/app/page.tsx")).toContain("<Footer sponsors={false} />");
  });
});
