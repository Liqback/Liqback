/**
 * "Try a real trader": how the list is found (scripts/find-real-traders.ts). The parsing is checked
 * against three recorded responses: Phoenix's fills feed, Solana's public RPC, and Phoenix's list of
 * one account's open positions. No live HTTP here.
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
  DUST_MARGIN_USD,
  HELD_HOURS,
  interleave,
  NEARLY_GONE_PCT,
  openedAtOf,
  orderCandidates,
  txSigners,
  type Candidate,
} from "@/lib/engine/real-trader-discovery";
import type { FillsPage } from "@/lib/tape/tape";
import type { PerpPosition, Side, Sym } from "@/lib/types";

const fixture = <T,>(name: string): T => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8")) as T;
const FILLS = fixture<FillsPage>("phoenix-fills-recent.json");
const TX = fixture<{ result: unknown }>("solana-tx-phoenix-order.json");
const OPEN_POSITIONS = fixture<{ data: unknown[] }>("phoenix-user-positions-open.json");

const NOW = Date.parse("2026-12-08T04:00:00Z");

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
  collateralUsd: 56,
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
  it("takes one from each market in turn and drops repeats: each transaction is looked up once", () => {
    expect(interleave([["a", "b", "c"], ["x"], ["b", "y"]])).toEqual(["a", "x", "b", "y", "c"]);
    expect(interleave([])).toEqual([]);
  });
});

describe("candidateOf: an account is listed only for a position the page would open", () => {
  it("describes the position the page's own pick rule takes", () => {
    const c = candidateOf("acct", [
      pos("acct:0:BTC", "BTC", "long", 30000, 36),
      pos("acct:1:ETH", "ETH", "long", null, null),
      pos("acct:2:SOL", "SOL", "short", 57.97, 2.5, 3),
    ]);
    expect(c).toEqual({
      authority: "acct",
      tier: 1,
      symbol: "SOL",
      side: "short",
      liqPrice: 57.97,
      distancePct: 2.5,
      shared: 3,
      alsoQualifying: 1,
      collateralUsd: 56,
      subaccount: 2,
    });
  });

  it("no position with a real liquidation price: not a candidate", () => {
    expect(candidateOf("acct", [pos("acct:0:SOL", "SOL", "long", null, null), pos("acct:0:BTC", "BTC", "short", 691553, 1368)])).toBeNull();
    expect(candidateOf("acct", [])).toBeNull();
  });

  it("every position under the $10 of margin cover needs: not a candidate (the list never offers a refusal)", () => {
    const small = { ...pos("acct:0:SOL", "SOL", "short", 57.97, 2.5), collateralUsd: 2.14 };
    expect(candidateOf("acct", [small])).toBeNull();
    // A coverable one beside it is listed, and the small one does not count as also qualifying.
    const c = candidateOf("acct", [small, pos("acct:1:BTC", "BTC", "long", 30000, 36)]);
    expect(c).toMatchObject({ tier: 2, symbol: "BTC", alsoQualifying: 0 });
  });
});

describe("a recorded list of one account's open positions", () => {
  it("says when the position was opened: same market, side and subaccount", () => {
    expect(openedAtOf(OPEN_POSITIONS, { symbol: "SOL", side: "long", subaccount: 0 })).toBe("2026-12-08T03:21:55Z");
    expect(openedAtOf(OPEN_POSITIONS, { symbol: "BTC", side: "short", subaccount: 0 })).toBe("2026-12-07T15:03:19Z");
  });

  it("no such open position: no date, and none is guessed", () => {
    expect(openedAtOf(OPEN_POSITIONS, { symbol: "ETH", side: "long", subaccount: 0 })).toBeNull();
    expect(openedAtOf(OPEN_POSITIONS, { symbol: "SOL", side: "short", subaccount: 0 })).toBeNull();
    expect(openedAtOf(OPEN_POSITIONS, { symbol: "SOL", side: "long", subaccount: 1 })).toBeNull();
    expect(openedAtOf(null, { symbol: "SOL", side: "long", subaccount: 0 })).toBeNull();
    expect(openedAtOf({ data: "nope" }, { symbol: "SOL", side: "long", subaccount: 0 })).toBeNull();
    const closed = { data: [{ marketSymbol: "SOL", side: "long", subaccountIndex: 0, status: "closed", openedAt: "2026-12-01T00:00:00Z" }] };
    expect(openedAtOf(closed, { symbol: "SOL", side: "long", subaccount: 0 })).toBeNull();
  });
});

const cand = (authority: string, tier: 1 | 2, symbol: Sym, side: Side, distancePct: number, shared = 1, more: Partial<Candidate> = {}): Candidate => ({
  authority,
  tier,
  symbol,
  side,
  liqPrice: 50,
  distancePct,
  shared,
  alsoQualifying: 0,
  collateralUsd: 0,
  subaccount: 0,
  ...more,
});

describe("orderCandidates: within reach of liquidation cover first", () => {
  it("then the backstop; isolated before shared collateral among the first", () => {
    const out = orderCandidates(
      [cand("t2-b", 2, "SOL", "long", 30), cand("t1-shared", 1, "SOL", "long", 5, 4), cand("t2-a", 2, "SOL", "long", 40, 2), cand("t1-iso", 1, "SOL", "long", 9)],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["t1-iso", "t1-shared", "t2-a", "t2-b"]);
  });

  it("mixes assets and sides: one from each in turn; with equal margins, nearer liquidation first", () => {
    const out = orderCandidates(
      [
        cand("sol-long-8", 1, "SOL", "long", 8),
        cand("sol-long-3", 1, "SOL", "long", 3),
        cand("sol-long-5", 1, "SOL", "long", 5),
        cand("btc-short-4", 1, "BTC", "short", 4),
        cand("eth-long-6", 1, "ETH", "long", 6),
      ],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["btc-short-4", "eth-long-6", "sol-long-3", "sol-long-5", "sol-long-8"]);
  });

  it("in one market and side, the larger margin leads: a position worth showing", () => {
    const out = orderCandidates(
      [
        cand("dust-near", 1, "SOL", "long", 2, 1, { collateralUsd: 9 }),
        cand("whale-far", 1, "SOL", "long", 12, 1, { collateralUsd: 40_000 }),
        cand("mid", 1, "SOL", "long", 6, 1, { collateralUsd: 800 }),
        cand("whale-gone-soon", 1, "SOL", "long", 0.6, 1, { collateralUsd: 90_000 }),
      ],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["whale-far", "mid", "dust-near", "whale-gone-soon"]);
  });

  it("a position about to be liquidated goes behind the others of its group", () => {
    expect(NEARLY_GONE_PCT).toBe(1.5);
    const out = orderCandidates([cand("gone-soon", 1, "SOL", "long", 0.4), cand("steady", 1, "SOL", "long", 6)], NOW);
    expect(out.map((c) => c.authority)).toEqual(["steady", "gone-soon"]);
  });

  it("keeps at most tier1Max of them, so the backstop is reached in good time; the backstop is never cut here", () => {
    const many = Array.from({ length: 30 }, (_, i) => cand(`t1-${String(i).padStart(2, "0")}`, 1, "SOL", "long", 2 + i * 0.1));
    const out = orderCandidates([...many, cand("t2", 2, "BTC", "long", 40)], NOW, 24);
    expect(out).toHaveLength(25);
    expect(out.slice(0, 24).every((c) => c.tier === 1)).toBe(true);
    expect(out[24].authority).toBe("t2");
  });

  it("drops no one and adds no one without a cap", () => {
    const all = [cand("a", 1, "SOL", "long", 2), cand("b", 2, "BTC", "short", 50, 3), cand("c", 1, "ETH", "short", 14, 2)];
    expect(orderCandidates(all, NOW).map((c) => c.authority).sort()).toEqual(["a", "b", "c"]);
  });
});

describe("orderCandidates: the backstop is ordered by how likely the position is still there tomorrow", () => {
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

  it("open for more than a day first, then unknown or newer; the larger margin first in each", () => {
    expect(HELD_HOURS).toBe(24);
    const out = orderCandidates(
      [
        cand("new-rich", 2, "SOL", "short", 18, 1, { collateralUsd: 90_000, openedAt: hoursAgo(2) }),
        cand("unknown-age", 2, "SOL", "short", 18, 1, { collateralUsd: 50_000, openedAt: null }),
        cand("held-small", 2, "BTC", "long", 40, 1, { collateralUsd: 300, openedAt: hoursAgo(80) }),
        cand("held-rich", 2, "ETH", "long", 60, 1, { collateralUsd: 12_000, openedAt: hoursAgo(25) }),
        cand("not-asked", 2, "SOL", "long", 22, 1, { collateralUsd: 70_000 }),
      ],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["held-rich", "held-small", "new-rich", "not-asked", "unknown-age"]);
  });

  it("dust goes last however long it has been held: the backstop leads with positions worth showing", () => {
    expect(DUST_MARGIN_USD).toBe(25);
    const out = orderCandidates(
      [
        cand("held-dust", 2, "SOL", "short", 30, 1, { collateralUsd: 3, openedAt: hoursAgo(300) }),
        cand("new-real", 2, "SOL", "short", 30, 1, { collateralUsd: 25, openedAt: hoursAgo(1) }),
        cand("held-real", 2, "SOL", "short", 30, 1, { collateralUsd: 400, openedAt: hoursAgo(30) }),
        cand("new-dust", 2, "SOL", "short", 30, 1, { collateralUsd: 24.99 }),
      ],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["held-real", "new-real", "new-dust", "held-dust"]);
  });

  it("exactly a day counts as held; a date that is not a date does not", () => {
    const out = orderCandidates(
      [cand("bad-date", 2, "SOL", "long", 20, 1, { collateralUsd: 900, openedAt: "soon" }), cand("a-day", 2, "SOL", "long", 20, 1, { collateralUsd: 100, openedAt: hoursAgo(24) })],
      NOW,
    );
    expect(out.map((c) => c.authority)).toEqual(["a-day", "bad-date"]);
  });
});

describe("the list file it prints", () => {
  const A = "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU";
  const B = "DLwkVqaTFqsWFqA3m2ptuMFibTcyx54AzKuF2P1gGcr7";
  const FIX = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";

  it("says what each account held, the way the list's comments do", () => {
    expect(describeCandidate({ ...cand(A, 1, "SOL", "short", 2.5), liqPrice: 57.97 })).toBe("isolated SOL short, liquidation 57.97 (2.5% away)");
    expect(describeCandidate({ ...cand(A, 1, "BTC", "short", 1.2), liqPrice: 44003.4 })).toBe("isolated BTC short, liquidation 44,003 (1.2% away)");
    expect(describeCandidate({ ...cand(A, 1, "ETH", "short", 3.9), liqPrice: 1494.26 })).toBe("isolated ETH short, liquidation 1,494.3 (3.9% away)");
    expect(describeCandidate({ ...cand(B, 2, "SOL", "short", 87.1, 2), liqPrice: 105.76 })).toBe(
      "SOL short sharing collateral with one other position, liquidation 105.76 (87% away)",
    );
    expect(describeCandidate({ ...cand(B, 2, "ETH", "long", 84, 3), alsoQualifying: 2 })).toBe(
      "ETH long sharing collateral with two other positions, liquidation 50 (84% away); two more with a liquidation price",
    );
  });

  it("adds the margin and the day the position was opened when Phoenix gave them", () => {
    expect(describeCandidate(cand(A, 2, "BTC", "long", 27, 1, { liqPrice: 34327, collateralUsd: 5210.4, openedAt: "2026-12-01T09:30:00Z" }))).toBe(
      "isolated BTC long, liquidation 34,327 (27% away), margin $5,210, open since 2026-12-01",
    );
    expect(describeCandidate(cand(A, 2, "BTC", "long", 27, 1, { liqPrice: 34327, collateralUsd: 88.5, openedAt: null }))).toBe(
      "isolated BTC long, liquidation 34,327 (27% away), margin $89",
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
    expect(file).toMatch(/\/\/ The backstop\. [^\r\n]+\s+\/\/ SOL short sharing collateral with one other position/);
    expect(file.startsWith("/**")).toBe(true);
    expect(file).toContain("export const REAL_TRADERS: readonly string[] = [");
    expect(file.trimEnd().endsWith("];")).toBe(true);
  });
});
