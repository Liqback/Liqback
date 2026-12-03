import { describe, expect, it } from "vitest";
import { PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { classify, repairEvents } from "../keeper/classify";
import type { PolicyEvent } from "@/lib/types";
import pool from "./fixtures/pmamm-pool-txs.json";

// Real devnet transactions of one demo pool (ABG:SOL:DN:64.8800:1796323153:D, 3 Dec 2026):
// the keeper opens and seeds it, a wallet buys cover twice and, as an underwriter,
// deposits $50 and takes it back out twice (withdrawLiquidity, then redeemPair).
type Row = (typeof pool.txs)[number];
const USDC = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const END_TS = 1_796_323_153;
const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";

const firstSwap = pool.txs.find((t) => t.instructions.includes("Swap")) as Row;
const gained = (t: Row, mint: string) => {
  const sum = (rows: Row["preTokenBalances"]) => rows.filter((r) => r.owner === t.signers[0] && r.mint === mint).reduce((n, r) => n + Number(r.uiTokenAmount.uiAmountString), 0);
  return sum(t.postTokenBalances) - sum(t.preTokenBalances);
};
// The outcome mint a cover buy pays out in is YES; the pool's other outcome mint is NO.
const outcomeMints = [...new Set(pool.txs.flatMap((t) => t.postTokenBalances.map((r) => r.mint)))].filter((m) => m !== USDC);
const YES = outcomeMints.find((m) => gained(firstSwap, m) > 1) as string;
const NO = outcomeMints.find((m) => m !== YES) as string;
const MINTS = { yes: YES, no: NO, usdc: USDC };
const MARKET = { pda: pool.market, endTs: END_TS };

const asTx = (t: Row, over: { blockTime?: number; err?: unknown } = {}): ParsedTransactionWithMeta =>
  ({
    blockTime: over.blockTime ?? t.blockTime,
    meta: { err: over.err ?? null, preTokenBalances: t.preTokenBalances, postTokenBalances: t.postTokenBalances },
    transaction: { message: { accountKeys: t.signers.map((s) => ({ pubkey: new PublicKey(s), signer: true, writable: true })) } },
  }) as unknown as ParsedTransactionWithMeta;

const run = (t: Row, over?: { blockTime?: number; err?: unknown }) => classify(asTx(t, over), t.sig, MARKET, MINTS);
const byIx = (ix: string) => pool.txs.filter((t) => t.instructions.join("+") === ix);

describe("classifying real pool transactions into feed events", () => {
  it("the fixture holds what the tests rely on", () => {
    expect(outcomeMints).toHaveLength(2);
    expect(byIx("Swap")).toHaveLength(2);
    expect(byIx("RedeemPair")).toHaveLength(2);
    expect(byIx("WithdrawLiquidity")).toHaveLength(2);
  });

  it("a cover purchase is a buy: premium paid, YES received", () => {
    const ev = run(byIx("Swap")[0]);
    expect(ev).toMatchObject({ kind: "buy", market: pool.market });
    expect(ev!.usdc).toBeCloseTo(9.70197, 5);
    expect(ev!.yes).toBeCloseTo(250.159229, 5);
  });

  it("deposits are lp-deposit, for the keeper's seed and for an underwriter", () => {
    expect(run(byIx("InitializeMarket+DepositLiquidity")[0])).toMatchObject({ kind: "lp-deposit", wallet: KEEPER, usdc: 2330, yes: 0 });
    for (const t of byIx("DepositLiquidity")) expect(run(t)).toMatchObject({ kind: "lp-deposit", usdc: 50, yes: 0 });
  });

  it("an underwriter cashing out YES+NO pairs is a withdrawal, never 'sold cover' (regression)", () => {
    for (const t of byIx("RedeemPair")) {
      const ev = run(t);
      expect(ev?.kind).toBe("lp-withdraw");
      expect(ev!.usdc).toBeCloseTo(49.999999, 5);
      expect(ev!.yes).toBe(0);
    }
    // After expiry it is still not a claim of cover.
    expect(run(byIx("RedeemPair")[0], { blockTime: END_TS + 60 })?.kind).toBe("lp-withdraw");
  });

  it("the withdrawal step that only hands back tokens is not an event", () => {
    for (const t of byIx("WithdrawLiquidity")) expect(run(t)).toBeNull();
  });

  it("volume and cover sold come out right for the whole pool", () => {
    const events = pool.txs.map((t) => run(t)).filter((e): e is PolicyEvent => e !== null);
    const kinds = events.map((e) => e.kind);
    expect(kinds).toEqual(["lp-deposit", "buy", "lp-deposit", "lp-withdraw", "buy", "lp-deposit", "lp-withdraw"]);
    const trades = events.filter((e) => e.kind === "buy" || e.kind === "sell");
    expect(trades.reduce((n, e) => n + e.usdc, 0)).toBeCloseTo(9.70197 + 15.105969, 5); // was inflated by $100 of withdrawals
    const outstanding = events.reduce((n, e) => n + (e.kind === "buy" ? e.yes : e.kind === "sell" ? -e.yes : 0), 0);
    expect(outstanding).toBeCloseTo(500.325174, 5); // was 400.33: withdrawals subtracted as if cover had been sold
  });

  it("a failed transaction is never an event", () => {
    expect(run(byIx("Swap")[0], { err: { InstructionError: [0, "Custom"] } })).toBeNull();
  });
});

describe("selling cover back and claiming (synthetic balance changes)", () => {
  const WALLET = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
  const bal = (mint: string, ui: string) => ({ accountIndex: 1, mint, owner: WALLET, uiTokenAmount: { uiAmountString: ui, uiAmount: Number(ui), decimals: 6, amount: "0" } });
  const tx = (pre: ReturnType<typeof bal>[], post: ReturnType<typeof bal>[], blockTime: number) =>
    ({
      blockTime,
      meta: { err: null, preTokenBalances: pre, postTokenBalances: post },
      transaction: { message: { accountKeys: [{ pubkey: new PublicKey(WALLET), signer: true, writable: true }] } },
    }) as unknown as ParsedTransactionWithMeta;

  it("YES out, USDC in before expiry is a sell at the pool's price", () => {
    const ev = classify(tx([bal(YES, "250"), bal(USDC, "100")], [bal(YES, "0"), bal(USDC, "131.5")], END_TS - 100), "s", MARKET, MINTS);
    expect(ev).toMatchObject({ kind: "sell", yes: 250, usdc: 31.5 });
  });

  it("YES out, USDC in at or after expiry is a claim", () => {
    const ev = classify(tx([bal(YES, "250"), bal(USDC, "100")], [bal(YES, "0"), bal(USDC, "350")], END_TS), "s", MARKET, MINTS);
    expect(ev).toMatchObject({ kind: "claim", yes: 250, usdc: 250 });
  });

  it("a NO-side purchase is not cover and is not counted as a deposit", () => {
    const ev = classify(tx([bal(NO, "0"), bal(USDC, "100")], [bal(NO, "40"), bal(USDC, "62")], END_TS - 100), "s", MARKET, MINTS);
    expect(ev).toBeNull();
  });
});

describe("repairing events stored before the fix", () => {
  const e = (kind: PolicyEvent["kind"], yes: number, usdc: number): PolicyEvent => ({ sig: "s", market: pool.market, wallet: "w", ts: END_TS - 50, kind, yes, usdc });

  it("a 'sell' at exactly $1.00 per YES was a pair redemption", () => {
    const events = [e("sell", 49.999998999999946, 49.99999899999989), e("sell", 250, 31.5), e("buy", 250.16, 9.7), e("claim", 250.15, 250.15)];
    expect(repairEvents(events)).toBe(1);
    expect(events.map((x) => x.kind)).toEqual(["lp-withdraw", "sell", "buy", "claim"]);
    expect(events[0].yes).toBe(0);
    expect(repairEvents(events)).toBe(0); // idempotent
  });
});
