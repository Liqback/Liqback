import { expect, test, type Page } from "@playwright/test";
import { DECLUTTER_V2 } from "../src/lib/config";
import { CTA, infoTip, openFold, ORANGE, SETTLEMENT_LINE, shot, trackPageErrors } from "./helpers";

/**
 * P0-3 (DEV_POLISH_ROUND): the "Risk rules" panel, the circuit-breaker banner (FINAL_SWEEP J2) and the
 * parametric line on Get Covered. Nothing here buys cover, so no wallet is funded: the gas top-up and the devnet
 * faucet are blocked at the browser's edge for the whole spec.
 *
 * The panel is checked against what the keeper itself answers: a field the keeper reports shows its
 * value, a field it does not report (an older keeper) shows "unavailable", never a made-up zero.
 */

const PARAMETRIC_LINE = "Liqback pays on a price touch (parametric), not on your account's liquidation event.";
/** The same fact as the trigger sentence's info tap says it (DECLUTTER_SPEC §4.2). */
const PARAMETRIC_SHORT = "Liqback pays when price touches the line. It does not check your account or your liquidation.";
const BANNER_TITLE = "Circuit breaker on — Liqback's safety system is working";
const RED = ["rgb(220, 38, 38)", "rgb(248, 113, 113)"];
const CRISIS_REASON = "A SOL price feed moved 3.1% within 5 minutes.";
const SYMS = ["SOL", "BTC", "ETH"] as const;

type Json = Record<string, unknown>;

async function blockFunding(page: Page) {
  await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
  await page.route("https://pm-amm-devnet.vercel.app/api/faucet**", (route) => route.abort());
}

/** Pass `/api/keeper/state` through, optionally edited; returns the last body the page was given. */
async function keeperState(page: Page, edit?: (body: Json) => Json): Promise<() => Json | null> {
  let last: Json | null = null;
  await page.route("**/api/keeper/state", async (route) => {
    const res = await route.fetch();
    const body = (await res.json().catch(() => null)) as Json | null;
    if (!res.ok() || !body) return route.fulfill({ response: res });
    last = edit ? edit(body) : body;
    return route.fulfill({ response: res, json: last });
  });
  return () => last;
}

const panel = (page: Page) => page.locator("[data-part='risk-rules']");
const row = (page: Page, key: string) => panel(page).locator(`[data-risk='${key}'] dd`);
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

