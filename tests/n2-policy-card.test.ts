/**
 * DECLUTTER_SPEC N2, rank 8 (§3.3–3.4, G3): the policy card once cover is bought says one thing per moment
 * and offers one filled key, and only the wick key says "Simulate". The page is checked in a browser by the
 * armed flows of e2e/judge-path.spec.ts (expectArmedCard, expectPolicySteps).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECLUTTER_N2 } from "@/lib/config";
import { GUARDIAN_DEMO_KEY, keeperWatchLine, POLICY_STEPS, policySteps, WICK_TIP, WICK_TOOL_LABEL, WICK_TOOL_TITLE } from "@/lib/policy-face";
import type { PolicyStatus } from "@/lib/types";

const ROOT = join(__dirname, "..");
/** A source file on one line: the repo is checked out with CRLF, so nothing here matches a line break. */
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");

describe("§3.3: where a policy stands on Arm → Wick → Claim", () => {
  it("names the three moments in order", () => {
    expect(POLICY_STEPS).toEqual(["Arm", "Wick", "Claim"]);
  });

  it("armed waits on the wick; touched waits to be paid; claimed is done", () => {
    expect(policySteps("active", false)).toEqual(["done", "now", "next"]);
    expect(policySteps("triggered", true)).toEqual(["done", "done", "now"]);
    expect(policySteps("settling", true)).toEqual(["done", "done", "now"]);
    expect(policySteps("claimable", true)).toEqual(["done", "done", "now"]);
    expect(policySteps("claimed", true)).toEqual(["done", "done", "done"]);
  });

  it("a policy that ended without a wick is not on that path: no step row, so nothing says it was paid", () => {
    expect(policySteps("settling", false)).toBeNull();
    expect(policySteps("expired", false)).toBeNull();
    expect(policySteps("exited", false)).toBeNull();
  });

  it("at most one step is the current one, whatever the status", () => {
    const all: PolicyStatus[] = ["active", "triggered", "settling", "claimable", "claimed", "expired", "exited"];
    for (const status of all)
      for (const touched of [false, true]) {
        const steps = policySteps(status, touched);
        if (steps) expect(steps.filter((s) => s === "now").length).toBeLessThanOrEqual(1);
      }
  });
});

describe("§3.3: the armed card's words", () => {
  it("says what is watched, Pyth only when it is on, and that there is nothing to press", () => {
    expect(keeperWatchLine(false)).toBe("The keeper is watching Phoenix mark and oracle. Nothing to do for now.");
    expect(keeperWatchLine(true)).toBe("The keeper is watching Phoenix mark and oracle and Pyth. Nothing to do for now.");
  });

  it("the wick key has one label, and its info tap holds the key's own title and the two limits", () => {
    expect(WICK_TOOL_LABEL).toBe("Demo tool");
    expect(WICK_TOOL_TITLE).toBe("Records a simulated touch on this sandbox pool. Real pools resolve from recorded Phoenix prices only.");
    expect(WICK_TIP.body).toBe(WICK_TOOL_TITLE);
    expect(WICK_TIP.limits).toBe("Sandbox pools only. It cannot resolve a pool early: the claim still opens when the window ends.");
  });

  it("the card's sentence carries the payout and the strike, and the wick key sits among the policy's actions", () => {
    const card = read("src/components/CoverCard.tsx");
    const panel = card.slice(card.indexOf("function PolicyPanel("));
    // One sentence while armed: Pays {payout} if {symbol} touches {strike}.
    expect(panel).toMatch(/n2 && v\.status === "active" && \( <p [^>]*data-part="policy-line">\s*Pays/);
    expect(panel).toMatch(/data-part="policy-payout">\s*\{fmtUsd\(v\.payoutUsdc\)\}/);
    expect(panel).toMatch(/if \{policy\.symbol\} touches/);
    // The wick tool: after the actions block opens and before the cash-out panel, only on a sandbox pool that is armed.
    const actions = panel.indexOf('id="policy-actions"');
    const tool = panel.indexOf("<WickTool>{wickKey}</WickTool>");
    const cashOut = panel.indexOf("<CashOutPanel");
    expect(actions).toBeGreaterThan(-1);
    expect(tool).toBeGreaterThan(actions);
    expect(cashOut).toBeGreaterThan(tool);
    expect(panel).toContain("{n2 && canSimulate && <WickTool>{wickKey}</WickTool>}");
    const box = read("src/components/WickTool.tsx");
    expect(box).toContain('data-part="wick-tool"');
    expect(box).toContain('<span className="badge">{WICK_TOOL_LABEL}</span>');
    expect(box).toContain('<span data-part="wick-limits">{WICK_TIP.limits}</span>');
    expect(panel).toContain("{!n2 && canSimulate && (");
    expect(panel).toContain('const canSimulate = policy.demo && v.status === "active" && Boolean(keeper?.demoSimEnabled);');
    // One key, built once, with the title it always had; its words are unchanged.
    expect(panel.match(/onClick=\{onSimulate\}/g)).toHaveLength(1);
    expect(panel).toContain("title={WICK_TOOL_TITLE}");
    expect(panel).toContain("% Scam Wick`}");
  });

  it("every status still says its own name: the status labels are not touched", () => {
    const panel = read("src/components/CoverCard.tsx");
    // Finding 20: the triggered stamp keeps its words, the first part hidden on a phone; the rest as they were.
    expect(panel).toMatch(/\) : \(\s+STATUS_LABEL\[v\.status\]\s+\)\}/);
  });
});

describe("G3: only the wick key says Simulate", () => {
  it("Guardian's demo key adds a position", () => {
    expect(GUARDIAN_DEMO_KEY).toBe(DECLUTTER_N2 ? "Add a demo position" : "Simulate: open a 25x SOL long");
    const guardian = read("src/components/GuardianPanel.tsx");
    expect(guardian).toContain("{GUARDIAN_DEMO_KEY}");
    expect(guardian).not.toMatch(/>\s*Simulate/);
  });
});
