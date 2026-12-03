import { expect, test } from "@playwright/test";
import { PHOENIX_FIXTURE_AUTHORITY } from "./paths";
import { expectNoHorizontalOverflow, pills, shot, trackPageErrors } from "./helpers";

const BAD_ADDRESS = "That is not a Solana wallet address. Paste the 32–44 character public key of the Phoenix trader.";

test.describe("live Phoenix wallet lookup", () => {
  test("garbage and wrong-length addresses are refused in the browser", async ({ page }) => {
    const errors = trackPageErrors(page);
    const lookups: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/phoenix/position")) lookups.push(r.url());
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Paste Phoenix wallet" }).click();
    const input = page.getByRole("textbox", { name: "Phoenix trader wallet address" });
    const read = page.getByRole("button", { name: "Read" });
    await expect(read).toBeDisabled(); // nothing typed

    for (const bad of [
      "not-an-address",
      "0x52908400098527886E0F7030069857D2E4169EE7", // an EVM address
      PHOENIX_FIXTURE_AUTHORITY.slice(0, 31), // base58, one byte short
      `${PHOENIX_FIXTURE_AUTHORITY}zz`, // too long
      "<script>alert(1)</script>",
    ]) {
      await input.fill(bad);
      await read.click();
      await expect(page.getByText(BAD_ADDRESS)).toBeVisible();
      await expect(page.locator("#instrument").getByRole("heading", { name: "No position selected" })).toBeVisible();
    }
    await input.fill("   ");
    await expect(read).toBeDisabled(); // whitespace only

    expect(lookups, "a malformed address must never reach the server").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("a real mainnet trader: honest rows, mainnet-read badge, reachable quote", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Paste Phoenix wallet" }).click();
    await page.getByRole("textbox", { name: "Phoenix trader wallet address" }).fill(PHOENIX_FIXTURE_AUTHORITY);
    const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/position") && r.status() === 200, { timeout: 60_000 });
    await page.getByRole("button", { name: "Read" }).click();
    const body = (await (await answered).json()) as { ok: boolean; positions?: { liqPrice: number | null; distanceToLiqPct: number | null }[] };
    expect(body.ok, "live Phoenix read").toBe(true);

    const instrument = page.locator("#instrument");
    const rows = instrument.getByRole("listitem");
    const positions = body.positions ?? [];
    if (positions.length === 0) {
      // The trader closed everything since the fixture was recorded: the app must say so plainly.
      await expect(instrument.getByText(/^No open SOL, BTC or ETH perps on /)).toBeVisible();
    } else {
      await expect(rows).toHaveCount(positions.length);
      await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible();
      await expect(instrument.getByText(/simulated · demo/i)).toHaveCount(0);
      // The first row is selected and priced without a second tap.
      await expect(rows.first().getByRole("button")).toHaveAttribute("aria-pressed", "true");

      const first = positions[0];
      const liqUsable = first.liqPrice != null && first.distanceToLiqPct != null && first.distanceToLiqPct > 0 && first.distanceToLiqPct <= 15;
      const liquidation = pills(page, "Cover trigger").getByRole("button", { name: "Liquidation" });
      if (liqUsable) {
        await expect(liquidation).toBeEnabled();
      } else {
        // No usable liquidation line: liquidation cover is never offered, price-move cover is.
        await expect(liquidation).toBeDisabled();
        await expect(rows.first()).toContainText("price-move cover");
        await expect(pills(page, "Cover trigger").getByRole("button", { pressed: true })).toHaveText(/^[+−]\d%$/);
      }
      // One-tap hedge path: a real quote or one specific, readable reason. Never NaN, never blank.
      const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
      const quoteArea = page.locator("[aria-live='polite']").first();
      await expect
        .poll(async () => ((await quoteArea.textContent()) ?? "").trim(), { timeout: 60_000 })
        .not.toMatch(/^(Finding a cover pool…|Pricing on pm-AMM…)?$/);
      await expect(quoteArea).not.toContainText(/NaN|undefined|Infinity/);
      if (await pay.isVisible()) await expect(pay).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      await expect(page.getByText("Read-only. Airbag never asks you to connect the wallet that holds your perp")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "phoenix-lookup");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});
