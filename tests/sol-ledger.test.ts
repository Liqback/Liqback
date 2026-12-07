/**
 * MASTER_DEV_HANDOFF §2 B4: every change to the keeper's SOL is recorded, one move per transaction,
 * read from the keeper's own signatures (keeper/sol-ledger.ts). The Dec 6 gap (0.048 SOL between
 * 6:59 and 7:08 AM CST, no event) was four 0.012 SOL fee grants; the ledger names them. Pure: the RPC
 * is a fake that returns recorded shapes.
 */
import { describe, expect, it } from "vitest";
import { PublicKey, type Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";
import {
  addSolMoves,
  moveKind,
  programInstructions,
  readSolMoves,
  SOL_LEDGER_MAX_PAGES,
  SOL_LEDGER_MAX_READS,
  SOL_LEDGER_PAGE,
  SOL_LEDGER_READ_GAP_MS,
  SOL_MOVES_KEEP_SECS,
  solMoveOf,
  solSpend,
  type SolMove,
} from "../keeper/sol-ledger";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const PM_AMM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const BURNER = "39VZiuXrNVtV6qkJjGg3vuMjtF8QGpAXk1g1cWDy1Yk9";
const OTHER = "4XASCd2sMfyptisv74yQs3ZT9oKpBiXWaWmbrzGbmNdd";
const cst = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 6, h + 6, m, s) / 1000;

type Ix = ParsedTransactionWithMeta["transaction"]["message"]["instructions"][number];
const key = (k: string) => ({ pubkey: new PublicKey(k), signer: false, writable: true });

function tx(o: {
  keys?: string[];
  pre: number[];
  post: number[];
  fee?: number;
  ixs?: Ix[];
  logs?: string[];
  ts?: number;
  err?: unknown;
}): Pick<ParsedTransactionWithMeta, "blockTime" | "meta" | "transaction"> {
  return {
    blockTime: o.ts ?? cst(7, 0),
    meta: {
      fee: o.fee ?? 5000,
      preBalances: o.pre,
      postBalances: o.post,
      logMessages: o.logs ?? [],
      err: (o.err ?? null) as never,
      innerInstructions: [],
      preTokenBalances: [],
      postTokenBalances: [],
    },
    transaction: { signatures: ["s"], message: { accountKeys: (o.keys ?? [KEEPER]).map(key), instructions: o.ixs ?? [], recentBlockhash: "x" } },
  } as unknown as Pick<ParsedTransactionWithMeta, "blockTime" | "meta" | "transaction">;
}

const transferIx = (to: string, lamports: number): Ix =>
  ({ program: "system", programId: new PublicKey("11111111111111111111111111111111"), parsed: { type: "transfer", info: { source: KEEPER, destination: to, lamports } } }) as unknown as Ix;
const memoIx = (text: string): Ix =>
  ({ program: "spl-memo", programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), parsed: text }) as unknown as Ix;
