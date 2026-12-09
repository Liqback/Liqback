/**
 * D1, as the owner's Dec 6 pack changes it (DEV_PROMPT_TONIGHT Session 2, DECLUTTER_SPEC §0.1, §4.6):
 * Liqback's test funds come out of a separate test-funds wallet, never the keeper's.
 *   - src/lib/test-funds.ts: 100 mUSDC + 0.02 SOL a claim; one claim per wallet per 24 h, 15 per network,
 *     40 in all per 24 h; health warns under 20 claims left; every refusal word for word.
 *   - keeper/test-funds.ts: the limits, the claim log, the keyed network hash with a 24 h life.
 *   - keeper/test-funds-wallet.ts: the wallet and the salt, derived from the keeper key.
 *   - keeper/health.ts: the test-funds block on /health; amber under 20; an unread balance is unavailable.
 *   - src/lib/funding.ts: §4.6's copy; the one "Get test funds from Liqback" button whenever the wallet holds
 *     less than one cover costs; the toast; a wallet that is only waiting is never a red error.
 */
import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  CLAIM_LOG_MAX,
  claimsToday,
  cleanTestFundsLog,
  forgetClaim,
  netHash,
  reserveClaim,
  settleClaim,
  testFundsRefusal,
  type TestFundsLog,
} from "../keeper/test-funds";
import { testFundsIpSalt, testFundsWallet } from "../keeper/test-funds-wallet";
import { testWallet } from "../keeper/test-wallets";
import { healthOf, type HealthInput } from "../keeper/health";
import { DAY, hashIp, ipNetwork, netKeyOf } from "../keeper/limits";
import {
  CLAIM_MAX_SOL,
  claimSolCost,
  claimsLeft,
  TEST_FUNDS_COPY,
  TEST_FUNDS_FUNDED_USDC,
  TEST_FUNDS_GLOBAL_DAY,
  TEST_FUNDS_LABEL,
  TEST_FUNDS_PER_IP_DAY,
  TEST_FUNDS_RESERVE_SOL,
  TEST_FUNDS_SOL,
  TEST_FUNDS_USDC,
  TEST_FUNDS_WALLET_SECS,
  TEST_FUNDS_WARN_CLAIMS,
  TOKEN_ACCOUNT_RENT_SOL,
  TX_FEE_SOL,
} from "@/lib/test-funds";
import type { FaucetAnswer, WalletStatus } from "@/lib/burner-wallet";
import { getCoveredSteps } from "@/app/guide/guideContent";
import { guideNumbers } from "@/app/guide/guideNumbers";
import {
  BACKUP_SENDING,
  BOTH_FAILED,
  FALLBACK_IDLE,
  FALLBACK_LABEL,
  FALLBACK_RETRY_MAX_SECS,
  FAUCET_DEFAULT_RETRY_SECS,
  FAUCET_LIMITED_TITLE,
  fallbackAnswer,
  faucetRateLimited,
  faucetRetryDelaySecs,
  fundingView,
  grantOf,
  lowFundsUsdc,
  testFundsOffer,
  testFundsToast,
  type FallbackState,
  type FundingInput,
} from "@/lib/funding";

const NOW = 1_796_320_000;
const H = 3600;
const W = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const other = (i: number) => `wallet-${i}`;
const NET = "net-a";
const empty = (): TestFundsLog => ({ claims: [], nets: {} });
const claim = (wallet: string, ts: number) => ({ wallet, ts, usdc: TEST_FUNDS_USDC, sol: TEST_FUNDS_SOL, sig: `sig-${wallet}-${ts}` });

