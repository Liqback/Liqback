/**
 * keeper/confirm.ts: the keeper's one paced reader of signature statuses (see the Dec 7, 2026 lock-out
 * in its header). The rules, each tested here against a fake RPC with fake time and no network:
 * - every confirmation in flight shares one status call;
 * - at most STATUS_MAX_READS calls in any 10 s, however many confirmations wait;
 * - a refused read is one HTTP call (no web3.js retry ladder) and the next waits out `retry-after`;
 * - a confirmation ends at its deadline whatever the RPC does;
 * - the websocket settles a confirmation without a status read where there is one.
 */
import { Keypair, SendTransactionError, SystemProgram, Transaction, TransactionExpiredTimeoutError, type Connection, type TransactionError } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONFIRM_DEADLINE_MS,
  confirmSignature,
  resetConfirmForTests,
  RETRY_AFTER_DEFAULT_MS,
  retryAfterMs,
  sendRawAndConfirm,
  STATUS_MAX_READS,
  STATUS_QUICK_GAP_MS,
  STATUS_WINDOW_MS,
  statusReadHold,
  TransactionFailedError,
  type ChainConnection,
  type ConfirmEnv,
} from "../keeper/confirm";
import { FAKE_RPC_URL, fakeRpc, type FakeRpc } from "./support/fake-rpc";
// Loaded with the file, not inside a test: a cold load of Anchor and the SDK behind keeper/chain.ts took
// longer than a test's 5 s in a full run (train 4's first full vitest, Dec 7), and no test should time its imports.
import { PacedProvider } from "../keeper/chain";
import { keypairWallet } from "../src/lib/pmamm-kit/burner";

const timerSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A chain connection double: no URL, so the reader reads through it; every status call is recorded. */
function double() {
  const d = {
    reads: [] as { atMs: number; sigs: string[] }[],
    /** signature → the error it landed with (null: none). Absent: not landed. */
    landed: new Map<string, unknown>(),
    refuse: false,
    hang: false,
    logs: null as string[] | null,
    sigN: 0,
    subs: new Map<number, { sig: string; cb: (r: { err: TransactionError | null }, ctx: unknown) => void }>(),
    removed: [] as number[],
  };
  const connection: ChainConnection = {
    getSignatureStatuses: async (sigs) => {
      d.reads.push({ atMs: Date.now(), sigs: [...sigs] });
      if (d.hang) return new Promise(() => undefined);
      if (d.refuse) throw new Error("429 Too Many Requests: Too many requests for a specific RPC call");
      return { value: sigs.map((s) => (d.landed.has(s) ? { err: d.landed.get(s) ?? null, confirmationStatus: "confirmed" } : null)) };
    },
    getTransaction: async () => (d.logs ? { meta: { logMessages: d.logs } } : null),
    sendRawTransaction: async () => `sent${++d.sigN}`,
  };
  const env: ConfirmEnv = { chain: () => ({ connection }), sleep: timerSleep };
  return { d, connection, env };
}

/** Follow a confirmation: how it ended and when. */
function follow(p: Promise<unknown>) {
  const out = { state: "pending" as "pending" | "confirmed" | "failed", error: null as unknown, atMs: 0 };
  p.then(
    () => Object.assign(out, { state: "confirmed", atMs: Date.now() }),
    (e: unknown) => Object.assign(out, { state: "failed", error: e, atMs: Date.now() }),
  );
  return out;
}

/** The most calls in any window of `windowMs`. */
function maxPerWindow(times: number[], windowMs: number): number {
  let max = 0;
  for (const t of times) max = Math.max(max, times.filter((u) => u >= t && u < t + windowMs).length);
  return max;
}

beforeEach(() => {
  // The reader's clock is performance.now(): fake it with the timers, so pacing is exact in the test.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  resetConfirmForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetConfirmForTests();
});