const ataIx = (): Ix =>
  ({ program: "spl-associated-token-account", programId: new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"), parsed: { type: "createIdempotent", info: {} } }) as unknown as Ix;
const pmLogs = (...names: string[]) => names.flatMap((n) => [`Program ${PM_AMM} invoke [1]`, `Program log: Instruction: ${n}`, `Program ${PM_AMM} success`]);

const none = () => false;
const noPause = async () => {};

describe("which instructions pm-AMM ran", () => {
  it("reads the instruction names under pm-AMM's invoke, not other programs'", () => {
    const logs = [
      `Program ${PM_AMM} invoke [1]`,
      "Program log: Instruction: CreateMarket",
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
      "Program log: Instruction: InitializeMint2",
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
      `Program ${PM_AMM} success`,
      "Program ComputeBudget111111111111111111111111111111 invoke [1]",
      "Program ComputeBudget111111111111111111111111111111 success",
      `Program ${PM_AMM} invoke [1]`,
      "Program log: Instruction: AddLiquidity",
      `Program ${PM_AMM} success`,
    ];
    expect(programInstructions(logs, PM_AMM)).toEqual(["CreateMarket", "AddLiquidity"]);
    expect(programInstructions(null, PM_AMM)).toEqual([]);
  });

  it("names a transaction by what it did", () => {
    const k = (o: Partial<Parameters<typeof moveKind>[0]>) => moveKind({ ix: [], memos: [], transfersOut: 0, createsTokenAccount: false, ...o });
    expect(k({ ix: ["CreateMarket", "AddLiquidity"] })).toBe("pool-open");
    expect(k({ ix: ["ResolveMarket"] })).toBe("resolve");
    expect(k({ ix: ["ClaimWinnings"] })).toBe("claim");
    expect(k({ ix: ["WithdrawLiquidity"] })).toBe("liquidity");
    expect(k({ ix: ["Swap"] })).toBe("trade");
    expect(k({ memos: ["ABG-TOUCH/1|ABG:SOL:UP:61.9600:1796608954|px=61.98"] })).toBe("touch-receipt");
    expect(k({ transfersOut: 1 })).toBe("transfer");
    expect(k({ createsTokenAccount: true })).toBe("token-account");
    expect(k({ memos: ["ABG-EPOCH/1|…"] })).toBe("memo");
    expect(k({})).toBe("other");
  });
});

describe("one move per keeper transaction", () => {
  it("a fee grant: 0.012 SOL to a burner the gas log knows, plus the fee", () => {
    // Recorded: 06:59:48 CST Dec 6, sig 5iQY1y3z…, keeper −0.012005 SOL, a new account +0.012.
    const t = tx({ keys: [KEEPER, BURNER, "11111111111111111111111111111111"], pre: [13_834_000_000, 0, 1], post: [13_821_995_000, 12_000_000, 1], ixs: [transferIx(BURNER, 12_000_000)], ts: cst(6, 59, 48) });
    const m = solMoveOf("5iQY1y3z", t, KEEPER, PM_AMM, (w) => w === BURNER);
    expect(m).toEqual({ sig: "5iQY1y3z", ts: cst(6, 59, 48), sol: -0.012005, feeSol: 0.000005, kind: "fee-grant", to: BURNER });
    // The same transfer to a wallet that never had a grant (a test wallet's top-up) is named a transfer.
    expect(solMoveOf("x", t, KEEPER, PM_AMM, none)?.kind).toBe("transfer");
  });

  it("a pool opened: rent and fee, with pm-AMM's instructions", () => {
    const t = tx({ pre: [10_000_000_000], post: [9_972_000_000], logs: pmLogs("CreateMarket", "AddLiquidity") });
    expect(solMoveOf("c", t, KEEPER, PM_AMM, none)).toMatchObject({ sol: -0.028, feeSol: 0.000005, kind: "pool-open", ix: ["CreateMarket", "AddLiquidity"] });
  });

  it("a touch receipt, a token account, a resolution", () => {
    expect(solMoveOf("t", tx({ pre: [10e9], post: [10e9 - 5000], ixs: [memoIx("ABG-TOUCH/1|ABG:SOL:UP:61.9600:1796608954|px=61.98|src")] }), KEEPER, PM_AMM, none)?.kind).toBe("touch-receipt");
    expect(solMoveOf("a", tx({ pre: [10e9], post: [10e9 - 2_044_280], ixs: [ataIx()] }), KEEPER, PM_AMM, none)).toMatchObject({ kind: "token-account", sol: -0.00204428 });
    expect(solMoveOf("r", tx({ pre: [10e9], post: [10e9 - 5000], logs: pmLogs("ResolveMarket") }), KEEPER, PM_AMM, none)?.kind).toBe("resolve");
  });

  it("SOL in (a faucet, a refill) is a move too, positive; a failed transaction still costs its fee", () => {
    const refill = solMoveOf("in", tx({ keys: [OTHER, KEEPER], pre: [5e9, 10e9], post: [3e9 - 5000, 12e9], ixs: [] }), KEEPER, PM_AMM, none);
    expect(refill).toMatchObject({ sol: 2, feeSol: 0 });
    expect(solMoveOf("f", tx({ pre: [10e9], post: [10e9 - 5000], err: { InstructionError: [0, "Custom"] } }), KEEPER, PM_AMM, none)).toMatchObject({ sol: -0.000005, failed: true });
  });

  it("nothing when the keeper's SOL did not change, or it is not in the transaction", () => {
    expect(solMoveOf("z", tx({ keys: [OTHER, KEEPER], pre: [1e9, 10e9], post: [1e9 - 5000, 10e9] }), KEEPER, PM_AMM, none)).toBeNull();
    expect(solMoveOf("n", tx({ keys: [OTHER], pre: [1e9], post: [1e9 - 5000] }), KEEPER, PM_AMM, none)).toBeNull();
  });
});

describe("the ledger and its sums", () => {
  const grant = (ts: number, sig: string): SolMove => ({ sig, ts, sol: -0.012005, feeSol: 0.000005, kind: "fee-grant", to: BURNER });

  it("the Dec 6 gap: 13.834 SOL at 6:59 and 13.786 at 7:08 is four fee grants", () => {
    // The keeper's own signatures 6:58:38–7:00:23 CST: seven system transfers of 0.012 SOL to new wallets.
    const seven = [cst(6, 58, 38), cst(6, 59, 5), cst(6, 59, 7), cst(6, 59, 48), cst(6, 59, 50), cst(7, 0, 0), cst(7, 0, 23)].map((ts, i) => grant(ts, `g${i}`));
    const log = addSolMoves([], seven, cst(7, 8));
    const after = log.filter((m) => m.ts > cst(6, 59, 30) && m.ts <= cst(7, 8));
    expect(after).toHaveLength(4);
    expect(after.reduce((s, m) => s - m.sol, 0)).toBeCloseTo(0.048, 3);
    const s = solSpend(log, cst(7, 8));
    expect(s.byKind["fee-grant"]).toEqual({ count: 7, sol: 0.084035 });
    expect(s.outSol).toBeCloseTo(0.084035, 9);
    expect(s.recent[0].sig).toBe("g6");
  });

  it("keeps 7 days, no duplicates, oldest first", () => {
    const now = cst(12, 0);
    const old = grant(now - SOL_MOVES_KEEP_SECS - 1, "old");
    const a = grant(now - 100, "a");
    const b = grant(now - 50, "b");
    expect(addSolMoves([b, old], [a, b], now).map((m) => m.sig)).toEqual(["a", "b"]);
  });

  it("sums out and in apart, over at most a day, and says how long it has been reading", () => {
    const now = cst(12, 0);
    const moves: SolMove[] = [
      { sig: "p", ts: now - 3600, sol: -0.028, feeSol: 0.000005, kind: "pool-open" },
      { sig: "i", ts: now - 1800, sol: 1.5, feeSol: 0, kind: "other" },
      { sig: "g", ts: now - 60, sol: -0.012005, feeSol: 0.000005, kind: "fee-grant" },
      { sig: "y", ts: now - 2 * 86_400, sol: -1, feeSol: 0, kind: "transfer" },
    ];
    const s = solSpend(moves, now);
    expect(s).toMatchObject({ hours: 24, outSol: 0.040005, inSol: 1.5, since: now - 2 * 86_400 });
    expect(s.byKind).toEqual({ "pool-open": { count: 1, sol: 0.028 }, "fee-grant": { count: 1, sol: 0.012005 } });
    expect(s.recent.map((m) => m.sig)).toEqual(["g", "p"]);
    // A ledger started 2 h ago covers 2 h, not a day; an empty one has read nothing yet.
    expect(solSpend(moves.slice(0, 3), now).hours).toBe(1);
    expect(solSpend([], now)).toEqual({ hours: 0, outSol: 0, inSol: 0, byKind: {}, recent: [], since: null });
  });
});

describe("reading the keeper's transactions", () => {
  const sigInfo = (signature: string, blockTime: number) => ({ signature, blockTime, slot: 1, err: null, memo: null });

  function fakeConnection(sigs: { signature: string; blockTime: number }[], txs: Record<string, ReturnType<typeof tx> | null | Error>) {
    const calls: { until?: string; before?: string }[] = [];
    const c = {
      getSignaturesForAddress: async (_k: PublicKey, o: { until?: string; before?: string; limit?: number }) => {
        calls.push({ until: o.until, before: o.before });
        // Newest first, newer than `until`, older than `before`.
        let list = [...sigs].sort((a, b) => b.blockTime - a.blockTime);
        if (o.until) list = list.slice(0, list.findIndex((s) => s.signature === o.until));
        if (o.before) list = list.slice(list.findIndex((s) => s.signature === o.before) + 1);
        return list.slice(0, o.limit ?? 1000).map((s) => sigInfo(s.signature, s.blockTime));
      },
      getParsedTransaction: async (s: string) => {
        const t = txs[s];
        if (t instanceof Error) throw t;
        return t ?? null;
      },
    };
    return { connection: c as unknown as Connection, calls };
  }

  it("reads only what is new since the cursor, oldest first, and moves the cursor to the newest read", async () => {
    const now = cst(8, 0);
    const sigs = [
      { signature: "s1", blockTime: now - 300 },
      { signature: "s2", blockTime: now - 200 },
      { signature: "s3", blockTime: now - 100 },
    ];
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts, logs: pmLogs("ResolveMarket") });
    const { connection, calls } = fakeConnection(sigs, { s1: t(now - 300), s2: t(now - 200), s3: t(now - 100) });
    const r = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: "s1", now, granted: none, pause: noPause });
    expect(r.moves.map((m) => m.sig)).toEqual(["s2", "s3"]);
    expect(r.cursor).toBe("s3");
    expect(calls[0].until).toBe("s1");
  });

  it("stops at a transaction the RPC cannot return yet, so the next pass resumes there", async () => {
    const now = cst(8, 0);
    const sigs = [
      { signature: "s1", blockTime: now - 300 },
      { signature: "s2", blockTime: now - 200 },
      { signature: "s3", blockTime: now - 100 },
    ];
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts });
    const { connection } = fakeConnection(sigs, { s1: t(now - 300), s2: null, s3: t(now - 100) });
    const r = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: null, now, granted: none, pause: noPause });
    expect(r.moves.map((m) => m.sig)).toEqual(["s1"]);
    expect(r.cursor).toBe("s1");
  });

  it("the first pass reads back a day, no further", async () => {
    const now = cst(8, 0);
    const sigs = [
      { signature: "ancient", blockTime: now - 2 * 86_400 },
      { signature: "today", blockTime: now - 600 },
    ];
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts });
    const { connection } = fakeConnection(sigs, { ancient: t(now - 2 * 86_400), today: t(now - 600) });
    const r = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: null, now, granted: none, pause: noPause });
    expect(r.moves.map((m) => m.sig)).toEqual(["today"]);
    expect(r.cursor).toBe("today");
    expect(r.full).toBe(true);
  });

  it("says when more were waiting than a pass reads, and /state shows that gap for a day", async () => {
    const now = cst(8, 0);
    const sigs = Array.from({ length: SOL_LEDGER_PAGE * SOL_LEDGER_MAX_PAGES + 5 }, (_, i) => ({ signature: `n${i}`, blockTime: now - 5000 + i }));
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts });
    const txs = Object.fromEntries(sigs.map((s) => [s.signature, t(s.blockTime)]));
    const { connection } = fakeConnection([{ signature: "c", blockTime: now - 9000 }, ...sigs], { ...txs });
    const r = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: "c", now, granted: none, pause: noPause });
    expect(r.full).toBe(false);
    // The 5 oldest are past reach; of the 500 it found, it reads the oldest SOL_LEDGER_MAX_READS this pass.
    expect(r.moves).toHaveLength(SOL_LEDGER_MAX_READS);
    expect(r.cursor).toBe(sigs[5 + SOL_LEDGER_MAX_READS - 1].signature);
    expect(r.waiting).toBe(SOL_LEDGER_PAGE * SOL_LEDGER_MAX_PAGES - SOL_LEDGER_MAX_READS);
    expect(solSpend(r.moves, now, { gapAt: now }).gapAt).toBe(now);
    expect(solSpend(r.moves, now + 86_401, { gapAt: now }).gapAt).toBeUndefined();
  });

  it("reads at most SOL_LEDGER_MAX_READS a pass, oldest first, pausing between reads; the next pass carries on", async () => {
    const now = cst(18, 0);
    const n = SOL_LEDGER_MAX_READS + 50;
    const sigs = Array.from({ length: n }, (_, i) => ({ signature: `b${i}`, blockTime: now - 20_000 + i * 10 }));
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts });
    const { connection } = fakeConnection(sigs, Object.fromEntries(sigs.map((s) => [s.signature, t(s.blockTime)])));
    const pauses: number[] = [];
    const pause = async (ms: number) => {
      pauses.push(ms);
    };
    const first = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: null, now, granted: none, pause });
    expect(first.moves.map((m) => m.sig)).toEqual(sigs.slice(0, SOL_LEDGER_MAX_READS).map((s) => s.signature));
    expect(first.cursor).toBe(`b${SOL_LEDGER_MAX_READS - 1}`);
    expect(first.readTo).toBe(sigs[SOL_LEDGER_MAX_READS - 1].blockTime);
    expect(first.waiting).toBe(50);
    expect(first.full).toBe(true);
    // A pause before every read but the first, none longer or shorter than the gap.
    expect(pauses).toHaveLength(SOL_LEDGER_MAX_READS - 1);
    expect(new Set(pauses)).toEqual(new Set([SOL_LEDGER_READ_GAP_MS]));

    const next = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: first.cursor, now, granted: none, pause });
    expect(next.moves.map((m) => m.sig)).toEqual(sigs.slice(SOL_LEDGER_MAX_READS).map((s) => s.signature));
    expect(next.waiting).toBe(0);
    expect(next.cursor).toBe(`b${n - 1}`);
    expect(addSolMoves(first.moves, next.moves, now)).toHaveLength(n);
  });

  it("a read the RPC refuses ends the pass and keeps what it read; the next pass resumes there (Dec 6, 429 on the first live pass)", async () => {
    const now = cst(18, 3);
    const sigs = ["s1", "s2", "s3", "s4"].map((signature, i) => ({ signature, blockTime: now - 400 + i * 100 }));
    const t = (ts: number) => tx({ pre: [10e9], post: [10e9 - 5000], ts });
    const ok = Object.fromEntries(sigs.map((s) => [s.signature, t(s.blockTime)]));
    const refused = new Error('429 Too Many Requests: {"code": 429, "message":"Too many requests for a specific RPC call"}');
    const { connection } = fakeConnection(sigs, { ...ok, s3: refused });
    const r = await readSolMoves({ connection, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: null, now, granted: none, pause: noPause });
    expect(r.moves.map((m) => m.sig)).toEqual(["s1", "s2"]);
    expect(r.cursor).toBe("s2");
    expect(r.readTo).toBe(sigs[1].blockTime);
    expect(r.waiting).toBe(2);
    expect(r.refused).toMatch(/429/);

    const again = fakeConnection(sigs, ok).connection;
    const next = await readSolMoves({ connection: again, keeper: new PublicKey(KEEPER), pmAmm: PM_AMM, cursor: r.cursor, now, granted: none, pause: noPause });
    expect(next.moves.map((m) => m.sig)).toEqual(["s3", "s4"]);
    expect(next.waiting).toBe(0);
    expect(next.refused).toBeUndefined();
  });

  it("while transactions wait, the sums say how far they go; caught up, they say nothing of it", () => {
    const now = cst(18, 3);
    const moves: SolMove[] = [{ sig: "a", ts: now - 80_000, kind: "pool-open", sol: -0.0278, feeSol: 0.000005 }];
    expect(solSpend(moves, now, { behind: { readTo: now - 80_000, waiting: 380 } }).behind).toEqual({ readTo: now - 80_000, waiting: 380 });
    expect(solSpend(moves, now, { behind: null }).behind).toBeUndefined();
    expect(solSpend(moves, now).behind).toBeUndefined();
  });
});