describe("test-funds amounts (src/lib/test-funds.ts)", () => {
  it("100 mUSDC and 0.02 SOL a claim, and the limits the owner's pack asks for", () => {
    expect(TEST_FUNDS_USDC).toBe(100);
    expect(TEST_FUNDS_SOL).toBe(0.02);
    expect(TEST_FUNDS_WALLET_SECS).toBe(24 * H);
    expect(TEST_FUNDS_PER_IP_DAY).toBe(15);
    expect(TEST_FUNDS_GLOBAL_DAY).toBe(40);
    expect(TEST_FUNDS_WARN_CLAIMS).toBe(20);
    expect(TEST_FUNDS_FUNDED_USDC).toBe(TEST_FUNDS_USDC);
    expect(TEST_FUNDS_LABEL).toBe("Get test funds from Liqback");
    expect(FALLBACK_LABEL).toBe(TEST_FUNDS_LABEL);
  });

  it("a claim's SOL: the grant when the wallet is short of it, a token account when it has none, and the fee", () => {
    expect(claimSolCost({ sendsSol: true, hasTokenAccount: false })).toBeCloseTo(0.02 + 0.00203928 + 0.000005, 12);
    expect(claimSolCost({ sendsSol: false, hasTokenAccount: false })).toBeCloseTo(TOKEN_ACCOUNT_RENT_SOL + TX_FEE_SOL, 12);
    expect(claimSolCost({ sendsSol: true, hasTokenAccount: true })).toBeCloseTo(TEST_FUNDS_SOL + TX_FEE_SOL, 12);
    expect(claimSolCost({ sendsSol: false, hasTokenAccount: true })).toBeCloseTo(TX_FEE_SOL, 12);
    expect(CLAIM_MAX_SOL).toBeCloseTo(0.02204428, 12);
    expect(TEST_FUNDS_RESERVE_SOL).toBe(0.00089088);
  });

  it("claims left: the smaller of mUSDC and SOL (above the reserve), at each claim's most; unread is null, never 0", () => {
    // 10,000 mUSDC is 100 claims; 2.5 SOL would be 113; the wallet serves 100.
    expect(claimsLeft(10_000, 2.5)).toBe(100);
    expect(claimsLeft(10_000, 1)).toBe(45);
    // Exactly enough SOL for 100 claims and the reserve.
    expect(claimsLeft(10_000, 100 * CLAIM_MAX_SOL + TEST_FUNDS_RESERVE_SOL)).toBe(100);
    expect(claimsLeft(10_000, 100 * CLAIM_MAX_SOL)).toBe(99);
    expect(claimsLeft(99.99, 5)).toBe(0);
    expect(claimsLeft(0, 0)).toBe(0);
    expect(claimsLeft(null, 2.5)).toBeNull();
    expect(claimsLeft(10_000, undefined)).toBeNull();
    expect(claimsLeft(Number.NaN, 2.5)).toBeNull();
  });

  it("every refusal, word for word", () => {
    expect(TEST_FUNDS_COPY.alreadyClaimed(19 * H)).toBe("This wallet already claimed its test funds today. Come back in about 19 hours.");
    expect(TEST_FUNDS_COPY.alreadyClaimed(30 * 60)).toBe("This wallet already claimed its test funds today. Come back in about 30 minutes.");
    expect(TEST_FUNDS_COPY.perIp(3 * H)).toBe("This network has claimed test funds 15 times in the last 24 hours, its limit. Try again in about 3 hours.");
    expect(TEST_FUNDS_COPY.dailyLimit(H)).toBe("Daily limit reached: Liqback has sent its 40 test-fund claims for the last 24 hours. Try again in about 60 minutes.");
    expect(TEST_FUNDS_COPY.walletShort).toBe("Liqback's test-funds wallet is empty right now, so it cannot send test funds until it is refilled.");
    expect(TEST_FUNDS_COPY.alreadyFunded).toBe("This wallet already holds 100 test mUSDC or more: enough for cover.");
    expect(TEST_FUNDS_COPY.off).toBe("Liqback's test funds are for devnet wallets, which are off on this deployment.");
    expect(TEST_FUNDS_COPY.notConfigured).toBe("Liqback's test-funds wallet is not configured on this deployment.");
    expect(TEST_FUNDS_COPY.ownWallet).toBe("That is one of Liqback's own wallets.");
    expect(TEST_FUNDS_COPY.rpc).toBe("Devnet RPC is rate-limiting; try again in a few seconds.");
  });

  it("no rewards wording anywhere in the claim copy", () => {
    const all = [
      TEST_FUNDS_COPY.alreadyClaimed(H),
      TEST_FUNDS_COPY.perIp(H),
      TEST_FUNDS_COPY.dailyLimit(H),
      TEST_FUNDS_COPY.walletShort,
      TEST_FUNDS_COPY.alreadyFunded,
      TEST_FUNDS_LABEL,
      testFundsToast({ usdc: 100, sol: 0.02 }),
      BACKUP_SENDING,
      BOTH_FAILED,
      FAUCET_LIMITED_TITLE,
    ].join(" ");
    expect(all).not.toMatch(/reward|airdrop|token sale|money is safe|free money|earn/i);
  });
});

