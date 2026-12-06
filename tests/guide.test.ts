/**
 * E1 (MASTER_DEV_HANDOFF SESSION E, GUIDE_AND_TOUR_SPEC §5): the /guide judge path, the links into it, the branded 404
 * and the one-line roadmap note (SESSION M, M1). The pages themselves are checked in a browser by e2e/guide.spec.ts;
 * this pins the words and where the links point.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as guide from "@/app/guide/guideContent";
import { judgeCoverPaused } from "@/app/guide/judgePause";
import type { KeeperState } from "@/lib/types";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

/** Every string the guide module exports, flattened: the copy rules apply to all of it. */
const allCopy = (): string => {
  const out: string[] = [];
  const visit = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  for (const [k, v] of Object.entries(guide)) if (k !== "BANNED_COPY") visit(v);
  return out.join("\n");
};

/** A site path is a real page when the app router has a page file for it. */
const pageExists = (href: string) => {
  const path = href.split("#")[0].replace(/^\//, "");
  return existsSync(join(ROOT, "src/app", path, "page.tsx"));
};

describe("E1: the 60-second judge path", () => {
  it("has six stops; the first four buy nothing and only the cover stop buys", () => {
    expect(guide.JUDGE_STOPS.map((s) => s.id)).toEqual(["home", "replay", "safety", "earn", "cover", "stats"]);
    expect(guide.JUDGE_STOPS.slice(0, 4).every((s) => !s.buys)).toBe(true);
    expect(guide.JUDGE_STOPS.filter((s) => s.buys).map((s) => s.id)).toEqual(["cover"]);
    expect(guide.JUDGES_NO_PURCHASE).toMatch(/no wallet, no test funds and no purchase/);
  });

  it("links only to pages that exist", () => {
    for (const s of guide.JUDGE_STOPS) expect(pageExists(s.href), s.href).toBe(true);
    expect(pageExists("/guide")).toBe(true);
  });

  it("names the controls by the labels the pages use", () => {
    const todo = (id: string) => guide.JUDGE_STOPS.find((s) => s.id === id)!.todo;
    expect(read("src/components/Hero.tsx")).toContain("Try it now — no wallet needed");
    expect(todo("cover")).toContain("Try it now — no wallet needed");
    expect(read("src/components/ReplayView.tsx")).toContain("Try a liquidated trader");
    expect(todo("replay")).toContain("Try a liquidated trader");
    expect(read("src/components/StatsView.tsx")).toContain("Check one pool end to end");
    expect(todo("stats")).toContain("Check one pool end to end");
    expect(read("src/lib/replay/copy.ts")).toContain("Modelled, not a quote.");
    expect(read("src/components/EarnYieldPanel.tsx")).toContain("Token boost: not live.");
  });

  it("the paused cover stop says the safety system is working and offers something to do", () => {
    expect(guide.JUDGE_COVER_PAUSED).toMatch(/paused right now by the safety system/);
    expect(guide.JUDGE_COVER_PAUSED).toMatch(/about 20 minutes/);
    expect(guide.JUDGES_PAUSE_NOTE).toMatch(/safety system working/);
    expect(guide.JUDGES_PAUSE_NOTE).toContain("settle as usual");
  });
});

describe("the cover stop reads the keeper's pause (GUIDE_AND_TOUR_SPEC §5, dev note a)", () => {
  const asset = (regime: "NORMAL" | "ELEVATED" | "CRISIS" | null) => ({
    sigmaEff: 0.85,
    realizedSigma: null,
    crisis: null,
    regime,
    regimeReason: regime === "CRISIS" ? "moved 1.6% in 5 min" : null,
    feedAgeSecs: 1,
  });
  const keeper = (sol: "NORMAL" | "ELEVATED" | "CRISIS" | null, btc: "NORMAL" | "CRISIS" = "NORMAL") =>
    ({ risk: { SOL: asset(sol), BTC: asset(btc), ETH: asset("NORMAL") } }) as unknown as KeeperState;

  it("is paused only while SOL (the demo position's asset) is in CRISIS", () => {
    expect(judgeCoverPaused(keeper("CRISIS"), false)).toBe(true);
    expect(judgeCoverPaused(keeper("NORMAL", "CRISIS"), false)).toBe(false);
    expect(judgeCoverPaused(keeper("ELEVATED"), false)).toBe(false);
    expect(judgeCoverPaused(keeper(null), false)).toBe(false);
  });

  it("an unread or unreachable keeper is not a pause: the plain step shows, the note below covers it", () => {
    expect(judgeCoverPaused(undefined, false)).toBe(false);
    expect(judgeCoverPaused(null, true)).toBe(false);
    expect(judgeCoverPaused(keeper("CRISIS"), true)).toBe(false);
  });
});

describe("guide copy rules (GUIDE_AND_TOUR_SPEC §4)", () => {
  it("no banned claims, and no token copy beyond the two allowed lines", () => {
    const text = allCopy();
    expect(text).not.toMatch(guide.BANNED_COPY);
    const tokenLines = text.split(/(?<=[.!?”])\s+/).filter((s) => /token/i.test(s));
    for (const line of tokenLines) expect(["“Token boost: not live.”"], line).toContain(line);
  });

  it("says parametric and test money only", () => {
    const text = allCopy();
    expect(text).toMatch(/parametric/);
    expect(text).toMatch(/test money only, no real money/);
  });
});

describe("M1: the roadmap note", () => {
  it("is the exact line, said once, on /guide only", () => {
    expect(guide.ROADMAP_LINE).toBe("Multi-venue next: Drift, Jupiter Perps, Hyperliquid.");
    expect(read("src/app/guide/page.tsx")).toContain("{ROADMAP_LINE}");
    expect(read("src/app/page.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
    expect(read("src/components/Hero.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
    expect(read("src/components/TopBar.tsx")).not.toMatch(/Hyperliquid|Multi-venue/);
  });
});

describe("links into the guide", () => {
  it("Home's hero links the judge path, in the button row", () => {
    const html = renderToStaticMarkup(createElement(Hero));
    expect(html).toMatch(/<a[^>]*href="\/guide#judges"[^>]*>Judges: 60-second tour →<\/a>/);
  });

  it("the footer links GUIDE and the judge path", () => {
    const html = renderToStaticMarkup(createElement(Footer));
    expect(html).toMatch(/<a[^>]*href="\/guide"[^>]*>GUIDE<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/guide#judges"[^>]*>JUDGING\? START HERE<\/a>/);
  });
});

describe("the branded 404 (MASTER_DEV_HANDOFF D6)", () => {
  it("links Get Covered, Earn Yield, Safety, Replay and Guide, each to a real page", () => {
    const src = read("src/app/not-found.tsx");
    const links = [...src.matchAll(/\{ href: "([^"]+)", label: "([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ["/", "Get Covered"],
      ["/earn", "Earn Yield"],
      ["/safety", "Safety"],
      ["/replay", "Replay"],
      ["/guide", "Guide"],
    ]);
    for (const [href] of links) expect(pageExists(href), href).toBe(true);
  });
});