test.describe("risk rules (P0-3)", () => {
  test.beforeEach(async ({ page }) => {
    await blockFunding(page);
  });

  test("the panel shows the keeper's live numbers, and unavailable for anything it does not report", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const last = await keeperState(page);
    await page.goto("/");
    await expect(panel(page)).toBeVisible();
    // DECLUTTER_SPEC RR1: the panel is a row, "Safety rules (8) · max payout …"; its numbers and rules are inside.
    await openFold(panel(page));
    await expect.poll(() => last() != null, { timeout: 30_000, message: "the keeper state was read" }).toBe(true);
    await expect(row(page, "max-payout")).not.toHaveText("reading…", { timeout: 15_000 });
    const s = last()!;

    await expect(row(page, "max-payout")).toHaveText(`${usd(Number(s.maxPayoutUsdc))} per cover`);
    // D5: both seeds, from the keeper's own config.
    const standing = typeof s.standingSeedUsdc === "number" ? `${usd(s.standingSeedUsdc)} per standing pool` : "standing pool unavailable";
    await expect(row(page, "seed")).toHaveText(typeof s.seedUsdc === "number" ? `${usd(s.seedUsdc)} per visitor pool · ${standing}` : "unavailable");
    if (!("utilization" in s)) await expect(row(page, "utilization")).toHaveText("unavailable");
    else if (s.utilization == null) await expect(row(page, "utilization")).toHaveText("not measured");
    else await expect(row(page, "utilization")).toHaveText(/^\d+\.\d% of the seed cap \(\$[\d,]+ of \$[\d,]+\)$/);
    if (!("haltReason" in s)) await expect(row(page, "pause")).toHaveText("unavailable");
    else await expect(row(page, "pause")).not.toHaveText("unavailable");

    const risk = (s.risk ?? {}) as Record<string, Json | undefined>;
    const reported = SYMS.filter((sym) => risk[sym] != null && "regime" in risk[sym]!);
    if (reported.length === 0) await expect(row(page, "regime")).toHaveText("unavailable");
    else {
      // One chip per asset; a regime the keeper did not measure says so.
      for (const sym of SYMS) {
        await expect(panel(page).locator(`[data-regime='${sym}']`)).toHaveText(
          new RegExp(`^${sym} (● Open|◆ Open · 24h cover paused|■ Paused( · .+)?|○ not measured|○ unavailable)$`),
        );
      }
    }
    await expect(panel(page)).toContainText("No sale on a price older than 10 s; older than 30 s, the asset is in CRISIS and sells nothing until the price is fresh.");
    await expect(panel(page)).toContainText("in the last minute before it ends");
    await shot(page, info, "risk-rules-panel");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a failed keeper read shows unavailable, never a zero", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.route("**/api/keeper/state", (route) => route.fulfill({ status: 502, json: { ok: false, error: "keeper unreachable" } }));
    await page.goto("/");
    await expect(panel(page)).toBeVisible();
    // DECLUTTER_SPEC RR1: the panel is a row, "Safety rules (8) · max payout …"; its numbers and rules are inside.
    await openFold(panel(page));
    for (const key of ["max-payout", "seed", "utilization", "regime", "pause"]) {
      await expect(row(page, key)).toHaveText("unavailable", { timeout: 20_000 });
    }
    await expect(page.locator("[data-part='crisis-banner']")).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("CRISIS on an asset: the calm circuit-breaker banner, the paused chip, and no sale on that asset", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const haltReason = `New SOL cover is paused (market volatility): ${CRISIS_REASON} Covers already bought keep tracking and settle as usual.`;
    await keeperState(page, (body) => {
      const risk = (body.risk ?? {}) as Record<string, Json>;
      const sol = risk.SOL ?? { sigmaEff: 0.85, realizedSigma: null, crisis: null };
      // SOL alone: whatever the live market does to BTC and ETH, they read calm here.
      const calm = Object.fromEntries(
        SYMS.filter((s) => s !== "SOL").map((s) => [s, { ...((risk[s] as Json | undefined) ?? {}), regime: "NORMAL", regimeReason: null, crisis: null }]),
      );
      // An older keeper's shape: no crisis record (the banner shows its reason) and no sandbox during a circuit breaker.
      return {
        ...body,
        regime: "CRISIS",
        haltReason,
        demoInCrisis: false,
        crisis: { SOL: null, BTC: null, ETH: null },
        risk: { ...risk, ...calm, SOL: { ...sol, regime: "CRISIS", regimeReason: CRISIS_REASON, feedAgeSecs: 1 } },
      };
    });
    await page.goto("/");

    const banner = page.locator("[data-part='crisis-banner']");
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toContainText(BANNER_TITLE);
    // A phone opens it as two lines and a Details button.
    const details = banner.getByRole("button", { name: "Details" });
    if (await details.isVisible()) {
      await expect(banner.locator("[data-part='crisis-summary']")).toHaveText("New cover on SOL is paused. Details");
      await details.click();
    }
    const body = banner.locator("[data-part='crisis-body']");
    await expect(body).toHaveText(
      `SOL: ${CRISIS_REASON} The keeper paused new cover on SOL, so nobody can buy cover at a stale price. Covers already bought keep tracking and settle as usual. New cover on BTC and ETH is on sale as usual. New cover resumes after 20 calm minutes.`,
    );
    await expect(banner.locator("[data-regime='SOL']")).toHaveText("SOL ■ Paused");
    await expect(banner.locator("[data-regime='BTC']")).toHaveText("BTC ● Open");
    // No sandbox button: this keeper's sandbox pauses with live cover.
    await expect(banner.locator("[data-part='crisis-sandbox']")).toHaveCount(0);
    await expect(banner.getByRole("link", { name: "See what happened", exact: true })).toHaveAttribute("href", "/safety#crisis-log");
    // Calm: an orange rule, and nothing in it red.
    expect(await banner.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(ORANGE);
    const colors = await banner.evaluate((el) => [el, ...el.querySelectorAll("*")].map((n) => getComputedStyle(n).color));
    for (const c of colors) expect(RED, "nothing in the banner is red").not.toContain(c);

    // A pause is on, so the safety rules row is open already; the call says so and opens it if it were not.
    await openFold(panel(page));
    await expect(panel(page).locator("[data-regime='SOL']")).toHaveText("SOL ■ Paused");
    await expect(row(page, "pause")).toHaveText(
      "Circuit breaker on SOL: new cover there is paused while the market moves too fast. Covers already bought keep tracking and settle as usual.",
    );

    // The SOL instrument's quote card says why it sells nothing.
    await page.getByRole("button", { name: CTA }).click();
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
    await expect(page.locator("#cover-quote").getByText(/^New SOL cover is paused \(market volatility\)/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("You pay")).toHaveCount(0);
    // J3's fallback: the sandbox pauses with live cover here, so the card plays a recorded devnet cycle instead.
    await expect(page.locator("#cover-quote [data-part='preview-label']")).toHaveText("Recorded devnet cycle · not a live trade");
    await shot(page, info, "risk-rules-crisis");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("the parametric line is one tap from the trigger sentence, and the simulated preset says no margin check is run on it", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("button", { name: CTA }).click();
    const instrument = page.locator("#instrument");
    await expect(instrument.getByRole("heading", { name: "25x Long SOL" })).toBeVisible();
    const line = page.locator("[data-part='parametric-line']");
    const exempt = page.locator("[data-part='margin-exempt']");
    if (!DECLUTTER_V2) {
      // The old layout: both on the card's face, by Activate.
      await expect(line).toBeVisible();
      await expect(line).toContainText(PARAMETRIC_LINE);
      await expect(exempt).toHaveText("Simulated · demo · no margin check");
      expect(errors, "uncaught page errors").toEqual([]);
      return;
    }
    // DECLUTTER_SPEC R10, §4.2: the line is in the info tap beside "Pays if SOL touches …", with the settlement
    // line; closed, neither is on the page.
    await expect(page.getByText("You pay")).toBeVisible({ timeout: 90_000 });
    await expect(line).toHaveCount(0);
    const trigger = infoTip(page, "tip-trigger");
    await expect(trigger.key).toHaveAccessibleName("More about when this cover pays");
    await expect(trigger.key).toHaveAttribute("aria-expanded", "false");
    await trigger.key.click();
    await expect(trigger.key).toHaveAttribute("aria-expanded", "true");
    await expect(line).toBeVisible();
    await expect(line).toHaveText(PARAMETRIC_SHORT);
    await expect(trigger.panel).toContainText(SETTLEMENT_LINE);
    // Esc closes it and the key keeps the focus.
    await page.keyboard.press("Escape");
    await expect(trigger.panel).toHaveCount(0);
    await expect(trigger.key).toBeFocused();
    // "No margin check" is said where "Simulated" is: the tap beside the position's one label.
    await expect(exempt).toHaveCount(0);
    const simulated = infoTip(page, "tip-simulated");
    await simulated.key.click();
    await expect(simulated.panel).toContainText("A made-up 25x long, priced against the live SOL price, with test money. Nothing real is at risk.");
    await expect(exempt).toHaveText("No margin check is run on it.");
    // A tap outside closes it.
    await instrument.getByRole("heading", { name: "25x Long SOL" }).click();
    await expect(simulated.panel).toHaveCount(0);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});