describe("claim limits (keeper/test-funds.ts)", () => {
  it("one claim per wallet per rolling 24 hours", () => {
    expect(testFundsRefusal(empty(), W, NET, NOW)).toBeNull();
    const log: TestFundsLog = { claims: [claim(W, NOW - 5 * H)], nets: {} };
    const r = testFundsRefusal(log, W, NET, NOW);
    expect(r).toEqual({ error: "This wallet already claimed its test funds today. Come back in about 19 hours.", retryAfter: 19 * H });
    // Another wallet is not affected, and a day later this one may claim again.
    expect(testFundsRefusal(log, other(1), NET, NOW)).toBeNull();
    expect(testFundsRefusal(log, W, NET, NOW + 19 * H)).toBeNull();
    expect(testFundsRefusal(log, W, NET, NOW + 19 * H - 1)?.retryAfter).toBe(1);
  });

  it("15 claims per network per 24 hours; the 16th waits for the oldest to leave the day; the operator is exempt", () => {
    const log = empty();
    for (let i = 0; i < TEST_FUNDS_PER_IP_DAY; i++) {
      log.claims.push(claim(other(i), NOW - 10 * H + i));
      (log.nets[NET] ??= []).push(NOW - 10 * H + i);
    }
    const r = testFundsRefusal(log, W, NET, NOW);
    expect(r?.retryAfter).toBe(14 * H);
    expect(r?.error).toBe("This network has claimed test funds 15 times in the last 24 hours, its limit. Try again in about 14 hours.");
    expect(testFundsRefusal(log, W, "net-b", NOW)).toBeNull();
    expect(testFundsRefusal(log, W, null, NOW)).toBeNull();
    // Counts older than a day do not count.
    expect(testFundsRefusal(log, W, NET, NOW + 14 * H)).toBeNull();
  });

  it("40 claims across everyone per 24 hours: daily limit reached", () => {
    const log = empty();
    for (let i = 0; i < TEST_FUNDS_GLOBAL_DAY; i++) log.claims.push(claim(other(i), NOW - 20 * H + i * 60));
    const r = testFundsRefusal(log, W, null, NOW);
    expect(r?.retryAfter).toBe(4 * H);
    expect(r?.error).toBe("Daily limit reached: Liqback has sent its 40 test-fund claims for the last 24 hours. Try again in about 4 hours.");
    log.claims.shift();
    expect(testFundsRefusal(log, W, null, NOW)).toBeNull();
  });

  it("the order: this wallet first, then its network, then the daily cap", () => {
    const log = empty();
    for (let i = 0; i < TEST_FUNDS_GLOBAL_DAY; i++) log.claims.push(claim(other(i), NOW - H));
    log.nets[NET] = Array(TEST_FUNDS_PER_IP_DAY).fill(NOW - H);
    log.claims.push(claim(W, NOW - H));
    expect(testFundsRefusal(log, W, NET, NOW)?.error).toMatch(/^This wallet already claimed/);
    expect(testFundsRefusal(log, other(99), NET, NOW)?.error).toMatch(/^This network has claimed/);
    expect(testFundsRefusal(log, other(99), "net-b", NOW)?.error).toMatch(/^Daily limit reached/);
  });

  it("a claim is reserved before it is sent, settled with its signature, or handed back when nothing landed", () => {
    const log = empty();
    const c = reserveClaim(log, { wallet: W, ts: NOW, usdc: TEST_FUNDS_USDC, sol: TEST_FUNDS_SOL }, NET);
    expect(c.sig).toBeNull();
    // A parallel request for the same wallet is refused while the first is on its way.
    expect(testFundsRefusal(log, W, NET, NOW)?.error).toMatch(/already claimed/);
    expect(log.nets[NET]).toEqual([NOW]);
    settleClaim(c, "5igSig");
    expect(log.claims).toEqual([{ wallet: W, ts: NOW, usdc: 100, sol: 0.02, sig: "5igSig" }]);
    const d = reserveClaim(log, { wallet: other(1), ts: NOW + 1, usdc: TEST_FUNDS_USDC, sol: 0 }, NET);
    forgetClaim(log, d, NET);
    expect(log.claims.map((x) => x.wallet)).toEqual([W]);
    expect(log.nets[NET]).toEqual([NOW]);
    forgetClaim(log, c, NET);
    expect(log).toEqual(empty());
    expect(claimsToday({ claims: [claim(W, NOW - DAY), claim(other(1), NOW - 10)], nets: {} }, NOW)).toBe(1);
  });

  it("the claim log: wallet, time, amount, signature; never the IP; capped, and cleaned when read", () => {
    const log = cleanTestFundsLog(
      {
        claims: [
          claim(W, NOW - 10),
          { wallet: "", ts: NOW },
          { wallet: "x", ts: "soon" },
          { wallet: "y", ts: NOW + 999 },
          null,
          { wallet: "z", ts: NOW - 5, usdc: -1, sol: "a", sig: 7 },
        ],
        nets: { [NET]: [NOW - 10, NOW - DAY - 1, "x"], old: [NOW - 2 * DAY], bad: "x" },
      },
      NOW,
    );
    expect(log.claims).toEqual([claim(W, NOW - 10), { wallet: "z", ts: NOW - 5, usdc: 0, sol: 0, sig: null }]);
    expect(log.nets).toEqual({ [NET]: [NOW - 10] });
    expect(Object.keys(log.claims[0]).sort()).toEqual(["sig", "sol", "ts", "usdc", "wallet"]);
    expect(cleanTestFundsLog(undefined, NOW)).toEqual(empty());
    const many = Array.from({ length: CLAIM_LOG_MAX + 5 }, (_, i) => claim(other(i), NOW - CLAIM_LOG_MAX - 5 + i));
    expect(cleanTestFundsLog({ claims: many }, NOW).claims).toHaveLength(CLAIM_LOG_MAX);
  });

  it("the network key is a keyed hash: no IP in it, and nobody without the keeper's key can recompute it", () => {
    const key = hashIp("198.51.100.7");
    const a = netHash("salt-one", key);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(a).toBe(netHash("salt-one", key));
    expect(a).not.toBe(netHash("salt-two", key));
    expect(a).not.toContain("198");
    expect(a).not.toBe(key.slice(0, 24));
  });

  it("property: an allowed claim never takes a wallet past 1, a network past 15 or the day past 40", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ ago: fc.integer({ min: 0, max: 2 * DAY }), w: fc.integer({ min: 0, max: 60 }), n: fc.constantFrom(NET, "net-b", null) }), { maxLength: 80 }),
        fc.integer({ min: 0, max: 60 }),
        fc.constantFrom(NET, "net-b", null),
        (made, w, n) => {
          const log = empty();
          for (const m of made) {
            log.claims.push(claim(other(m.w), NOW - m.ago));
            if (m.n) (log.nets[m.n] ??= []).push(NOW - m.ago);
          }
          if (testFundsRefusal(log, other(w), n, NOW) !== null) return;
          const day = log.claims.filter((c) => NOW - c.ts < DAY);
          expect(day.filter((c) => c.wallet === other(w))).toHaveLength(0);
          expect(day.length + 1).toBeLessThanOrEqual(TEST_FUNDS_GLOBAL_DAY);
          if (n) expect((log.nets[n] ?? []).filter((ts) => NOW - ts < DAY).length + 1).toBeLessThanOrEqual(TEST_FUNDS_PER_IP_DAY);
        },
      ),
    );
  });
});

