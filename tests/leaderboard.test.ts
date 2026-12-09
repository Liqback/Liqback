// /leaderboard (src/lib/stats/activity.ts `leaderboard`): it counts exactly the wallets and trades /stats counts
// for traction (keeper/stats.ts), and with no outside wallet it is an honest empty list.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeStats, markExcluded, type TractionRules } from "../keeper/stats";
import { activityFromState, leaderboard, notCountedSummary, slimMarket, type Activity } from "../src/lib/stats/activity";
import type { KeeperMarket, PolicyEvent } from "../src/lib/types";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const TEST_WALLET = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const FLY_LISTED = "5ttPdZ3Qm2t9yYdY3Ah4Xr8Zr7n1bLm2Q3w4e5r6vdAm";
const TRADER_A = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const TRADER_B = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const LIVE = "CZfatAuEmzvw4WChHZvQVyBhNcrcbToVw15bPLTiK9AX";
const LIVE_2 = "5GTZ3YfBkFgUZJMxjTXJ9CBaQ4pdtUkCnGqwR656gR3g";
const DEMO = "3fZofxPhUMFoM5sLB9EvjnNVgSoFkbaFP7fsuSVrbzec";
const GONE = "4QJb5zGkppQVJ4dLbLJwAWzXu1fY7csvmSR335tR3BRY";
const T0 = 1_796_400_000;
const sig = (n: number) => `${n}`.padStart(4, "1") + "S".repeat(84);

const market = (pda: string, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda,
  marketId: 1,
  name: `ABG:SOL:DN:50.0000:${T0}`,
  symbol: "SOL",
  dir: "DN",
  strike: 50,
  endTs: T0 + 3600,
  demo: false,
  createdAt: T0,
  createSig: sig(900),
  minPx: 51,
  maxPx: 52,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});
const touched = { price: 50, source: "phoenix-mark" as const, ts: T0 + 100, mark: 50, oracle: 50, min: 50, max: 52, simulated: false, memoSig: sig(950) };

let n = 0;
const ev = (kind: PolicyEvent["kind"], wallet: string, m: string, yes: number, usdc: number, ts = T0 + 10 + n): PolicyEvent => ({ sig: sig(++n), market: m, wallet, ts, kind, yes, usdc });

const markets: Record<string, KeeperMarket> = {
  [LIVE]: market(LIVE, { touch: touched, resolved: { side: "yes", sig: sig(960), ts: T0 + 3700 } }),
  [LIVE_2]: market(LIVE_2, { dir: "UP", symbol: "BTC", strike: 100_000 }),
  [DEMO]: market(DEMO, { demo: true, touch: { ...touched, simulated: true } }),
};
const EXCLUDE = [KEEPER, TEST_WALLET, FLY_LISTED];
const rules = (ms = markets, maxPayoutUsdc = 500): TractionRules => ({ exclude: EXCLUDE, markets: ms, maxPayoutUsdc });

/** The activity the keeper would answer (keeper/core.ts getActivity) for these events. */
function activityOf(events: PolicyEvent[], ms = markets, maxPayoutUsdc = 500): Activity {
  const slim = Object.fromEntries(Object.values(ms).map((m) => [m.pda, slimMarket(m)]));
  return { ok: true, now: T0 + 4000, scope: "window", keeper: KEEPER, markets: slim, events: markExcluded(events, rules(ms, maxPayoutUsdc)), profiles: {} };
}

function statsOf(events: PolicyEvent[], ms = markets, maxPayoutUsdc = 500) {
  return computeStats({ markets: ms, events, now: T0 + 4000, keeper: KEEPER, keeperSol: 1, exclude: EXCLUDE, maxPayoutUsdc });
}

/** The leaderboard's columns against /stats's traction totals. */
function expectParity(events: PolicyEvent[], ms = markets, maxPayoutUsdc = 500) {
  const board = leaderboard(activityOf(events, ms, maxPayoutUsdc));
  const s = statsOf(events, ms, maxPayoutUsdc);
  const sum = (f: (r: (typeof board)[number]) => number) => Math.round(board.reduce((t, r) => t + f(r), 0) * 100) / 100;
  expect(board.map((r) => r.wallet).sort()).toEqual(s.lists.wallets.items.map((i) => i.account).sort());
  expect(board.length).toBe(s.traction.wallets);
  expect(sum((r) => r.covers)).toBe(s.traction.policies);
  expect(sum((r) => r.coverUsd)).toBeCloseTo(Math.round(s.traction.coverUsd * 100) / 100, 2);
  expect(sum((r) => r.lockedUsd)).toBeCloseTo(s.traction.payoutsLockedUsd, 2);
  return { board, s };
}

