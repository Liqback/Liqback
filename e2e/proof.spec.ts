import fs from "node:fs";
import path from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { expectNoHorizontalOverflow, SOLSCAN_DEVNET_TX, trackPageErrors } from "./helpers";

/**
 * Session 4: the judge-facing /proof page and the /stats traction split, at 1440×900 and 390×844.
 * Read-only, like stats.spec.ts: nothing here buys, opens a pool, asks a faucet or asks for gas, and
 * no request is blocked or faked, so every figure is checked against the answer the page itself drew
 * from. The spec only watches for a funding call and fails if one was made.
 */

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
const SOLSCAN_DEVNET_ACCOUNT = /^https:\/\/solscan\.io\/account\/[1-9A-HJ-NP-Za-km-z]{32,44}\?cluster=devnet$/;
const SOLSCAN_DEVNET = new RegExp(`${SOLSCAN_DEVNET_TX.source}|${SOLSCAN_DEVNET_ACCOUNT.source}`);

interface StatsAnswer {
  ok: boolean;
  pools: { created: number; settled: number; settledYes: number; settledNo: number; open: number; lagSamples: number };
  traction: { wallets: number; payoutsClaimedUsd: number; underwriters: number };
  excluded: { trades: number; byReason: Record<"not-user" | "unknown-pool" | "demo" | "over-insured", number> };
  pmAmm: { swaps: number; volumeUsd: number; feesUsd: number; allSwaps: number; allVolumeUsd: number; allFeesUsd: number };
  lists: { claims: { total: number } };
  proof: { pda: string; demo: boolean; create: string | null; touch: string | null; resolve: string | null; claim: string | null } | null;
}
interface SafetyAnswer {
  ok: boolean;
  badge: string;
  pools: { status: "backed" | "dust" | "underfunded" | "unknown" }[];
  keeper: { sol: number | null; usdc: number | null };
}

const n0 = (v: number) => v.toLocaleString("en-US");
const usd2 = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function save(page: Page, info: TestInfo, name: string) {
  const dir = path.resolve(__dirname, "..", "artifacts", "screenshots");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}-${info.project.name}.png`);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(150);
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  info.annotations.push({ type: "screenshot", description: file });
}

/** Text nodes inside `root` that are nothing but a dash: the "—" a missing number must never show as. */
async function bareDashes(root: Locator): Promise<string[]> {
  return root.evaluateAll((els) => {
    const out: string[] = [];
    for (const el of els) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = (n.textContent ?? "").trim();
        if (/^[—–-]$/.test(t)) out.push(`${(n.parentElement?.getAttribute("data-part") ?? n.parentElement?.tagName ?? "?").toLowerCase()}: "${t}"`);
      }
    }
    return out;
  });
}

/** Watches (never blocks) the page's requests: any call that would fund a wallet, and any 5xx answer. */
function watch(page: Page) {
  const funding: string[] = [];
  const failed: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/cover/faucet" || u.pathname === "/api/cover/gas" || /\/api\/faucet$/.test(u.pathname)) funding.push(`${r.method()} ${r.url()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) failed.push(`${r.status()} ${r.url()}`);
  });
  return { funding, failed };
}

/** Every 200 answer of one site API path, as the page received them (it polls, so there can be several). */
function answers<T>(page: Page, pathname: string): T[] {
  const out: T[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname !== pathname || r.status() !== 200) return;
    void r
      .json()
      .then((b) => out.push(b as T))
      .catch(() => undefined);
  });
  return out;
}