describe("one shared, paced status reader", () => {
  it("asks about every waiting signature in one call, and all of them settle from it", async () => {
    const { d, env } = double();
    const sigs = ["a", "b", "c", "d", "e"];
    for (const s of sigs) d.landed.set(s, null);
    const outs = sigs.map((s) => follow(confirmSignature(env, s)));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(d.reads).toHaveLength(1);
    expect(d.reads[0].sigs).toEqual(sigs);
    expect(outs.every((o) => o.state === "confirmed")).toBe(true);
    // Nothing waits: the reader stops asking.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(d.reads).toHaveLength(1);
  });

  it("never makes more than STATUS_MAX_READS calls in any 10 s, with 40 confirmations arriving over a minute and none landing", async () => {
    const { d, env } = double();
    const outs: ReturnType<typeof follow>[] = [];
    const starts: number[] = [];
    for (let i = 0; i < 40; i++) {
      starts.push(Date.now());
      outs.push(follow(confirmSignature(env, `never${i}`)));
      await vi.advanceTimersByTimeAsync(1_500);
    }
    await vi.advanceTimersByTimeAsync(CONFIRM_DEADLINE_MS + 1_000);
    expect(STATUS_MAX_READS).toBeLessThanOrEqual(6); // well under the public RPC's 10
    expect(maxPerWindow(d.reads.map((r) => r.atMs), STATUS_WINDOW_MS)).toBeLessThanOrEqual(STATUS_MAX_READS);
    // Each one ended at its own deadline, as web3.js's own confirm timeout does.
    outs.forEach((o, i) => {
      expect(o.state).toBe("failed");
      expect(o.error).toBeInstanceOf(TransactionExpiredTimeoutError);
      expect(o.atMs - starts[i]).toBeGreaterThanOrEqual(CONFIRM_DEADLINE_MS);
      expect(o.atMs - starts[i]).toBeLessThanOrEqual(CONFIRM_DEADLINE_MS + 300);
    });
    // And the reader went quiet once nothing was waiting.
    const total = d.reads.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(d.reads.length).toBe(total);
  });

  it("reads a quiet window quickly: a transaction that lands within two seconds is seen within about half a second of landing", async () => {
    const { d, env } = double();
    const out = follow(confirmSignature(env, "quick"));
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(1_000);
    d.landed.set("quick", null);
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.state).toBe("confirmed");
    expect(out.atMs - t0).toBeLessThanOrEqual(1_000 + STATUS_QUICK_GAP_MS);
  });

  it("a transaction that landed with an error fails its confirmation with that error", async () => {
    const { d, env } = double();
    d.landed.set("bad", { InstructionError: [4, { Custom: 6004 }] });
    const out = follow(confirmSignature(env, "bad"));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.state).toBe("failed");
    expect(out.error).toBeInstanceOf(TransactionFailedError);
    expect((out.error as TransactionFailedError).err).toEqual({ InstructionError: [4, { Custom: 6004 }] });
    expect((out.error as Error).message).toContain('"Custom":6004');
  });
});

describe("a deadline whatever the RPC does", () => {
  it("a status read that never answers does not hold a confirmation past its deadline", async () => {
    const { d, env } = double();
    d.hang = true;
    const out = follow(confirmSignature(env, "hung"));
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(CONFIRM_DEADLINE_MS + 500);
    expect(out.state).toBe("failed");
    expect(out.error).toBeInstanceOf(TransactionExpiredTimeoutError);
    expect(out.atMs - t0).toBeLessThanOrEqual(CONFIRM_DEADLINE_MS + 300);
    expect(maxPerWindow(d.reads.map((r) => r.atMs), STATUS_WINDOW_MS)).toBeLessThanOrEqual(STATUS_MAX_READS);
  });

  it("counts its own waits: where sleep returns at once (the keeper's tick tests) a transaction that never lands still times out, after a bounded number of reads", async () => {
    vi.useRealTimers();
    const { d, connection } = double();
    const env: ConfirmEnv = { chain: () => ({ connection }), sleep: async () => undefined };
    const started = Date.now();
    await expect(confirmSignature(env, "dropped")).rejects.toBeInstanceOf(TransactionExpiredTimeoutError);
    expect(Date.now() - started).toBeLessThan(2_000);
    // 30 s on the reader's own clock at no more than STATUS_MAX_READS per 10 s.
    expect(d.reads.length).toBeLessThanOrEqual(3 * STATUS_MAX_READS + 2);
  });

  it("a custom deadline is kept, and the error says the result is unknown", async () => {
    const { env } = double();
    const out = follow(confirmSignature(env, "slow", 5_000));
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(5_300);
    expect(out.state).toBe("failed");
    expect(out.atMs - t0).toBeGreaterThanOrEqual(5_000);
    expect((out.error as Error).message).toMatch(/not confirmed in 5\.00 seconds\. It is unknown if it succeeded or failed/);
  });
});