describe("the leaderboard counts what /stats counts", () => {
  it("today's case, zero outside wallets: the keeper, its test family, a fly.toml wallet and sandbox pools only → an empty board", () => {
    const events = [
      ev("buy", KEEPER, LIVE, 100, 10),
      ev("buy", TEST_WALLET, LIVE, 200, 20),
      ev("buy", FLY_LISTED, LIVE_2, 50, 5),
      ev("buy", TRADER_A, DEMO, 300, 30), // an outside wallet, but in a sandbox pool
      ev("claim", TRADER_A, DEMO, 0, 300),
      ev("buy", TRADER_B, GONE, 40, 4), // a pool the keeper does not know
    ];
    const { board, s } = expectParity(events);
    expect(board).toEqual([]);
    expect(s.traction.wallets).toBe(0);
    expect(s.lists.wallets.total).toBe(0);
    // What is left out is still accounted for, apart from the ranking.
    expect(notCountedSummary(activityOf(events))).toEqual({ buys: 5, wallets: 5, sandboxBuys: 1, testBuys: 3 });
  });

  it("no events at all: an empty board, zero everywhere", () => {
    expect(expectParity([]).board).toEqual([]);
    expect(notCountedSummary(activityOf([]))).toEqual({ buys: 0, wallets: 0, sandboxBuys: 0, testBuys: 0 });
  });

  it("outside wallets on live pools are ranked by covers, then payouts, then total cover; test and sandbox trades never add to them", () => {
    const events = [
      ev("buy", TRADER_A, LIVE, 100, 10),
      ev("buy", TRADER_A, LIVE_2, 80, 8),
      ev("buy", TRADER_B, LIVE, 250, 20),
      ev("buy", TRADER_B, DEMO, 999, 99), // sandbox: not counted
      ev("claim", TRADER_B, LIVE, 0, 250),
      ev("buy", TEST_WALLET, LIVE, 400, 40),
    ];
    const { board } = expectParity(events);
    expect(board.map((r) => [r.rank, r.wallet, r.covers, r.coverUsd, r.lockedUsd, r.claimedUsd])).toEqual([
      [1, TRADER_A, 2, 180, 100, 0],
      [2, TRADER_B, 1, 250, 250, 250],
    ]);
  });

  it("ties on covers go to payouts, then cover, then who came first", () => {
    const events = [ev("buy", TRADER_A, LIVE_2, 100, 10, T0 + 1), ev("buy", TRADER_B, LIVE, 50, 5, T0 + 2)];
    expect(leaderboard(activityOf(events)).map((r) => r.wallet)).toEqual([TRADER_B, TRADER_A]); // B's payout is locked
    const later = [ev("buy", TRADER_A, LIVE_2, 100, 10, T0 + 5), ev("buy", TRADER_B, LIVE_2, 100, 10, T0 + 2)];
    expect(leaderboard(activityOf(later)).map((r) => r.wallet)).toEqual([TRADER_B, TRADER_A]);
  });

  it("a wallet over the per-cover cap in a pool is left out there, as /stats leaves it out", () => {
    const events = [ev("buy", TRADER_A, LIVE, 600, 60), ev("buy", TRADER_B, LIVE, 100, 10)];
    const { board } = expectParity(events, markets, 500);
    expect(board.map((r) => r.wallet)).toEqual([TRADER_B]);
  });

  it("property: for any mix of wallets, pools, buys, sales and claims, the board's columns add up to /stats's traction", () => {
    const wallets = [KEEPER, TEST_WALLET, FLY_LISTED, TRADER_A, TRADER_B];
    const pools = [LIVE, LIVE_2, DEMO, GONE];
    const arb = fc.array(
      fc.record({
        kind: fc.constantFrom<PolicyEvent["kind"]>("buy", "buy", "sell", "claim", "lp-deposit"),
        w: fc.integer({ min: 0, max: wallets.length - 1 }),
        p: fc.integer({ min: 0, max: pools.length - 1 }),
        yes: fc.integer({ min: 1, max: 400 }),
        dt: fc.integer({ min: 0, max: 3000 }),
      }),
      { maxLength: 40 },
    );
    fc.assert(
      fc.property(arb, (rows) => {
        let k = 0;
        const events = rows.map((r) => ({ sig: sig(5000 + ++k), market: pools[r.p], wallet: wallets[r.w], ts: T0 + r.dt, kind: r.kind, yes: r.kind === "claim" ? 0 : r.yes, usdc: r.kind === "claim" ? r.yes : r.yes / 10 }));
        expectParity(events);
      }),
      { numRuns: 300 },
    );
  });

  it("an older keeper's /state window: the flags it sent decide, exactly as statsFromState reads them", () => {
    const events = markExcluded([ev("buy", TRADER_A, LIVE, 100, 10), ev("buy", TEST_WALLET, LIVE, 50, 5), ev("buy", TRADER_B, DEMO, 70, 7)], rules());
    const a = activityFromState({ now: T0 + 4000, keeper: KEEPER, markets: Object.values(markets), events: events.slice().reverse() });
    expect(a.scope).toBe("recent");
    expect(leaderboard(a).map((r) => r.wallet)).toEqual([TRADER_A]);
  });
});

