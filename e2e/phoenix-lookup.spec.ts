import { expect, test } from "@playwright/test";
import { PHOENIX_FIXTURE_AUTHORITY } from "./paths";
import { activate, expectNoHorizontalOverflow, openAdjust, pills, positionStat, shot, trackPageErrors, waitForFundedWallet } from "./helpers";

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
    const body = (await (await answered).json()) as {
      ok: boolean;
      positions?: { liqPrice: number | null; distanceToLiqPct: number | null; marginShared?: number; accountLeverage?: number }[];
    };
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
      await expect(instrument.locator("[data-part='simulated-label']")).toHaveCount(0);
      // The first row is selected and priced without a second tap.
      await expect(rows.first().getByRole("button")).toHaveAttribute("aria-pressed", "true");

      const first = positions[0];
      // Collateral shared with other positions is the account's, not this position's margin. The card
      // must not divide one perp by the whole account and call the result its leverage ("<0.1x").
      const heading = instrument.getByRole("heading", { level: 2 });
      const crossBadge = instrument.locator("[data-part='cross-margin']");
      if ((first.marginShared ?? 1) > 1) {
        await expect(heading).toHaveText(/^(Long|Short) (SOL|BTC|ETH)$/);
        await expect(crossBadge).toHaveText(first.accountLeverage != null ? /^Cross margin · account (<0\.1|\d+(\.\d)?)x$/ : "Cross margin");
        await expect(positionStat(page, "Position value")).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
        await expect(instrument.getByText("Margin", { exact: true })).toHaveCount(0);
        await expect(instrument.locator("[data-part='cross-note']")).toContainText(`is shared by ${first.marginShared} positions on this account`);
        await expect(rows.first()).toContainText(/^(Long|Short) (SOL|BTC|ETH)\s*position \$/);
      } else {
        await expect(heading).toHaveText(/^(<0\.1|\d+(\.\d)?)x (Long|Short) (SOL|BTC|ETH)$/);
        await expect(crossBadge).toHaveCount(0);
        await expect(positionStat(page, "Margin")).toHaveText(/^\$\d[\d,]*\.\d{2}$/);
      }
      info.annotations.push({
        type: "margin",
        description: (first.marginShared ?? 1) > 1 ? `shared by ${first.marginShared} positions, account ${first.accountLeverage?.toFixed(2) ?? "?"}x` : "own collateral",
      });
      const liqUsable = first.liqPrice != null && first.distanceToLiqPct != null && first.distanceToLiqPct > 0 && first.distanceToLiqPct <= 15;
      // The trigger and size choices sit behind Adjust (DECLUTTER_SPEC §1.1).
      await openAdjust(page);
      const liquidation = pills(page, "Cover trigger").getByRole("button", { name: "Liquidation" });
      const sizeLabel = page.locator("[data-part='cover-size-label']");
      if (liqUsable) {
        await expect(liquidation).toBeEnabled();
        // Liquidation cover on shared collateral is a share of this position's own loss on the way to
        // its liquidation price. The account's collateral is not this position's margin to replace.
        await liquidation.click();
        const shared = (first.marginShared ?? 1) > 1;
        await expect(sizeLabel).toHaveText(shared ? "Cover — share of this position's loss at liquidation" : "Cover — share of margin");
        if (shared) {
          await expect(page.getByText(/of margin$/)).toHaveCount(0);
          await expect(page.getByText(/eff\. leverage/)).toHaveCount(0);
        }
        info.annotations.push({ type: "liquidation cover", description: shared ? "exercised on shared collateral" : "exercised on own margin" });
      } else {
        info.annotations.push({ type: "liquidation cover", description: "not exercised: the fixture trader's first position has no liquidation price within 15%" });
        await expect(sizeLabel).toHaveText(/^Cover — share of the loss at [+−]\d%$/);
        // No usable liquidation line: liquidation cover is never offered, price-move cover is.
        await expect(liquidation).toBeDisabled();
        if (first.liqPrice == null) {
          // No liquidation price at all: the server cannot verify the position, so it sells no cover (P0-3, R-GAME-1).
          await expect(rows.first()).toContainText("no liq price · no cover");
          // The quote card's live line (the proof strip's Wick Tape stat is a live region too).
          await expect(page.locator("#cover-quote [aria-live='polite']").first()).toContainText(
            "Phoenix reports no liquidation price for this position, so Liqback cannot verify it and sells no cover for it.",
            { timeout: 60_000 },
          );
        } else await expect(rows.first()).toContainText("price-move cover");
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
      await expect(page.getByText("Read-only. Liqback never asks you to connect the wallet that holds your perp")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "phoenix-lookup");
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("cover bought on a Phoenix position comes back beside that position after a reload @desktop-only", async ({ page }, info) => {
    test.setTimeout(8 * 60_000);
    const errors = trackPageErrors(page);
    // What the fixture trader holds, and what cover on it costs, is mainnet's business. When there is
    // nothing to buy the run says so; it does not pretend the path was walked.
    const notExercised = (why: string) => {
      info.annotations.push({ type: "live policy reload", description: `not exercised: ${why}` });
      console.log(`    live policy reload: not exercised (${why})`);
    };
    await page.goto("/");
    await waitForFundedWallet(page);
    const source = pills(page, "Position source");
    await source.getByRole("button", { name: "Paste Phoenix wallet" }).click();
    await page.getByRole("textbox", { name: "Phoenix trader wallet address" }).fill(PHOENIX_FIXTURE_AUTHORITY);
    const answered = page.waitForResponse((r) => r.url().includes("/api/phoenix/position") && r.status() === 200, { timeout: 60_000 });
    await page.getByRole("button", { name: "Read" }).click();
    const body = (await (await answered).json()) as { ok: boolean; positions?: unknown[] };
    expect(body.ok, "live Phoenix read").toBe(true);

    const instrument = page.locator("#instrument");
    if ((body.positions ?? []).length === 0) {
      await expect(instrument.getByText(/^No open SOL, BTC or ETH perps on /)).toBeVisible();
      notExercised("the fixture trader has no open position");
      return;
    }
    await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible();

    // The smallest cover on the first position: shortest window, half the loss.
    await openAdjust(page);
    await pills(page, "Cover window").getByRole("button", { name: "5m Fast" }).click();
    await pills(page, "Cover size").getByRole("button", { name: "50%" }).click();
    const pay = page.getByText("You pay").locator("xpath=following-sibling::div[1]");
    const quoted = await expect(pay)
      .toHaveText(/^\$\d[\d,]*\.\d{2}$/, { timeout: 60_000 })
      .then(
        () => true,
        () => false,
      );
    if (!quoted) {
      notExercised("no quote was offered on the fixture trader's first position");
      return;
    }
    const premium = Number(((await pay.textContent()) ?? "").replace(/[$,]/g, ""));
    if (premium > 25) {
      notExercised(`the smallest cover costs $${premium.toFixed(2)}, more than a test should spend`);
      return;
    }

    const heading = instrument.getByRole("heading", { level: 2 });
    const title = ((await heading.textContent()) ?? "").trim();
    expect(title).toMatch(/(Long|Short) (SOL|BTC|ETH)$/);
    const entry = ((await positionStat(page, "Entry").textContent()) ?? "").trim();
    const coverTx = await activate(page);
    info.annotations.push({ type: "cover tx", description: `${coverTx} · ${title} · $${premium.toFixed(2)}` });

    // Armed: the card stays on the insured position and the source cannot be changed from under it.
    const expectInsuredPosition = async () => {
      await expect(page.getByText("LIQBACK ARMED", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(heading).toHaveText(title, { timeout: 30_000 });
      await expect(instrument.locator("[data-part='simulated-label']")).toHaveCount(0);
      await expect(positionStat(page, "Entry")).toHaveText(entry);
      for (const name of ["Demo position", "Paste Phoenix wallet"]) await expect(source.getByRole("button", { name })).toBeDisabled();
      await expect(source.getByRole("button", { name: "Paste Phoenix wallet" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("[data-part='source-locked']")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Phoenix trader wallet address" })).toHaveCount(0);
    };
    await expectInsuredPosition();
    await expect(instrument.getByText(/on-chain · mainnet read/i)).toBeVisible();

    // The reload: the page used to come back with this policy beside the simulated 25x Long SOL.
    await page.reload();
    await expectInsuredPosition();
    // Read from Phoenix again; or, had the trader closed it in these seconds, its record, labelled as one.
    const liveBadge = instrument.getByText(/on-chain · mainnet read/i);
    const recordBadge = instrument.locator("[data-part='position-recorded']");
    await expect(liveBadge.or(recordBadge)).toBeVisible({ timeout: 60_000 });
    // Until Phoenix has answered, the record is shown and nothing is said to be gone. Wait for the answer.
    const gone = page.locator("[data-part='position-note']").filter({ hasText: "Phoenix no longer lists this position" });
    await expect.poll(async () => (await liveBadge.count()) + (await gone.count()), { timeout: 90_000 }).toBeGreaterThan(0);
    info.annotations.push({ type: "after reload", description: (await liveBadge.count()) > 0 ? "live Phoenix read" : "receipt record (Phoenix no longer lists it)" });
    console.log(`    live policy reload: ${title}, $${premium.toFixed(2)} cover, ${(await liveBadge.count()) > 0 ? "live read after reload" : "record after reload"}`);

    await expectNoHorizontalOverflow(page);
    await shot(page, info, "phoenix-policy-reload");
    expect(errors, "uncaught page errors").toEqual([]);
  });
});