describe("a 429 on a status read (the reader's own connection, at the HTTP level)", () => {
  let rpc: FakeRpc;
  /** A chain handle with a URL: the reader builds its own connection to it, with web3.js's 429 retries off. */
  const urlEnv = (): ConfirmEnv => ({
    chain: () => ({
      rpcUrl: FAKE_RPC_URL,
      connection: {
        getSignatureStatuses: async () => {
          throw new Error("the reader must use its own connection, not the keeper's retrying one");
        },
        sendRawTransaction: async () => "unused",
      },
    }),
    sleep: timerSleep,
  });

  beforeEach(() => {
    rpc = fakeRpc({ limit: 10 });
    vi.stubGlobal("fetch", rpc.fetch);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("is one HTTP call, not web3.js's five, and the next read waits for the retry-after the RPC sent", async () => {
    rpc.state.retryAfterSecs = 4;
    rpc.state.refuseUntilMs = Date.now() + 3_000;
    rpc.land("tx");
    const out = follow(confirmSignature(urlEnv(), "tx"));
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(4_000 + STATUS_QUICK_GAP_MS - 1);
    // One refused call so far, and nothing since: no retry ladder (web3.js would have made 4 calls by now).
    expect(rpc.statusCalls().map((c) => [c.atMs - t0, c.refused])).toEqual([[STATUS_QUICK_GAP_MS, true]]);
    expect(console.error).not.toHaveBeenCalled(); // web3.js logs "Retrying after ..." when it retries
    await vi.advanceTimersByTimeAsync(1_000);
    const calls = rpc.statusCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1].refused).toBe(false);
    expect(calls[1].atMs - calls[0].atMs).toBeGreaterThanOrEqual(4_000);
    expect(calls[1].atMs - calls[0].atMs).toBeLessThanOrEqual(4_500);
    expect(out.state).toBe("confirmed");
  });

  it("waits 10 s when the 429 carries no retry-after", async () => {
    rpc.state.retryAfterSecs = null;
    rpc.state.refuseUntilMs = Date.now() + 1_000;
    rpc.land("tx");
    const out = follow(confirmSignature(urlEnv(), "tx"));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS + RETRY_AFTER_DEFAULT_MS - 1);
    expect(rpc.statusCalls()).toHaveLength(1);
    expect(out.state).toBe("pending");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(rpc.statusCalls()).toHaveLength(2);
    expect(out.state).toBe("confirmed");
  });

  it("an RPC that refuses for 18 s and counts refused calls: the keeper's own reads never keep its window full, and the landed transactions are recognised once it clears", async () => {
    rpc.state.refuseUntilMs = Date.now() + 18_000;
    rpc.land("a");
    rpc.land("b");
    rpc.land("c");
    const outs = ["a", "b", "c"].map((s) => follow(confirmSignature(urlEnv(), s)));
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(CONFIRM_DEADLINE_MS);
    // One call per retry-after while refused: 2 refused calls in 18 s, against a limit of 10 per 10 s.
    expect(rpc.refusedStatusCalls()).toBe(2);
    expect(rpc.maxStatusCallsPerWindow()).toBeLessThanOrEqual(2);
    expect(outs.every((o) => o.state === "confirmed")).toBe(true);
    expect(Math.max(...outs.map((o) => o.atMs)) - t0).toBeLessThan(CONFIRM_DEADLINE_MS);
    expect(rpc.statusCalls().every((c) => c.sigs === 3)).toBe(true);
  });

  it("reports the refusals for /health while they last, and clears when a read is answered", async () => {
    rpc.state.refuseUntilMs = Date.now() + 5_000;
    rpc.land("tx");
    expect(statusReadHold()).toBeNull();
    const out = follow(confirmSignature(urlEnv(), "tx"));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    const hold = statusReadHold();
    expect(hold).toMatchObject({ refused: 1 });
    expect(hold!.untilMs - hold!.lastMs).toBeGreaterThanOrEqual(10_000);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(out.state).toBe("confirmed");
    expect(statusReadHold()).toBeNull();
  });
});