describe("the page", () => {
  const page = readFileSync(join(__dirname, "..", "src/app/leaderboard/page.tsx"), "utf8").replace(/\s+/g, " ");
  const view = readFileSync(join(__dirname, "..", "src/components/WalletProfileView.tsx"), "utf8").replace(/\s+/g, " ");

  it("says plainly when there is no outside wallet, and links to buying a cover", () => {
    expect(view).toContain('export const LEADERBOARD_EMPTY = "No outside wallets yet. Buy a cover on devnet to be the first.";');
    expect(page).toContain('rows.length === 0 ? ( <div className="mt-3" data-part="leaderboard-empty"> <p className="text-[16px] font-semibold text-ink">{LEADERBOARD_EMPTY}</p>');
    expect(view).toContain('export const TEST_MONEY_LABEL = "Solana devnet · test money";');
    expect(page).toContain("Leaderboard · {TEST_MONEY_LABEL}");
  });

  it("the not-counted activity is a separate, collapsed section, labelled as not counted", () => {
    expect(page).toContain('<details className="card mt-5 px-4 py-4 sm:px-7" data-part="leaderboard-not-counted">');
    expect(page).toContain("Sandbox and test activity (not counted)");
  });

  it("a ranking only: no incentive words", () => {
    for (const text of [page, view]) expect(text).not.toMatch(/\b(prize|reward|points?|airdrop|earn|win(ner|s)?|guaranteed|instant|risk-free|insurance)\b/i);
  });

  it("server-rendered from the keeper's activity, cached 10 s like /api/stats; reached from the footer, not the top nav", () => {
    expect(page).toContain('export const dynamic = "force-dynamic";');
    expect(page).toContain("const read = await loadActivity();");
    const loader = readFileSync(join(__dirname, "..", "src/lib/server/activity.ts"), "utf8");
    expect(loader).toContain("export const ACTIVITY_CACHE_SECS = 10;");
    expect(readFileSync(join(__dirname, "..", "src/components/Footer.tsx"), "utf8")).toContain('href="/leaderboard"');
    expect(readFileSync(join(__dirname, "..", "src/components/TopBar.tsx"), "utf8")).not.toContain("/leaderboard");
  });

  it("a name never stands alone: the shortened address is always beside it, here and on the profile", () => {
    const profile = readFileSync(join(__dirname, "..", "src/app/profile/[wallet]/page.tsx"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("<WalletName wallet={r.wallet} profile={r.profile} />");
    expect(profile).toContain("<WalletName wallet={wallet} profile={profile}");
    expect(view).toContain('<span data-part="wallet-name">{profile.name}</span>{" "} <span className={`mono font-normal text-ink-3 ${addressClass}`} data-part="wallet-name-address"> {shortAddr(wallet)} </span>');
    // No other way to print a name on these pages.
    for (const text of [page, profile]) expect(text).not.toMatch(/profile\??\.name\b/);
  });

  it("says it ranks recent activity only: the keeper's 2,000-event window, not all time", async () => {
    const { EVENT_WINDOW, WINDOW_WORDS } = await import("../src/lib/stats/activity");
    const { MAX_EVENTS } = await import("../keeper/store");
    expect(EVENT_WINDOW).toBe(MAX_EVENTS);
    expect(WINDOW_WORDS).toBe("last 2,000 events across all wallets");
    expect(page).toContain("Ranked from recent activity only ({WINDOW_WORDS})");
    expect(view).toContain("Recent covers only (${WINDOW_WORDS})");
    for (const text of [page, view]) expect(text).not.toMatch(/all-time|all time|every cover/i);
  }, 60_000);
});