test.describe("Session 4: /proof and the /stats traction split", () => {
  test("/proof: live figures with their source and time, simulated results apart, devnet links", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const seen = watch(page);
    const phone = info.project.name === "mobile";
    const statsAnswers = answers<StatsAnswer>(page, "/api/stats");
    const safetyAnswers = answers<SafetyAnswer>(page, "/api/safety");

    const firstStats = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/stats" && r.status() === 200, { timeout: 60_000 });
    const firstSafety = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/safety" && r.status() === 200, { timeout: 60_000 });
    await page.goto("/proof");
    const view = page.locator("[data-part='proof-page']");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check it yourself.");
    await expect(page).toHaveTitle(/Proof/);

    // A cold load: one second in each figure is a number or a grey bar, never a bare dash.
    await page.waitForTimeout(1000);
    expect(await bareDashes(view), "bare dashes on /proof").toEqual([]);
    await firstStats;
    await firstSafety;
    const live = view.locator("[data-part='proof-live']");
    const sim = view.locator("[data-part='proof-simulated']");
    await expect(live.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    expect(await bareDashes(view)).toEqual([]);
    // While the keeper is up its own counts are numbers (0 is a number), never "unavailable".
    for (const id of ["created", "settled", "lag", "swaps-all", "swaps-outside", "pools-paid", "claimed-outside"]) {
      await expect(live.locator(`[data-fig='${id}'] [data-part='proof-value']`), id).not.toHaveText("unavailable");
    }

    const value = (id: string) => live.locator(`[data-fig='${id}'] [data-part='proof-value']`);
    const text = async (id: string) => (await value(id).innerText()).trim();
    /** The figure equals what one of the answers the page received gives (it may have polled again). */
    const fromStats = async (id: string, pick: (s: StatsAnswer) => string) => expect(statsAnswers.map(pick), id).toContain(await text(id));
    const fromSafety = async (id: string, pick: (s: SafetyAnswer) => string) => expect(safetyAnswers.map(pick), id).toContain(await text(id));
    expect(statsAnswers.length, "the page read /api/stats").toBeGreaterThan(0);
    expect(safetyAnswers.length, "the page read /api/safety").toBeGreaterThan(0);

    // Markets created and settled, and settle lag.
    await fromStats("created", (s) => n0(s.pools.created));
    await fromStats("settled", (s) => n0(s.pools.settled));
    expect(await text("lag")).toMatch(/^(\d+(\.\d)? (s|min|h)|none yet)$/);
    // Swaps and payouts: all wallets, outside wallets (all minus ours), pools that paid, outside wallets' claims.
    await fromStats("swaps-all", (s) => n0(s.pmAmm.allSwaps));
    await fromStats("swaps-outside", (s) => n0(s.pmAmm.allSwaps - s.excluded.byReason["not-user"]));
    await fromStats("pools-paid", (s) => n0(s.pools.settledYes));
    await fromStats("claimed-outside", (s) => usd2(s.traction.payoutsClaimedUsd));
    expect(Number((await text("swaps-outside")).replace(/,/g, ""))).toBeLessThanOrEqual(Number((await text("swaps-all")).replace(/,/g, "")));
    // Keeper balance and runway.
    await fromSafety("keeper-sol", (s) => (s.keeper.sol == null ? "unavailable" : s.keeper.sol.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })));
    await fromSafety("keeper-usdc", (s) => (s.keeper.usdc == null ? "unavailable" : usd2(s.keeper.usdc)));
    expect(await text("runway")).toMatch(/SOL reserve|no SOL spent|measuring|unavailable/);
    // Solvency now: the ledger's own count of underfunded pools, whatever it is.
    const underfunded = (s: SafetyAnswer) => {
      const unread = s.pools.filter((p) => p.status === "unknown").length;
      const short = s.pools.filter((p) => p.status === "underfunded").length;
      if (s.badge === "UNKNOWN" && unread === 0) return "unavailable";
      return unread ? `${short} of the ${s.pools.length - unread} pools read` : String(short);
    };
    await fromSafety("underfunded-live", underfunded);
    await fromSafety("open-pools", (s) => (s.badge === "UNKNOWN" && !s.pools.some((p) => p.status === "unknown") ? "unavailable" : n0(s.pools.length)));

    // Every figure names the field it is read from; every live block says its source and time.
    const figs = live.locator("[data-part='proof-fig']");
    expect(await figs.count()).toBe(14);
    for (const f of await figs.all()) await expect(f.locator("[data-part='proof-field']")).not.toBeEmpty();
    for (const id of ["stats", "activity", "safety", "solvency"]) {
      const asOf = live.locator(`[data-asof='${id}']`);
      await expect(asOf).toContainText("Source:");
      // \s: the clock's space before AM/PM is a narrow no-break space in current browsers.
      await expect(asOf).toContainText(/as of \d{1,2}:\d{2}\s[AP]M\sC[SD]T,\s[A-Z][a-z]{2}\s\d{1,2}/);
    }

    // Live and simulated are separate, named blocks, and the simulated result is only in its own.
    await expect(live.locator("[data-part='proof-live-label']")).toHaveText("Live");
    await expect(sim.locator("[data-part='proof-sim-label']")).toHaveText("Simulated");
    await expect(sim.locator("[data-part='proof-sim-headline']")).toHaveText("0 underfunded pools, 0 losses beyond seed in 840 runs per rule set");
    await expect(sim).toContainText("Nothing in this block is read live.");
    await expect(sim.locator("[data-part='proof-sim-row']")).toHaveCount(2);
    // Which rules the figure is for: said under the headline, and neither row is called today's rules.
    await expect(sim.locator("[data-part='proof-sim-scope']")).toContainText("Not a test of the rules live today.");
    await expect(sim.locator("[data-part='proof-sim-live-today']")).toHaveText([/^No: /, /^No: /]);
    await expect(sim.locator("[data-part='proof-sim-bases']")).toHaveText(["SOL 0.85 · BTC 0.55 · ETH 0.65", "SOL 0.85 · BTC 0.75 · ETH 0.80"]);
    await expect(sim).not.toContainText("Live rules");
    await expect(sim.locator("[data-part='proof-sim-doc']")).toContainText("docs/WHY_LIQBACK_WORKS.md");
    await expect(live).not.toContainText("840");
    const liveBox = (await live.boundingBox())!;
    const simBox = (await sim.boundingBox())!;
    expect(simBox.y, "the simulated block starts after the live one ends").toBeGreaterThanOrEqual(liveBox.y + liveBox.height);

    // Explorer links: every Solscan link is devnet; the live pool's are transactions of real events.
    for (const h of await view.locator("a[href*='solscan.io']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) {
      expect(h, "a devnet Solscan link").toMatch(SOLSCAN_DEVNET);
    }
    const livePool = live.locator("[data-part='proof-live-pool']");
    const eventLinks = livePool.locator("[data-part='proof-event-link']");
    const steps = await eventLinks.evaluateAll((as) => as.map((a) => a.getAttribute("data-step")));
    for (const s of steps) expect(["open", "touch", "settle", "payout"]).toContain(s);
    const hrefs = await eventLinks.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    for (const h of hrefs) expect(h).toMatch(SOLSCAN_DEVNET_TX);
    for (const a of await eventLinks.all()) await expect(a).toHaveAttribute("target", "_blank");
    // A step without a transaction says so; the row never shows a link it does not have.
    const stepsShown = (await eventLinks.count()) + (await livePool.locator("[data-part='proof-event-missing']").count());
    expect([0, 4], "four steps, or no live pool in the keeper's window").toContain(stepsShown);
    // The live pool is never a demo pool.
    await expect(livePool.locator("[data-part='demo-tag']")).toHaveCount(0);
    if (!phone && hrefs.length) {
      const pool = ((await livePool.locator("a[href^='/cover/']").getAttribute("href")) ?? "").replace("/cover/", "");
      const connection = new Connection(RPC, "confirmed");
      for (const sig of hrefs.map((h) => h.split("/tx/")[1].split("?")[0])) {
        const tx = await connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        expect(tx, `${sig} exists on devnet`).not.toBeNull();
        expect(tx!.meta?.err ?? null, `${sig} succeeded`).toBeNull();
        const keys = tx!.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
        expect(keys, `${sig} touches pool ${pool}`).toContain(new PublicKey(pool).toBase58());
      }
    }
    // One pool end to end: the keeper's pick, with the demo label when it is a demo pool.
    const endToEnd = live.locator("[data-part='proof-end-to-end']");
    const latest = statsAnswers[statsAnswers.length - 1];
    if (latest.proof) {
      const have = [latest.proof.create, latest.proof.touch, latest.proof.resolve, latest.proof.claim].filter(Boolean).length;
      await expect(endToEnd.locator("[data-part='proof-link']")).toHaveCount(have);
      if (latest.proof.demo) await expect(endToEnd.locator("[data-part='demo-tag']")).toHaveText("SIMULATED · DEMO");
    } else {
      await expect(endToEnd).toContainText("No settled pool on record yet.");
    }

    // The page links the two pages it summarises, and the layout holds at this width.
    await expect(view.locator("[data-part='proof-stats-link']")).toHaveAttribute("href", "/stats");
    await expect(view.locator("[data-part='proof-safety-link']")).toHaveAttribute("href", "/safety");
    await expectNoHorizontalOverflow(page);
    const perRow = await live.locator("[data-part='proof-markets'] [data-part='proof-fig']").evaluateAll((els) => {
      const tops = els.map((el) => Math.round(el.getBoundingClientRect().top));
      return [...new Set(tops)].map((t) => tops.filter((x) => x === t).length);
    });
    expect(perRow, `market figures per row: ${perRow.join(" + ")}`).toEqual(phone ? [1, 1, 1] : [3]);
    await save(page, info, "proof");

    expect(seen.funding, "no faucet or gas call from /proof").toEqual([]);
    expect(seen.failed, "5xx responses").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });

  test("/proof is reachable from the footer and from /stats", async ({ page }) => {
    const seen = watch(page);
    await page.goto("/stats");
    const footerLink = page.locator("footer [data-part='proof-footer-link']");
    await footerLink.scrollIntoViewIfNeeded();
    await expect(footerLink).toHaveText("PROOF");
    await expect(footerLink).toHaveAttribute("href", "/proof");
    // Beside the stats and solvency links it joins.
    await expect(page.locator("footer [data-part='stats-footer-link']")).toBeVisible();
    await expect(page.locator("footer [data-part='safety-link']")).toBeVisible();
    await footerLink.click();
    await expect(page).toHaveURL(/\/proof$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check it yourself.");

    await page.goto("/stats");
    await page.locator("[data-part='proof-stats-link']").click();
    await expect(page).toHaveURL(/\/proof$/);
    await expectNoHorizontalOverflow(page);
    expect(seen.funding, "no faucet or gas call").toEqual([]);
  });

  test("/stats: outside wallets beside all pm-AMM activity, each figure labelled, the exclusion stated", async ({ page }, info) => {
    const errors = trackPageErrors(page);
    const seen = watch(page);
    const phone = info.project.name === "mobile";
    const statsAnswers = answers<StatsAnswer>(page, "/api/stats");
    const first = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/stats" && r.status() === 200, { timeout: 60_000 });
    await page.goto("/stats");
    await first;
    const view = page.locator("[data-part='stats-page']");
    const split = view.locator("[data-part='stats-split']");
    await split.scrollIntoViewIfNeeded();
    await expect(split.locator("[data-part='skeleton']")).toHaveCount(0, { timeout: 30_000 });
    expect(await bareDashes(split), "bare dashes in the split").toEqual([]);
    await expect(split.getByText("unavailable")).toHaveCount(0);

    // Two named blocks.
    const all = split.locator("[data-part='split-all']");
    const outside = split.locator("[data-part='split-outside']");
    await expect(all.getByRole("heading", { level: 3 })).toHaveText("All pm-AMM activity");
    await expect(outside.getByRole("heading", { level: 3 })).toHaveText("Outside wallets");

    // Each figure is the keeper's answer, or plain arithmetic on it. Zero shows as 0.
    const cell = async (id: string) => (await split.locator(`[data-split='${id}'] [data-part='split-value']`).innerText()).trim();
    const from = async (id: string, pick: (s: StatsAnswer) => string) => expect(statsAnswers.map(pick), id).toContain(await cell(id));
    await from("all-swaps", (s) => n0(s.pmAmm.allSwaps));
    await from("all-volume", (s) => usd2(s.pmAmm.allVolumeUsd));
    await from("all-fees", (s) => usd2(s.pmAmm.allFeesUsd));
    await from("outside-swaps", (s) => n0(s.pmAmm.allSwaps - s.excluded.byReason["not-user"]));
    await from("outside-live-volume", (s) => usd2(s.pmAmm.volumeUsd));
    await from("outside-live-fees", (s) => usd2(s.pmAmm.feesUsd));
    expect(await cell("outside-swaps")).toMatch(/^\d[\d,]*$/);
    const latest = statsAnswers[statsAnswers.length - 1];
    const by = latest.excluded.byReason;
    // Ours and outside are the whole, and the outside swaps are placed one by one.
    expect(by["not-user"] + by.demo + by["over-insured"] + by["unknown-pool"] + latest.pmAmm.swaps).toBe(latest.pmAmm.allSwaps);
    await expect(split.locator("[data-split='outside-swaps']")).toContainText(/\d[\d,]* on live pools · \d[\d,]* in demo pools · \d[\d,]* over the cover cap · \d[\d,]* in pools the keeper no longer lists/);
    await expect(split.locator("[data-part='split-ours']")).toContainText(/^Ours: \d[\d,]* of the \d[\d,]* swaps\./);

    // Every figure says what it counts.
    for (const [id, label] of [
      ["all-swaps", "Swaps, all wallets"],
      ["all-volume", "Swap volume, all wallets"],
      ["all-fees", "pm-AMM fees, all wallets"],
      ["outside-swaps", "Swaps by outside wallets, every pool"],
      ["outside-live-volume", "Their swap volume on live pools"],
      ["outside-live-fees", "pm-AMM fees they paid on live pools"],
    ] as const) {
      await expect(split.locator(`[data-split='${id}'] dt`), id).toHaveText(label);
    }
    // What is excluded, in one plain line.
    const rule = split.locator("[data-part='split-rule']");
    await expect(rule).toContainText("the keeper's own wallet");
    await expect(rule).toContainText("the test wallets derived from the keeper's key");
    await expect(rule).toContainText("the team and test wallets the operator lists by address");

    // The two wallet counts keep their names (D8).
    await expect(view.locator("[data-stat='wallets'] dt")).toHaveText("Unique cover buyers");
    await expect(view.locator("[data-stat='underwriters'] dt")).toHaveText("Underwriter wallets");

    // Side by side on a wide screen, one under the other on a phone; nothing wider than the screen.
    const a = (await all.boundingBox())!;
    const o = (await outside.boundingBox())!;
    if (phone) expect(o.y, "outside wallets under all activity").toBeGreaterThanOrEqual(a.y + a.height);
    else expect(Math.abs(o.y - a.y), "the two blocks share a row").toBeLessThan(2);
    await expectNoHorizontalOverflow(page);
    await save(page, info, "stats-split");

    expect(seen.funding, "no faucet or gas call from /stats").toEqual([]);
    expect(seen.failed, "5xx responses").toEqual([]);
    expect(errors, "uncaught page errors").toEqual([]);
  });
});