describe("the websocket, where the connection has one", () => {
  function withSocket() {
    const { d, connection, env } = double();
    let id = 0;
    connection.onSignature = (sig, cb) => {
      d.subs.set(++id, { sig, cb });
      return id;
    };
    connection.removeSignatureListener = async (n) => void d.removed.push(n);
    return { d, env };
  }

  it("settles a confirmation without spending a status read, and does not remove a subscription that has fired", async () => {
    const { d, env } = withSocket();
    const out = follow(confirmSignature(env, "ws"));
    await vi.advanceTimersByTimeAsync(300);
    d.subs.get(1)!.cb({ err: null }, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(out.state).toBe("confirmed");
    expect(d.reads).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(d.reads).toHaveLength(0);
    expect(d.removed).toEqual([]);
  });

  it("reports the transaction's error, and removes the subscription when a status read or the deadline settles it first", async () => {
    const a = withSocket();
    const failed = follow(confirmSignature(a.env, "ws-bad"));
    a.d.subs.get(1)!.cb({ err: { InstructionError: [0, { Custom: 6000 }] } }, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(failed.error).toBeInstanceOf(TransactionFailedError);

    resetConfirmForTests();
    const b = withSocket();
    const timedOut = follow(confirmSignature(b.env, "ws-silent", 3_000));
    await vi.advanceTimersByTimeAsync(3_300);
    expect(timedOut.error).toBeInstanceOf(TransactionExpiredTimeoutError);
    expect(b.d.removed).toEqual([1]);
  });
});

describe("sendRawAndConfirm (every Anchor send of the keeper goes through it)", () => {
  it("returns the signature once the paced reader has seen it confirmed", async () => {
    const { d, env } = double();
    d.landed.set("sent1", null);
    const out = follow(sendRawAndConfirm(env, Buffer.from([1, 2, 3])));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.state).toBe("confirmed");
    expect(d.reads[0].sigs).toEqual(["sent1"]);
  });

  it("a transaction that lands with an error throws with the program logs, in the words the keeper's error mapping reads", async () => {
    const { d, env } = double();
    d.landed.set("sent1", { InstructionError: [1, { Custom: 6004 }] });
    d.logs = ["Program log: AnchorError occurred. Error Code: InsufficientLiquidity. Error Number: 6004.", "Program GV1F failed: custom program error: 0x1774"];
    const out = follow(sendRawAndConfirm(env, Buffer.from([1, 2, 3])));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.error).toBeInstanceOf(SendTransactionError);
    const message = (out.error as Error).message;
    expect(message).toContain("custom program error: 0x1774"); // mapAnchorError's rule
    expect(message).toContain('"Custom":6004'); // keeper/recycle-chain.ts customCode's rule
  });

  it("without readable logs it throws the transaction's error itself", async () => {
    const { d, env } = double();
    d.landed.set("sent1", { InstructionError: [1, { Custom: 6011 }] });
    const out = follow(sendRawAndConfirm(env, Buffer.from([1, 2, 3])));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.error).toBeInstanceOf(TransactionFailedError);
    expect((out.error as Error).message).toContain('"Custom":6011');
  });

  it("a send that fails (preflight) is thrown as it is, and nothing is confirmed", async () => {
    const { d, connection, env } = double();
    connection.sendRawTransaction = async () => {
      throw new Error("Simulation failed. custom program error: 0x1770");
    };
    await expect(sendRawAndConfirm(env, Buffer.from([1]))).rejects.toThrow(/custom program error: 0x1770/);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(d.reads).toHaveLength(0);
  });
});

describe("the keeper's Anchor provider (keeper/chain.ts PacedProvider)", () => {
  it("signs with the keeper's wallet, sends with Anchor's options, and confirms on the paced reader: web3.js's own confirm never runs", async () => {
    const kp = Keypair.generate();
    const { d, connection } = double();
    const sent: { raw: Buffer; opts: unknown }[] = [];
    const chainConnection = {
      ...connection,
      getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 }),
      sendRawTransaction: async (raw: Buffer, opts: unknown) => {
        sent.push({ raw: Buffer.from(raw), opts });
        return "anchor-sig";
      },
      confirmTransaction: async () => {
        throw new Error("web3.js's confirm must not run: it reads the status outside the paced reader");
      },
    };
    // No URL: the reader reads through this double.
    const provider = new PacedProvider(chainConnection as unknown as Connection, keypairWallet(kp), { commitment: "confirmed" }, "");
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: kp.publicKey, lamports: 0 }));
    const out = follow(provider.sendAndConfirm(tx));
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.state).toBe("pending"); // sent, not yet landed
    expect(sent).toHaveLength(1);
    expect(sent[0].opts).toMatchObject({ preflightCommitment: "confirmed" });
    expect((sent[0].opts as { skipPreflight?: boolean }).skipPreflight).toBeUndefined(); // preflight stays on, as before
    const signed = Transaction.from(sent[0].raw);
    expect(signed.feePayer?.equals(kp.publicKey)).toBe(true);
    expect(signed.verifySignatures()).toBe(true);
    d.landed.set("anchor-sig", null);
    await vi.advanceTimersByTimeAsync(STATUS_QUICK_GAP_MS);
    expect(out.state).toBe("confirmed");
    expect(d.reads.every((r) => r.sigs.length === 1 && r.sigs[0] === "anchor-sig")).toBe(true);
  });
});

describe("retry-after", () => {
  it("reads seconds or an HTTP date, and nothing else", () => {
    expect(retryAfterMs("10")).toBe(10_000);
    expect(retryAfterMs("0.5")).toBe(500);
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs("")).toBeNull();
    expect(retryAfterMs("-3")).toBeNull();
    expect(retryAfterMs("soon")).toBeNull();
    const now = Date.parse("2026-12-07T11:47:00Z");
    expect(retryAfterMs("Mon, 07 Dec 2026 11:47:10 GMT", now)).toBe(10_000);
  });
});