describe("the test-funds wallet and its salt (keeper/test-funds-wallet.ts)", () => {
  const keeper = Keypair.fromSeed(new Uint8Array(32).fill(7));

  it("derived from the keeper key: the same every time, apart from the keeper and its test family", () => {
    const a = testFundsWallet(keeper.secretKey).publicKey.toBase58();
    expect(testFundsWallet(keeper.secretKey).publicKey.toBase58()).toBe(a);
    expect(a).not.toBe(keeper.publicKey.toBase58());
    expect(a).not.toBe(testWallet(keeper.secretKey, 0).publicKey.toBase58());
    const otherKeeper = Keypair.fromSeed(new Uint8Array(32).fill(8));
    expect(testFundsWallet(otherKeeper.secretKey).publicKey.toBase58()).not.toBe(a);
  });

  it("the salt is keyed too, and neither reveals the keeper's key", () => {
    const salt = testFundsIpSalt(keeper.secretKey);
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(salt).toBe(testFundsIpSalt(keeper.secretKey));
    expect(salt).not.toBe(Buffer.from(testFundsWallet(keeper.secretKey).secretKey.subarray(0, 32)).toString("hex"));
    expect(salt).not.toContain(Buffer.from(keeper.secretKey.subarray(0, 32)).toString("hex").slice(0, 16));
    expect(() => testFundsWallet(new Uint8Array(16))).toThrow(RangeError);
  });
});

