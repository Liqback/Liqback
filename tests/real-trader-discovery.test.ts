/**
 * "Try a real trader": how the list is found (scripts/find-real-traders.ts). The parsing is checked
 * against two recorded responses, one from Phoenix's fills feed and one from Solana's public RPC.
 * No live HTTP here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIQUIDATION_INSTRUCTION } from "@/config/tape";
import { isSolanaAddress } from "@/lib/engine/guards";
import {
  candidateOf,
  describeCandidate,
  fillSignatures,
  formatListFile,
  interleave,
  NEARLY_GONE_PCT,
  orderCandidates,
  txSigners,
  type Candidate,
} from "@/lib/engine/real-trader-discovery";
import type { FillsPage } from "@/lib/tape/tape";
import type { PerpPosition, Side, Sym } from "@/lib/types";

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8")) as T;
const FILLS = fixture<FillsPage>("phoenix-fills-recent.json");
const TX = fixture<{ result: unknown }>("solana-tx-phoenix-order.json");

const pos = (id: string, symbol: Sym, side: Side, liqPrice: number | null, distanceToLiqPct: number | null, marginShared?: number): PerpPosition => ({
  id,
  source: "phoenix-live",
  authority: "a",
  symbol,
  side,
  sizeBase: 1,
  notionalUsd: 56,
  entryPrice: 56,
  markPrice: 56,
  oraclePrice: 56,
  leverage: 10,
  collateralUsd: 5.6,
  liqPrice,
  distanceToLiqPct,
  unrealizedPnlUsd: 0,
  ...(marginShared ? { marginShared } : {}),
});

describe("a recorded fills page", () => {
  it("names no trader: a row carries its transaction's signature and nothing about who traded", () => {
    expect(FILLS.data).toHaveLength(5);
    for (const row of FILLS.data) {
      expect(Object.keys(row).sort()).toEqual(["baseQty", "instructionType", "marketSymbol", "price", "quoteQty", "timestamp", "transactionSignature"]);
    }
  });

  it("gives its distinct transactions, newest first (two fills of one order are one transaction)", () => {
    const sigs = fillSignatures(FILLS);
    expect(sigs).toHaveLength(4);
    expect(sigs[0]).toBe(FILLS.data[0].transactionSignature);
    expect(FILLS.data[1].transactionSignature).toBe(sigs[0]);
    expect(sigs).toEqual([...new Set(FILLS.data.map((f) => f.transactionSignature))]);
  });

  it("leaves a liquidation out (its signer is the liquidator), and anything that is not a signature", () => {
    const row = FILLS.data[0];
    const page: FillsPage = {
      hasMore: false,
      data: [
        { ...row, instructionType: LIQUIDATION_INSTRUCTION, transactionSignature: FILLS.data[2].transactionSignature },
        { ...row, transactionSignature: "short" },
        { ...row, transactionSignature: undefined as unknown as string },
        FILLS.data[3],
      ],
    };
    expect(fillSignatures(page)).toEqual([FILLS.data[3].transactionSignature]);
    expect(fillSignatures({ data: null as unknown as [], hasMore: false })).toEqual([]);
  });
});

describe("a recorded Solana transaction of that fill", () => {
  it("its one signer is the account that placed the order", () => {
    const signers = txSigners(TX.result);
    expect(signers).toEqual(["BdHBxJjFrR8Ra6wQfp3P5VyinXm7u2EcJ1CRwtN38BBA"]);
    expect(isSolanaAddress(signers[0])).toBe(true);
  });

  it("takes exactly the signing keys, not the rest of the accounts", () => {
    const keys = ["11111111111111111111111111111112", "BdHBxJjFrR8Ra6wQfp3P5VyinXm7u2EcJ1CRwtN38BBA", "2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok"];
    const tx = (n: unknown) => ({ transaction: { message: { accountKeys: keys, header: { numRequiredSignatures: n } } } });
    expect(txSigners(tx(2))).toEqual(keys.slice(0, 2));
    expect(txSigners(tx(0))).toEqual([]);
    expect(txSigners(tx("x"))).toEqual([]);
  });

  it("an answer that is not a transaction gives no one", () => {
    expect(txSigners(null)).toEqual([]);
    expect(txSigners({})).toEqual([]);
    expect(txSigners({ transaction: { message: { accountKeys: "nope", header: { numRequiredSignatures: 1 } } } })).toEqual([]);
    expect(txSigners({ transaction: { message: { accountKeys: ["not-an-address"], header: { numRequiredSignatures: 1 } } } })).toEqual([]);
  });
});

describe("interleave", () => {
  it("takes one from each market in turn and drops repeats", () => {
    expect(interleave([["a", "b", "c"], ["x"], ["b", "y"]])).toEqual(["a", "x", "b", "y", "c"]);
    expect(interleave([])).toEqual([]);
  });
});

describe("candidateOf: an account is listed only for a position the page would open", () => {
  it("describes the position the page's own pick rule takes", () => {
    const c = candidateOf("acct", [
      pos("far", "BTC", "long", 30000, 36),
      pos("none", "ETH", "long", null, null),
      pos("near", "SOL", "short", 57.97, 2.5, 3),
    ]);
    expect(c).toEqual({ authority: "acct", tier: 1, symbol: "SOL", side: "short", liqPrice: 57.97, distancePct: 2.5, shared: 3, alsoQualifying: 1 });
  });

  it("no position with a real liquidation price: not a candidate", () => {
    expect(candidateOf("acct", [pos("none", "SOL", "long", null, null), pos("cross", "BTC", "short", 691553, 1368)])).toBeNull();
    expect(candidateOf("acct", [])).toBeNull();
  });
});

const cand = (authority: string, tier: 1 | 2, symbol: Sym, side: Side, distancePct: number, shared = 1): Candidate => ({
  authority,
  tier,
  symbol,
  side,
  liqPrice: 50,
  distancePct,
  shared,
  alsoQualifying: 0,
});

describe("orderCandidates", () => {
  it("within reach of liquidation cover first, isolated before shared collateral", () => {
    const out = orderCandidates([
      cand("t2-iso", 2, "SOL", "long", 30),
      cand("t1-shared", 1, "SOL", "long", 5, 4),
      cand("t2-shared", 2, "SOL", "long", 40, 2),
      cand("t1-iso", 1, "SOL", "long", 9),
    ]);
    expect(out.map((c) => c.authority)).toEqual(["t1-iso", "t1-shared", "t2-iso", "t2-shared"]);
  });

  it("mixes assets and sides: one from each in turn, nearer liquidation first", () => {
    const out = orderCandidates([
      cand("sol-long-8", 1, "SOL", "long", 8),
      cand("sol-long-3", 1, "SOL", "long", 3),
      cand("sol-long-5", 1, "SOL", "long", 5),
      cand("btc-short-4", 1, "BTC", "short", 4),
      cand("eth-long-6", 1, "ETH", "long", 6),
    ]);
    expect(out.map((c) => c.authority)).toEqual(["btc-short-4", "eth-long-6", "sol-long-3", "sol-long-5", "sol-long-8"]);
  });

  it("a position about to be liquidated goes behind the others of its group", () => {
    expect(NEARLY_GONE_PCT).toBe(1.5);
    const out = orderCandidates([cand("gone-soon", 1, "SOL", "long", 0.4), cand("steady", 1, "SOL", "long", 6)]);
    expect(out.map((c) => c.authority)).toEqual(["steady", "gone-soon"]);
  });

  it("drops no one and adds no one", () => {
    const all = [cand("a", 1, "SOL", "long", 2), cand("b", 2, "BTC", "short", 50, 3), cand("c", 1, "ETH", "short", 14, 2)];
    expect(orderCandidates(all).map((c) => c.authority).sort()).toEqual(["a", "b", "c"]);
  });
});

describe("the list file it prints", () => {
  const A = "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU";
  const B = "DLwkVqaTFqsWFqA3m2ptuMFibTcyx54AzKuF2P1gGcr7";
  const FIX = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";

  it("says what each account held, the way the list's comments do", () => {
    expect(describeCandidate({ ...cand(A, 1, "SOL", "short", 2.5), liqPrice: 57.97 })).toBe("isolated SOL short, liquidation 57.97 (2.5% away)");
    expect(describeCandidate({ ...cand(A, 1, "BTC", "short", 1.2), liqPrice: 44003.4 })).toBe("isolated BTC short, liquidation 44,003 (1.2% away)");
    expect(describeCandidate({ ...cand(B, 2, "SOL", "short", 87.1, 2), liqPrice: 105.76 })).toBe(
      "SOL short sharing collateral with one other position, liquidation 105.76 (87% away)",
    );
    expect(describeCandidate({ ...cand(B, 2, "ETH", "long", 84, 3), alsoQualifying: 2 })).toBe(
      "ETH long sharing collateral with two other positions, liquidation 50 (84% away); two more with a liquidation price",
    );
  });

  it("is the whole config file: the read time and marks, each account under its comment, the fixture last", () => {
    const file = formatListFile({
      readAt: "2026-12-07 ~22:10 CST",
      marks: { SOL: 59.38, BTC: 47098, ETH: 1438.9 },
      candidates: [{ ...cand(A, 1, "SOL", "short", 2.5), liqPrice: 57.97 }, cand(B, 2, "SOL", "short", 87, 2), cand(FIX, 2, "SOL", "long", 60, 70)],
      fixture: { authority: FIX, comment: "the e2e fixture" },
    });
    expect(file).toContain("Recorded 2026-12-07 ~22:10 CST (marks SOL 59.38, BTC 47,098, ETH 1,438.9):");
    expect(file).toContain("1 with liquidation within 15% of the mark, 1 further away, and the e2e fixture.");
    const listed = [...file.matchAll(/^\s+"([1-9A-HJ-NP-Za-km-z]{32,44})",$/gm)].map((m) => m[1]);
    expect(listed, "the fixture is listed once, last, even when it qualified on its own").toEqual([A, B, FIX]);
    expect(file).toMatch(/\/\/ isolated SOL short, liquidation 57\.97 \(2\.5% away\)\s+"HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU",/);
    expect(file.startsWith("/**")).toBe(true);
    expect(file).toContain("export const REAL_TRADERS: readonly string[] = [");
    expect(file.trimEnd().endsWith("];")).toBe(true);
  });
});
