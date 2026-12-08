import fs from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { expect, test as setup } from "@playwright/test";
import { topUpTestSol } from "../scripts/lib/return-funds";
import { LIVE_KEEPER, TEST_KEEPER_MIN_BOOK_USDC, TEST_KEEPER_MIN_SOL, testKeeper } from "../scripts/lib/test-keeper";
import { VOL_WARMUP_SECS } from "../src/lib/risk/config";
import { BURNER_STATE } from "./paths";
import { waitForFundedWallet } from "./helpers";

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";

const keypairFrom = (raw: string): Keypair => {
  const s = raw.trim();
  return Keypair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s) as number[]) : bs58.decode(s));
};

/** The saved test burner, if an earlier run created one. */
function savedBurner(): Keypair | null {
  if (!fs.existsSync(BURNER_STATE)) return null;
  const state = JSON.parse(fs.readFileSync(BURNER_STATE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const secret = state.origins.flatMap((o) => o.localStorage).find((e) => e.name === "airbag")?.value;
  return secret ? keypairFrom(secret) : null;
}

/**
 * One real devnet burner for the whole run. First run: the app creates the
 * keypair in the browser and the official Predict faucet funds it. Later runs
 * reuse the same wallet from `.data/e2e/burner.json` (git-ignored), so a faucet
 * rate limit cannot block the suite while the wallet still holds mUSDC.
 *
 * The keeper is the test keeper (scripts/lib/test-keeper.ts), never the live one:
 * the run stops here, before a pool or a fee grant, if the build answers with any
 * other keeper, if the test keeper is short of devnet SOL, or if its house book has too little capacity
 * for the suite's caps.
 *
 * The reused wallet opens a token account for every pool it trades, which eats
 * its fee SOL over many runs; it is topped up from the test keeper before the run.
 */
setup.use({ storageState: fs.existsSync(BURNER_STATE) ? BURNER_STATE : { cookies: [], origins: [] } });
// The keeper check first; nothing after it runs when it fails.
setup.describe.configure({ mode: "serial" });

setup("the build runs the test keeper, never the live one, and it can pay for the run", async ({ request }) => {
  setup.setTimeout(120_000);
  const keeper = testKeeper();
  expect(keeper, "the test keeper's key (playwright.config.ts makes it)").not.toBeNull();
  const want = keeper!.publicKey.toBase58();
  expect(want).not.toBe(LIVE_KEEPER);
  let answered: string | null = null;
  let state: { keeper?: string | null; maxPayoutUsdc?: number } | null = null;
  // The first state read ticks the in-process keeper, which reads chain: give it a few tries.
  for (let i = 0; i < 10 && !answered; i++) {
    const res = await request.get("/api/keeper/state", { timeout: 60_000 });
    if (res.ok()) {
      state = (await res.json()) as { keeper?: string | null; maxPayoutUsdc?: number };
      answered = state.keeper ?? null;
    }
    if (!answered) await new Promise((r) => setTimeout(r, 3000));
  }
  expect(answered, "the build's keeper (GET /api/keeper/state)").toBe(want);
  const sol = (await new Connection(RPC, "confirmed").getBalance(keeper!.publicKey, "confirmed")) / LAMPORTS_PER_SOL;
  setup.info().annotations.push({ type: "test keeper", description: `${want} · ${sol.toFixed(4)} SOL` });
  console.log(`    test keeper ${want}: ${sol.toFixed(4)} devnet SOL`);
  expect(
    sol,
    `the test keeper ${want} holds ${sol.toFixed(4)} devnet SOL; a run needs ${TEST_KEEPER_MIN_SOL} (its 1 SOL reserve plus the pools and fee grants a run opens). ` +
      "Fund it from a devnet faucet (faucet.solana.com); never from the live keeper.",
  ).toBeGreaterThanOrEqual(TEST_KEEPER_MIN_SOL);

  // Every cap is taken of the house book's capacity (keeper/yield). A book that started before the test
  // keeper had mUSDC holds none until its next close, and then no quote prices (Dec 6, 14:12 CST run:
  // every buy test timed out on "Pricing on pm-AMM…").
  const book = await request.get("/api/yield/state", { timeout: 60_000 });
  const y = book.ok() ? ((await book.json()) as { capacity?: { capacityUsdc?: number }; pendingTopUpsUsdc?: number; nextCloseTs?: number }) : null;
  const capacity = y?.capacity?.capacityUsdc ?? null;
  const payout = state?.maxPayoutUsdc ?? 0;
  const bookLine = capacity == null ? `unavailable (HTTP ${book.status()})` : `${capacity} mUSDC capacity, ${y?.pendingTopUpsUsdc ?? 0} mUSDC of top-ups pending`;
  console.log(`    test keeper house book: ${bookLine} · max payout $${payout} per cover`);
  if (capacity != null) {
    const next = y?.nextCloseTs ? new Date(y.nextCloseTs * 1000).toISOString() : "the next 00:00 UTC";
    expect(
      capacity,
      `the test keeper's house book has ${capacity} mUSDC of capacity; the suite needs ${TEST_KEEPER_MIN_BOOK_USDC} (full caps). ` +
        `Its pending top-ups (${y?.pendingTopUpsUsdc ?? 0} mUSDC) join it at the next close, ${next}. To book them now, stop this run ` +
        "and run `npm run test-keeper:close`, then start the suite again. Fund it with mUSDC from Predict's faucet, never from the live keeper without the owner's yes.",
    ).toBeGreaterThanOrEqual(TEST_KEEPER_MIN_BOOK_USDC);
  }
  expect(payout, `the test keeper pays at most $${payout} per cover, so no quote can price (house book: ${bookLine})`).toBeGreaterThan(0);
});

setup("a funded devnet burner wallet exists", async ({ page }) => {
  setup.setTimeout(200_000);
  const burner = savedBurner();
  const keeper = testKeeper();
  if (burner && keeper) {
    const r = await topUpTestSol({
      connection: new Connection(RPC, "confirmed"),
      from: keeper,
      to: burner.publicKey,
      minSol: 0.03,
      targetSol: 0.08,
    });
    setup.info().annotations.push({ type: "fee SOL", description: `${r.note}${r.sig ? ` · +${r.sentSol.toFixed(4)} SOL · ${r.sig}` : ""}` });
    console.log(`    test wallet fee SOL: ${r.note}${r.sig ? `, sent ${r.sentSol.toFixed(4)} SOL` : ""}`);
  }
  await page.goto("/");
  // Funding is lazy (FINAL_SWEEP P2-3): a first run's new wallet is funded on the first tap, as a
  // visitor's is. The saved wallet already holds mUSDC, so for it this tap asks nobody for anything.
  await page.getByRole("button", { name: /Try it now/ }).click();
  const balance = await waitForFundedWallet(page);
  fs.mkdirSync(path.dirname(BURNER_STATE), { recursive: true });
  await page.context().storageState({ path: BURNER_STATE });
  setup.info().annotations.push({ type: "burner", description: `${balance.toFixed(2)} mUSDC` });
});

/**
 * Every run starts a fresh test keeper, and a fresh keeper has no prices: until realized volatility is
 * measured again (about VOL_WARMUP_SECS of prices) each asset's regime is "not measured" and no live cover
 * is sold (src/lib/risk/regime.ts `unmeasuredRefusal`; the sandbox sells). The guard is the one that ships,
 * so the run waits for it: /state is read every 5 s, and each read ticks the in-process keeper, which
 * records the prices. Last in the setup, so the wait overlaps the burner's funding.
 */
setup("the test keeper has measured every asset's volatility (no live cover is sold before that)", async ({ request }) => {
  const limitSecs = VOL_WARMUP_SECS + 240;
  setup.setTimeout((limitSecs + 60) * 1000);
  type Risk = { regime?: string | null; measuringUntil?: number | null };
  const started = Date.now();
  let waiting: string[] = ["SOL", "BTC", "ETH"];
  for (;;) {
    const res = await request.get("/api/keeper/state", { timeout: 60_000 });
    const risk = res.ok() ? (((await res.json()) as { risk?: Record<string, Risk> }).risk ?? null) : null;
    if (risk) waiting = waiting.filter((s) => risk[s]?.regime == null || risk[s]?.measuringUntil != null);
    if (waiting.length === 0 || Date.now() - started > limitSecs * 1000) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  const waited = Math.round((Date.now() - started) / 1000);
  setup.info().annotations.push({ type: "volatility measured", description: waiting.length ? `still measuring ${waiting.join(", ")}` : `after ${waited} s` });
  console.log(`    test keeper volatility: ${waiting.length ? `still measuring ${waiting.join(", ")} after ${waited} s` : `measured on every asset after ${waited} s`}`);
  expect(waiting, `volatility still not measured after ${waited} s (a run needs live prices from Phoenix)`).toEqual([]);
});
