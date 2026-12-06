/**
 * D1 (MASTER_DEV_HANDOFF §2, FINAL_SWEEP B6): Airbag's test-fund fallback.
 *   - keeper/faucet.ts: 250 mUSDC + the fee grant, once per wallet, 20 an hour, 0.1 keeper SOL a day.
 *   - src/lib/funding.ts: a Predict faucet 429 reads "Test funds are rate-limited by Predict's faucet."
 *     with "Get test funds from Airbag"; a wallet that is only waiting is never a red error; funding is
 *     lazy (nothing is asked before a tap); Activate is never blocked for funding without a reason.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cleanFaucetLog,
  FAUCET_DAILY_BUDGET_SOL,
  FAUCET_GRANT_SOL,
  FAUCET_HOURLY_GRANTS,
  FAUCET_USDC,
  FAUCET_WINDOW_SECS,
  faucetRefusal,
  faucetSolCost,
  TOKEN_ACCOUNT_RENT_SOL,
  type FaucetLog,
} from "../keeper/faucet";
import { GAS_GRANT_SOL } from "../keeper/gas";
import { DAY } from "../keeper/limits";
import type { FaucetAnswer, WalletStatus } from "@/lib/burner-wallet";
import {
  FALLBACK_IDLE,
  FALLBACK_LABEL,
  FALLBACK_USDC,
  FAUCET_DEFAULT_RETRY_SECS,
  FAUCET_LIMITED_TITLE,
  fallbackAnswer,
  faucetRateLimited,
  faucetRetryDelaySecs,
  fundingView,
  type FallbackState,
  type FundingInput,
} from "@/lib/funding";

const NOW = 1_796_320_000;
const W = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const FULL = faucetSolCost({ needsSol: true, hasTokenAccount: false });
const other = (i: number) => `wallet-${i}`;

describe("keeper test-fund caps (keeper/faucet.ts)", () => {
  it("sends 250 mUSDC with the existing fee grant", () => {
    expect(FAUCET_USDC).toBe(250);
    expect(FALLBACK_USDC).toBe(FAUCET_USDC);
    expect(FAUCET_GRANT_SOL).toBe(GAS_GRANT_SOL);
    expect(FAUCET_HOURLY_GRANTS).toBe(20);
    expect(FAUCET_DAILY_BUDGET_SOL).toBe(0.1);
  });

  it("counts the keeper SOL a grant really spends: the fee grant when needed, the token account when missing", () => {
    expect(faucetSolCost({ needsSol: true, hasTokenAccount: false })).toBeCloseTo(GAS_GRANT_SOL + TOKEN_ACCOUNT_RENT_SOL, 9);
    expect(faucetSolCost({ needsSol: false, hasTokenAccount: false })).toBeCloseTo(TOKEN_ACCOUNT_RENT_SOL, 9);
    expect(faucetSolCost({ needsSol: true, hasTokenAccount: true })).toBeCloseTo(GAS_GRANT_SOL, 9);
    expect(faucetSolCost({ needsSol: false, hasTokenAccount: true })).toBe(0);
  });

  it("once per wallet, for good: a day later the same wallet is still refused, with no retry", () => {
    expect(faucetRefusal({}, W, NOW, { costSol: FULL })).toBeNull();
    const log: FaucetLog = { [W]: { ts: NOW - 3 * DAY, sol: FULL } };
    const r = faucetRefusal(log, W, NOW, { costSol: FULL });
    expect(r?.retryAfter).toBeNull();
    expect(r?.error).toMatch(/already had its test funds from Airbag/);
    // Another wallet is unaffected.
    expect(faucetRefusal(log, other(1), NOW, { costSol: FULL })).toBeNull();
  });

  it("20 grants an hour across all wallets; the 21st waits for the oldest to leave the hour", () => {
    const log: FaucetLog = {};
    // Cheap grants (wallets that already had SOL and a token account) so only the hourly cap binds.
    for (let i = 0; i < FAUCET_HOURLY_GRANTS; i++) log[other(i)] = { ts: NOW - 1000 + i, sol: 0 };
    const r = faucetRefusal(log, W, NOW, { costSol: 0 });
    expect(r?.retryAfter).toBe(NOW - 1000 + FAUCET_WINDOW_SECS - NOW);
    expect(r?.error).toMatch(/20 wallets were funded this hour/);
    delete log[other(0)];
    expect(faucetRefusal(log, W, NOW, { costSol: 0 })).toBeNull();
  });

  it("0.1 keeper SOL a day: a grant that would pass it is refused until enough of today's grants age out", () => {
    const fit = Math.floor(FAUCET_DAILY_BUDGET_SOL / FULL);
    expect(fit).toBe(7);
    const log: FaucetLog = {};
    for (let i = 0; i < fit; i++) log[other(i)] = { ts: NOW - 20 * 3600 + i * 3600, sol: FULL };
    const r = faucetRefusal(log, W, NOW, { costSol: FULL });
    expect(r?.error).toMatch(/Today's budget for Airbag's test funds is used up/);
    // The oldest grant (20 h ago) frees the room 4 h from now.
    expect(r?.retryAfter).toBe(4 * 3600);
    // A grant that costs nothing in SOL (wallet already has both) still fits.
    expect(faucetRefusal(log, W, NOW, { costSol: 0 })).toBeNull();
    // Grants older than a day no longer count.
    const old: FaucetLog = {};
    for (let i = 0; i < fit; i++) old[other(i)] = { ts: NOW - DAY - 10 - i, sol: FULL };
    expect(faucetRefusal(old, W, NOW, { costSol: FULL })).toBeNull();
  });

  it("property: whatever was granted, an allowed grant never takes the day past the budget or the hour past 20", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ ago: fc.integer({ min: 0, max: 2 * DAY }), sol: fc.constantFrom(0, GAS_GRANT_SOL, TOKEN_ACCOUNT_RENT_SOL, FULL) }), { maxLength: 40 }),
        fc.constantFrom(0, GAS_GRANT_SOL, TOKEN_ACCOUNT_RENT_SOL, FULL),
        (grants, costSol) => {
          const log: FaucetLog = {};
          grants.forEach((g, i) => (log[other(i)] = { ts: NOW - g.ago, sol: g.sol }));
          if (faucetRefusal(log, W, NOW, { costSol }) !== null) return;
          const all = Object.values(log);
          const day = all.filter((g) => NOW - g.ts < DAY).reduce((s, g) => s + g.sol, 0);
          const hour = all.filter((g) => NOW - g.ts < FAUCET_WINDOW_SECS).length;
          expect(day + costSol).toBeLessThanOrEqual(FAUCET_DAILY_BUDGET_SOL + 1e-9);
          expect(hour + 1).toBeLessThanOrEqual(FAUCET_HOURLY_GRANTS);
        },
      ),
    );
  });

  it("a hand-edited or old store is cleaned, not trusted", () => {
    const log = cleanFaucetLog({ a: { ts: NOW - 10, sol: 0.01 }, b: { ts: "x" }, c: null, d: { ts: NOW + 999 }, e: { ts: NOW - 5 } }, NOW);
    expect(Object.keys(log).sort()).toEqual(["a", "e"]);
    // A grant with no recorded cost counts at the full cost, never at zero.
    expect(log.e.sol).toBeCloseTo(FULL, 9);
    expect(cleanFaucetLog(undefined, NOW)).toEqual({});
  });
});

const refused429: FaucetAnswer = { funded: false, reason: "Rate limit exceeded", retryAfterSecs: 2400, httpStatus: 429, rateLimited: true };
const unreachable: FaucetAnswer = { funded: false, reason: "faucet unreachable (Failed to fetch)", rateLimited: false };
const EMPTY = { sol: 0, usdc: 0 };
const clock = (ts: number) => `@${ts}`;
const base = (over: Partial<FundingInput> = {}): FundingInput => ({
  rawStatus: "error",
  balances: EMPTY,
  rawError: "Rate limit exceeded",
  lastFund: refused429,
  wanted: true,
  faucetRetryAt: NOW + 2400,
  fallback: FALLBACK_IDLE,
  gasError: null,
  keeperOffline: false,
  clock,
  ...over,
});

describe("what the wallet's funding state says (src/lib/funding.ts)", () => {
  it("a Predict faucet 429: the exact copy, Airbag's button, and an amber wait, not a red error", () => {
    const v = fundingView(base());
    expect(v.status).toBe("waiting");
    expect(v.notice?.kind).toBe("faucet-limited");
    expect(v.notice?.title).toBe(FAUCET_LIMITED_TITLE);
    expect(FAUCET_LIMITED_TITLE).toBe("Test funds are rate-limited by Predict's faucet.");
    expect(FALLBACK_LABEL).toBe("Get test funds from Airbag");
    expect(v.notice?.offerFallback).toBe(true);
    expect(v.notice?.detail).toContain("250 test mUSDC");
    expect(v.notice?.detail).toContain(`Predict's faucet is asked again at @${NOW + 2400}.`);
  });

  it("a 429 told only in words (no status) still counts as a rate limit", () => {
    expect(faucetRateLimited({ funded: false, reason: "Wallet already claimed. Try again in 43 minutes.", rateLimited: false })).toBe(true);
    expect(faucetRateLimited(unreachable)).toBe(false);
    expect(faucetRateLimited(null)).toBe(false);
  });

  it("an unreachable faucet says so, and still offers Airbag's test funds", () => {
    const v = fundingView(base({ lastFund: unreachable, rawError: unreachable.funded ? null : unreachable.reason }));
    expect(v.notice?.kind).toBe("faucet-failed");
    expect(v.notice?.title).toBe("Predict's devnet faucet is unreachable right now.");
    expect(v.notice?.offerFallback).toBe(true);
    expect(v.status).toBe("waiting");
  });

  it("the fallback in flight, landed but not yet read, and landed and read", () => {
    const sending = fundingView(base({ fallback: { phase: "sending", error: null, retryable: false } }));
    expect(sending.status).toBe("funding");
    expect(sending.notice?.kind).toBe("fallback-sending");
    expect(sending.notice?.offerFallback).toBe(false);
    const sent = fundingView(base({ fallback: fallbackAnswer(200, { ok: true, sent: true }) }));
    expect(sent.status).toBe("funding");
    expect(sent.notice?.kind).toBe("fallback-sent");
    const read = fundingView(base({ fallback: fallbackAnswer(200, { ok: true }), balances: { sol: FAUCET_GRANT_SOL, usdc: FAUCET_USDC } }));
    expect(read).toEqual({ status: "ready", error: null, notice: null });
  });

  it("a refused fallback: says why; offers it again only when that can help; red only with nothing left to wait for", () => {
    const busy = fallbackAnswer(429, { ok: false, error: "Airbag's test funds are busy.", retryAfter: 600 });
    expect(busy).toEqual({ phase: "refused", error: "Airbag's test funds are busy.", retryable: true });
    const v1 = fundingView(base({ fallback: busy }));
    expect(v1.notice?.kind).toBe("fallback-refused");
    expect(v1.notice?.detail).toContain("Airbag's test funds are busy.");
    expect(v1.notice?.offerFallback).toBe(true);
    expect(v1.status).toBe("waiting");

    const once = fallbackAnswer(429, { ok: false, error: "This wallet has already had its test funds from Airbag." });
    expect(once.retryable).toBe(false);
    const v2 = fundingView(base({ fallback: once }));
    expect(v2.notice?.offerFallback).toBe(false);
    expect(v2.status).toBe("waiting"); // Predict's faucet is still asked again
    const v3 = fundingView(base({ fallback: once, faucetRetryAt: null }));
    expect(v3.status).toBe("error");
    expect(v3.notice).not.toBeNull(); // still says why
    expect(fallbackAnswer(502, null).retryable).toBe(true);
  });

  it("a keeper that is offline is not offered as a way out", () => {
    const v = fundingView(base({ keeperOffline: true }));
    expect(v.notice?.offerFallback).toBe(false);
    expect(v.notice?.detail).toMatch(/offline/);
    expect(v.status).toBe("waiting");
  });

  it("lazy: an empty wallet nobody has tapped for is 'unfunded' (no notice, nothing asked), including a failed first read", () => {
    expect(fundingView(base({ rawStatus: "unfunded", lastFund: null, wanted: false, faucetRetryAt: null }))).toEqual({ status: "unfunded", error: null, notice: null });
    expect(fundingView(base({ rawStatus: "error", rawError: "Devnet RPC is rate-limiting the balance check", lastFund: null, wanted: false, faucetRetryAt: null })).status).toBe("unfunded");
    // Once tapped, the failed read is a real error with its reason.
    const tapped = fundingView(base({ rawStatus: "error", rawError: "Devnet RPC is rate-limiting the balance check", lastFund: null, faucetRetryAt: null }));
    expect(tapped.status).toBe("error");
    expect(tapped.error).toBe("Devnet RPC is rate-limiting the balance check");
  });

  it("the keeper's fee grant (mUSDC, no SOL) waits for a tap too", () => {
    const noSol = { sol: 0, usdc: 900 };
    expect(fundingView(base({ rawStatus: "ready", balances: noSol, lastFund: null, wanted: false })).status).toBe("unfunded");
    expect(fundingView(base({ rawStatus: "ready", balances: noSol, lastFund: null })).status).toBe("funding");
    const stuck = fundingView(base({ rawStatus: "ready", balances: noSol, lastFund: null, gasError: "Fee sponsorship is busy." }));
    expect(stuck).toMatchObject({ status: "error", error: "Fee sponsorship is busy." });
  });

  it("a funded wallet is ready whatever the faucet said, and a loading one is loading", () => {
    expect(fundingView(base({ balances: { sol: 0.05, usdc: 5 } })).status).toBe("ready");
    expect(fundingView(base({ rawStatus: "loading", balances: null })).status).toBe("loading");
  });

  it("property: a wallet the faucet refused is never blocked in silence, and is red only when nothing is pending", () => {
    const statuses: WalletStatus[] = ["unfunded", "funding", "ready", "error"];
    const fallbacks: FallbackState[] = [
      FALLBACK_IDLE,
      { phase: "sending", error: null, retryable: false },
      { phase: "sent", error: null, retryable: false },
      { phase: "refused", error: "busy", retryable: true },
      { phase: "refused", error: "already had one", retryable: false },
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...statuses),
        fc.constantFrom(refused429, unreachable),
        fc.boolean(),
        fc.option(fc.integer({ min: NOW, max: NOW + 7200 }), { nil: null }),
        fc.constantFrom(...fallbacks),
        fc.boolean(),
        (rawStatus, lastFund, wanted, faucetRetryAt, fallback, keeperOffline) => {
          const v = fundingView(base({ rawStatus, lastFund, wanted, faucetRetryAt, fallback, keeperOffline }));
          if (v.status === "waiting" || (v.status === "error" && rawStatus === "error")) {
            // Activate is blocked here: the notice must say why.
            expect(v.notice).not.toBeNull();
          }
          if (v.status === "error") expect(faucetRetryAt == null && !(v.notice?.offerFallback ?? false)).toBe(true);
          if (v.notice?.offerFallback) expect(keeperOffline).toBe(false);
        },
      ),
    );
  });

  it("Predict's faucet is asked again after its own retry-after, bounded", () => {
    expect(faucetRetryDelaySecs(refused429)).toBe(2400);
    expect(faucetRetryDelaySecs(unreachable)).toBe(FAUCET_DEFAULT_RETRY_SECS);
    expect(faucetRetryDelaySecs({ funded: false, reason: "x", retryAfterSecs: 1, rateLimited: true })).toBe(15);
    expect(faucetRetryDelaySecs({ funded: false, reason: "x", retryAfterSecs: 99_999, rateLimited: true })).toBe(7200);
  });
});