describe("a caller's network (keeper/limits.ts ipNetwork)", () => {
  it("an IPv4 address is itself; an IPv6 address is its /64, however it is written", () => {
    expect(ipNetwork(" 198.51.100.7 ")).toBe("198.51.100.7");
    expect(ipNetwork("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(ipNetwork("2001:db8:aa:bb:1:2:3:4")).toBe("2001:db8:aa:bb::/64");
    expect(ipNetwork("2001:0db8:00aa:00bb:ffff::1")).toBe("2001:db8:aa:bb::/64");
    expect(ipNetwork("2001:DB8:AA:BB::9")).toBe("2001:db8:aa:bb::/64");
    expect(ipNetwork("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipNetwork("::1")).toBe("0:0:0:0::/64");
    expect(ipNetwork("2001:db8:aa:bc::1")).not.toBe(ipNetwork("2001:db8:aa:bb::1"));
  });

  it("the network key is hashed like the caller key", () => {
    expect(netKeyOf("2001:db8:aa:bb::1")).toBe(netKeyOf("2001:db8:aa:bb:ffff:ffff:ffff:ffff"));
    expect(netKeyOf("198.51.100.7")).toBe(hashIp("198.51.100.7"));
    expect(netKeyOf("2001:db8:aa:bb::1")).toMatch(/^[0-9a-f]{20}$/);
  });
});

describe("the test-funds wallet on /health (keeper/health.ts)", () => {
  const ADDR = "TestFunds1111111111111111111111111111111111";
  const base = (over: Partial<HealthInput> = {}): HealthInput => ({
    configured: true,
    keeperPubkey: "Keeper11111111111111111111111111111111111111",
    lastTickTs: NOW - 2,
    now: NOW,
    sol: 8.5,
    usdc: 50_000,
    seedUsdc: 5000,
    openPools: 6,
    standingEnabled: true,
    standing: { wanted: 6, filled: 6, dropped: 0, next: null },
    ...over,
  });

  it("shows the address, what it holds and how many claims it can serve; green with 100", () => {
    const h = healthOf(base({ testFunds: { address: ADDR, usdc: 10_000, sol: 2.5, claimsToday: 3 } }), "0.1.0");
    expect(h.status).toBe("green");
    expect(h.testFunds).toEqual({ address: ADDR, usdc: 10_000, sol: 2.5, claimsLeft: 100, claimsToday: 3, perClaim: { usdc: 100, sol: 0.02 } });
  });

  it("amber under 20 claims, in plain words; 20 is still green", () => {
    const low = healthOf(base({ testFunds: { address: ADDR, usdc: 1_900, sol: 2.5, claimsToday: 0 } }), "0.1.0");
    expect(low.status).toBe("amber");
    expect(low.mode).toBe("normal");
    expect(low.alerts).toEqual([{ signal: "test-funds", level: "warn", detail: "Airbag's test-funds wallet can serve 19 more claims (under 20): refill it." }]);
    expect(healthOf(base({ testFunds: { address: ADDR, usdc: 2_000, sol: 2.5, claimsToday: 0 } }), "0.1.0").status).toBe("green");
    const one = healthOf(base({ testFunds: { address: ADDR, usdc: 100, sol: 0.5, claimsToday: 0 } }), "0.1.0");
    expect(one.alerts[0]?.detail).toBe("Airbag's test-funds wallet can serve 1 more claim (under 20): refill it.");
    // Empty, as the live one is between the deploy and its funding.
    expect(healthOf(base({ testFunds: { address: ADDR, usdc: 0, sol: 0, claimsToday: 0 } }), "0.1.0").testFunds?.claimsLeft).toBe(0);
  });

  it("a failed read is unavailable (null), never 0 claims, and raises nothing", () => {
    const h = healthOf(base({ testFunds: { address: ADDR, usdc: null, sol: null, claimsToday: 2 } }), "0.1.0");
    expect(h.status).toBe("green");
    expect(h.testFunds).toMatchObject({ usdc: null, sol: null, claimsLeft: null });
    expect(h.alerts).toEqual([]);
  });

  it("absent where test funds are off; a low test-funds wallet never turns a safety pause into a fault", () => {
    expect(healthOf(base(), "0.1.0").testFunds).toBeUndefined();
    const crisis = { SOL: { regime: "CRISIS" as const, reason: "SOL moved 4% in 15 minutes.", since: NOW - 60, feedAgeSecs: 1, sigmaRatio: 3, measuringUntil: null } };
    const paused = healthOf(base({ regimes: crisis }), "0.1.0");
    expect(paused.mode).toBe("safety-pause");
    const pausedLow = healthOf(base({ regimes: crisis, testFunds: { address: ADDR, usdc: 0, sol: 0, claimsToday: 0 } }), "0.1.0");
    expect(pausedLow.status).toBe("amber");
    expect(pausedLow.mode).toBe("safety-pause");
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

describe("what the wallet's funding state says (src/lib/funding.ts, DECLUTTER_SPEC §4.6)", () => {
  it("a Predict faucet 429: §4.6's words, Liqback's button, and an amber wait, not a red error", () => {
    const v = fundingView(base());
    expect(v.status).toBe("waiting");
    expect(v.notice?.kind).toBe("faucet-limited");
    expect(v.notice?.title).toBe(FAUCET_LIMITED_TITLE);
    expect(FAUCET_LIMITED_TITLE).toBe("Predict's test-money faucet is busy.");
    expect(v.notice?.offerFallback).toBe(true);
    expect(v.notice?.detail).toBe(`Liqback can send 100 test mUSDC and 0.02 SOL for fees instead, one claim per wallet per 24 hours. Predict's faucet is asked again at @${NOW + 2400}.`);
    // The wrong reason is gone from this copy (s1-accuracy fixes guards.ts/burner.ts).
    expect(JSON.stringify(v)).not.toMatch(/per wallet per hour/);
  });

  it("a 429 told only in words (no status) still counts as a rate limit", () => {
    expect(faucetRateLimited({ funded: false, reason: "Wallet already claimed. Try again in 43 minutes.", rateLimited: false })).toBe(true);
    expect(faucetRateLimited(unreachable)).toBe(false);
    expect(faucetRateLimited(null)).toBe(false);
  });

  it("an unreachable faucet says so, and still offers Liqback's test funds", () => {
    const v = fundingView(base({ lastFund: unreachable, rawError: unreachable.funded ? null : unreachable.reason }));
    expect(v.notice?.kind).toBe("faucet-failed");
    expect(v.notice?.title).toBe("Predict's devnet faucet is unreachable right now.");
    expect(v.notice?.offerFallback).toBe(true);
    expect(v.status).toBe("waiting");
  });

  it("Liqback's backup in flight (§4.6 words), landed but not yet read, and landed and read", () => {
    const sending = fundingView(base({ fallback: { phase: "sending", error: null, retryable: false } }));
    expect(sending.status).toBe("funding");
    expect(sending.notice).toEqual({ kind: "fallback-sending", title: "Predict's test-money faucet is busy.", detail: "Using Liqback's backup — one moment.", offerFallback: false });
    // Asked from the button with no faucet refusal: no word about Predict.
    const direct = fundingView(base({ rawStatus: "unfunded", lastFund: null, faucetRetryAt: null, fallback: { phase: "sending", error: null, retryable: false } }));
    expect(direct.notice).toEqual({ kind: "fallback-sending", title: "Getting test funds from Liqback.", detail: "100 test mUSDC and 0.02 SOL for fees — one moment.", offerFallback: false });
    const sent = fundingView(base({ fallback: fallbackAnswer(200, { ok: true, sent: true }) }));
    expect(sent.status).toBe("funding");
    expect(sent.notice?.kind).toBe("fallback-sent");
    const read = fundingView(base({ fallback: fallbackAnswer(200, { ok: true }), balances: { sol: TEST_FUNDS_SOL, usdc: TEST_FUNDS_USDC } }));
    expect(read).toEqual({ status: "ready", error: null, notice: null });
  });

  it("a refused claim: the keeper's words; offered again only when that can help soon; red only with nothing left to wait for", () => {
    const busy = fallbackAnswer(429, { ok: false, error: TEST_FUNDS_COPY.dailyLimit(300), retryAfter: 300 });
    expect(busy).toEqual({ phase: "refused", error: "Daily limit reached: Liqback has sent its 40 test-fund claims for the last 24 hours. Try again in about 5 minutes.", retryable: true });
    const v1 = fundingView(base({ fallback: busy }));
    expect(v1.notice?.kind).toBe("fallback-refused");
    expect(v1.notice?.detail).toContain("Daily limit reached");
    expect(v1.notice?.offerFallback).toBe(true);
    expect(v1.status).toBe("waiting");

    const today = fallbackAnswer(429, { ok: false, error: TEST_FUNDS_COPY.alreadyClaimed(19 * H), retryAfter: 19 * H });
    expect(today).toEqual({ phase: "refused", error: "This wallet already claimed its test funds today. Come back in about 19 hours.", retryable: false });
    expect(fallbackAnswer(429, { ok: false, error: "x", retryAfter: FALLBACK_RETRY_MAX_SECS }).retryable).toBe(true);
    expect(fallbackAnswer(429, { ok: false, error: "x", retryAfter: FALLBACK_RETRY_MAX_SECS + 1 }).retryable).toBe(false);
    expect(fallbackAnswer(409, { ok: false, error: TEST_FUNDS_COPY.alreadyFunded }).retryable).toBe(false);
    const v2 = fundingView(base({ fallback: today }));
    expect(v2.notice?.offerFallback).toBe(false);
    expect(v2.status).toBe("waiting"); // Predict's faucet is still asked again
    const v3 = fundingView(base({ fallback: today, faucetRetryAt: null }));
    expect(v3.status).toBe("error");
    expect(v3.notice).not.toBeNull(); // still says why

    // An empty test-funds wallet, an RPC hiccup: the keeper's words, and worth asking again.
    expect(fallbackAnswer(503, { ok: false, error: TEST_FUNDS_COPY.walletShort, retryAfter: 600 })).toEqual({ phase: "refused", error: TEST_FUNDS_COPY.walletShort, retryable: true });
    // A send that failed on the way, or no words at all: §4.6's "busy right now", never RPC internals.
    expect(fallbackAnswer(502, { ok: false, error: "Sending test funds failed: Blockhash not found" })).toEqual({ phase: "refused", error: BOTH_FAILED, retryable: true });
    expect(fallbackAnswer(500, null)).toEqual({ phase: "refused", error: BOTH_FAILED, retryable: true });
    expect(BOTH_FAILED).toBe("Test funds are busy right now. Try again in a minute.");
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

  it("property: a wallet the faucet refused is never waiting in silence, and is red only when nothing is pending", () => {
    const statuses: WalletStatus[] = ["unfunded", "funding", "ready", "error"];
    const fallbacks: FallbackState[] = [
      FALLBACK_IDLE,
      { phase: "sending", error: null, retryable: false },
      { phase: "sent", error: null, retryable: false },
      { phase: "refused", error: "busy", retryable: true },
      { phase: "refused", error: "already claimed", retryable: false },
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
          if (v.status === "waiting" || (v.status === "error" && rawStatus === "error")) expect(v.notice).not.toBeNull();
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

describe("the one button and the toast (src/lib/funding.ts testFundsOffer)", () => {
  const offer = (over: Partial<Parameters<typeof testFundsOffer>[0]> = {}) =>
    testFundsOffer({ balances: { sol: 0, usdc: 0 }, coverCostUsdc: 12.5, keeperOffline: false, fallback: FALLBACK_IDLE, noticeUp: false, ...over });

  it("on offer whenever the balance is under what one cover costs", () => {
    expect(offer()).toBe(true);
    expect(offer({ balances: { sol: 0.05, usdc: 12.49 } })).toBe(true);
    expect(offer({ balances: { sol: 0.05, usdc: 12.5 } })).toBe(false);
    expect(offer({ balances: { sol: 0.05, usdc: 40 } })).toBe(false);
  });

  it("with no quote on screen the line is one claim (100 mUSDC); never above it (the keeper refuses a wallet holding 100)", () => {
    expect(lowFundsUsdc(null)).toBe(100);
    expect(lowFundsUsdc(0)).toBe(100);
    expect(lowFundsUsdc(Number.NaN)).toBe(100);
    expect(lowFundsUsdc(12.5)).toBe(12.5);
    expect(lowFundsUsdc(250)).toBe(100);
    expect(offer({ coverCostUsdc: null, balances: { sol: 0.05, usdc: 99 } })).toBe(true);
    expect(offer({ coverCostUsdc: 250, balances: { sol: 0.05, usdc: 120 } })).toBe(false);
  });

  it("one button only: not while a funding notice carries it, not with the keeper offline, not on an unread balance, not once a claim landed", () => {
    expect(offer({ noticeUp: true })).toBe(false);
    expect(offer({ keeperOffline: true })).toBe(false);
    expect(offer({ balances: null })).toBe(false);
    expect(offer({ fallback: { phase: "sent", error: null, retryable: false } })).toBe(false);
    // While a claim is on its way the button stays, as "Getting test funds…", even past the line.
    expect(offer({ fallback: { phase: "sending", error: null, retryable: false }, balances: { sol: 1, usdc: 500 } })).toBe(true);
    // A refusal stays under the button while the wallet is still short.
    expect(offer({ fallback: { phase: "refused", error: "x", retryable: false } })).toBe(true);
  });

  it("the toast says what landed, and only what landed", () => {
    expect(testFundsToast({ usdc: 100, sol: 0.02 })).toBe("Liqback sent 100 test mUSDC and 0.02 SOL for fees to this wallet.");
    expect(testFundsToast({ usdc: 100, sol: 0 })).toBe("Liqback sent 100 test mUSDC to this wallet.");
    expect(grantOf({ ok: true, sent: true, usdc: 100, sol: 0.02, grant: { usdc: 100, sol: 0.02 }, sig: "s" })).toEqual({ usdc: 100, sol: 0.02 });
    expect(grantOf({ ok: true, grant: { usdc: 100 } })).toEqual({ usdc: 100, sol: 0 });
    expect(grantOf({ ok: true })).toBeNull();
    expect(grantOf({ ok: false, error: "x" })).toBeNull();
    expect(grantOf(null)).toBeNull();
  });
});

describe("where the button and the numbers live (source pins)", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(p), "utf8");

  it("the README's and docs/TECHNICAL.md's figures are the code's", () => {
    const readme = read("README.md").replace(/\s+/g, " ");
    const tech = read("docs/TECHNICAL.md").replace(/\s+/g, " ");
    expect(tech).toContain(`sends ${TEST_FUNDS_USDC} test mUSDC and ${TEST_FUNDS_SOL} SOL for fees instead`);
    expect(tech).toContain(`sends it ${TEST_FUNDS_USDC} test mUSDC, and ${TEST_FUNDS_SOL} SOL for fees to a wallet holding less`);
    expect(tech).toContain(
      `one claim per wallet per 24 hours, ${TEST_FUNDS_PER_IP_DAY} per network (a hashed IP, kept 24 hours) and ${TEST_FUNDS_GLOBAL_DAY} in all per 24 hours`,
    );
    expect(tech).toContain(`claims left, amber under ${TEST_FUNDS_WARN_CLAIMS}`);
    expect(readme).not.toMatch(/250 test mUSDC/);
    expect(tech).not.toMatch(/250 test mUSDC/);
  });

  it("the card's test-funds button is an outline key, so Activate Liqback stays the card's one filled key (§1.1)", () => {
    const offer = read("src/components/TestFundsOffer.tsx");
    expect(offer).toContain('className="key key-outline w-full px-3 py-2.5 text-[13.5px]"');
    expect(offer).not.toContain("key-primary");
  });

  it("the guide's Test funds step, docs/TECHNICAL.md's try-it and the guide spec name the same claim: 100 mUSDC + 0.02 SOL, one per wallet per 24 hours", () => {
    const claim = `${TEST_FUNDS_USDC} test mUSDC and ${TEST_FUNDS_SOL} SOL for fees, one claim per wallet per 24 hours`;
    const step = getCoveredSteps(guideNumbers()).find((s) => s.title === "Test funds.");
    expect(step?.body).toContain(`Liqback sends ${claim}.`);
    expect(read("docs/TECHNICAL.md").replace(/\s+/g, " ")).toContain(`sends ${TEST_FUNDS_USDC} test mUSDC and ${TEST_FUNDS_SOL} SOL for fees instead, one claim per wallet per 24 hours.`);
    expect(read("docs/GUIDE_AND_TOUR_SPEC.md").replace(/\s+/g, " ")).toContain(`Liqback sends ${claim}`);
    expect(TEST_FUNDS_WALLET_SECS).toBe(24 * 3600);
  });

  it("the cover card and the wallet menu carry the button; the pill shows the toast; Activate stays live on a faucet refusal (§4.6)", () => {
    const card = read("src/components/CoverCard.tsx");
    expect(card).toMatch(/<TestFundsOffer\s+variant="card"/);
    // Finding 6: held only while Liqback's own funds are on their way, when the key is the one that asked for them.
    expect(card).toMatch(/const blocked = busy \|\| funding \|\| !cover\.insurable \|\| !q \|\| keeperDown \|\| \(fundFirst && fallbackSending\) \|\| full;/);
    expect(card).toMatch(/noFunds \? \(fund\.notice\?\.offerFallback \? fund\.getTestFunds : retryFunding\)/);
    expect(card).toMatch(/setCoverCost\(premium\)/);
    const pill = read("src/components/WalletPill.tsx");
    expect(pill).toMatch(/<TestFundsOffer\s+variant="menu"/);
    expect(pill).toMatch(/<TestFundsToast\s*\/>/);
    expect(pill).toContain('funding: "Getting test funds…"');
  });

  it("both routes hand the keeper who asked, so the per-network limit applies", () => {
    expect(read("src/app/api/cover/faucet/route.ts")).toMatch(/sendTestFunds\(parsed\.data\.wallet,\s+callerFromRequest\(req\)\)/);
    expect(read("keeper/server.ts")).toMatch(/sendTestFunds\(parsed\.data\.wallet,\s+callerOf\(req\)\)/);
  });

  it("claims are signed by the test-funds wallet alone, never the keeper's", () => {
    const core = read("keeper/core.ts");
    const body = core.slice(core.indexOf("export async function sendTestFunds"));
    expect(body).toMatch(/sendAndConfirmTransaction\(connection,\s+tx,\s+\[signer\.wallet\]/);
    expect(body).not.toMatch(/\[env\.keypair\]/);
    expect(read("keeper/indexer.ts")).toMatch(/testFundsWallet\(kp\.secretKey\)\.publicKey\.toBase58\(\)/);
  });
});
