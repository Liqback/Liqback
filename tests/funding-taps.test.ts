/**
 * A tap to trade is never dropped (src/lib/funding.ts `fundingTaps`, driven by src/lib/use-funding.ts).
 *
 * The fault (train 2's desktop run, e2e/resilience.spec.ts "faucet rate limit"): a brand-new wallet tapped
 * "Try it now" while its first balance read was still in flight. `requestFunds` asked the faucet only for a
 * wallet already "unfunded", so the tap did nothing, the read then said 0.00 mUSDC, and nothing funded until a
 * second tap. Now a tap that arrives before the balance is known waits for the read and acts on its result:
 * funds if low, does nothing if funded, says "Balance unavailable" if every read fails. A second tap during the
 * wait joins it: one read, one faucet ask.
 *
 * The wallet below is a model of the wallet hooks (src/lib/burner-wallet.ts `useLazyBurner`, the same rules in
 * src/lib/use-solflare.ts, reads from src/lib/use-balance-reads.ts): `refresh` joins the read in flight or
 * starts one, the first good read settles the status ("unfunded" when low, else "ready"), a read whose re-reads
 * all fail leaves it "error" with no balances, and `fund` reads again and asks the faucet only if low, one run
 * at a time. After every change of the wallet's status the test calls `settle`, as the hook's effect does.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WalletStatus } from "@/lib/burner-wallet";
import { isLow } from "@/lib/balances";
import type { Balances } from "@/lib/pmamm-kit/burner";
import { BALANCE_READ_FAILED } from "@/lib/use-balance-reads";
import { FALLBACK_IDLE, fundingTaps, fundingView, settledAction, tapAction, type TapWallet } from "@/lib/funding";

const LOW: Balances = { usdc: 0, sol: 0 };
const FUNDED: Balances = { usdc: 1000, sol: 0.05 };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => (resolve = r));
  return { p, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A wallet whose reads the test answers by hand: `answer(balances)` or `answer(null)` (every re-read refused). */
function modelWallet(key = "Wallet1111") {
  const taps = fundingTaps();
  const w = {
    key,
    status: "loading" as WalletStatus,
    balances: null as Balances | null,
    error: null as string | null,
    refused: false,
    /** The chain: what a fresh read inside `fund` sees. */
    onChain: LOW as Balances,
    settleOnRead: true,
    reads: 0,
    faucetAsks: 0,
    fundCalls: 0,
    inflightRead: null as null | { p: Promise<void>; answer: (b: Balances | null) => void },
    inflightFund: null as Promise<void> | null,
  };
  const state = (): TapWallet => ({ key: w.key, status: w.status, refused: w.refused });
  const setStatus = (s: WalletStatus) => {
    w.status = s;
    taps.settle(state(), io); // the hook's effect on a status change
  };
  const refresh = (): Promise<void> => {
    if (w.inflightRead) return w.inflightRead.p; // joins the read in flight
    w.reads += 1;
    const d = deferred<Balances | null>();
    const p = d.p.then((b) => {
      w.inflightRead = null;
      if (b) {
        w.balances = b;
        if (w.settleOnRead) {
          w.settleOnRead = false;
          w.error = null;
          setStatus(isLow(b) ? "unfunded" : "ready");
        }
      } else if (w.settleOnRead) {
        w.error = BALANCE_READ_FAILED;
        setStatus("error");
      }
    });
    w.inflightRead = { p, answer: d.resolve };
    return p;
  };
  const fund = (): Promise<void> => {
    w.fundCalls += 1;
    if (w.inflightFund) return w.inflightFund; // one funding run at a time
    w.settleOnRead = false;
    setStatus("funding");
    const p = (async () => {
      await tick();
      const before = w.onChain; // topUp: read, then ask only if low
      if (isLow(before)) {
        w.faucetAsks += 1;
        w.onChain = FUNDED;
      }
      w.balances = w.onChain;
      setStatus("ready");
    })().finally(() => (w.inflightFund = null));
    w.inflightFund = p;
    return p;
  };
  const io = { refresh, fund };
  return {
    w,
    taps,
    /** The page loads: the wallet hook's first read starts. */
    load: () => void refresh(),
    /** "Try it now" / Activate: the hook's `requestFunds`, then its effect (the tap bumps `tapSeq`). */
    tap: () => {
      taps.tap(state(), io);
      taps.settle(state(), io);
    },
    /** The read in flight answers. */
    answer: async (b: Balances | null) => {
      w.inflightRead?.answer(b);
      await tick();
      await tick();
    },
    view: () =>
      fundingView({
        rawStatus: w.status,
        balances: w.balances,
        rawError: w.error,
        lastFund: null,
        wanted: true,
        faucetRetryAt: null,
        fallback: FALLBACK_IDLE,
        gasError: null,
        keeperOffline: false,
        clock: (s) => `@${s}`,
      }),
  };
}

describe("a tap that arrives while the first balance read is in flight waits for it, then acts on it", () => {
  it("the read says low: the faucet is asked once, after the read, never before", async () => {
    const m = modelWallet();
    m.load();
    m.w.onChain = LOW;
    m.tap();
    expect(m.w.status).toBe("loading");
    expect(m.taps.waits(m.w.key)).toBe(true);
    expect(m.w.fundCalls).toBe(0); // nothing asked while the balance is not known
    expect(m.w.reads).toBe(1); // the tap joined the page's read, it did not start a second
    await m.answer(LOW);
    await m.w.inflightFund;
    expect(m.w.faucetAsks).toBe(1);
    expect(m.w.status).toBe("ready");
    expect(m.taps.waits(m.w.key)).toBe(false);
  });

  it("the read says funded: nothing asks a faucet, and the tap is done", async () => {
    const m = modelWallet();
    m.load();
    m.w.onChain = FUNDED;
    m.tap();
    await m.answer(FUNDED);
    expect(m.w.status).toBe("ready");
    expect(m.w.fundCalls).toBe(0);
    expect(m.w.faucetAsks).toBe(0);
    expect(m.taps.waits(m.w.key)).toBe(false);
  });

  it("every read is refused: the wallet says Balance unavailable and nothing is asked; the next good read acts on the tap", async () => {
    const m = modelWallet();
    m.load();
    m.tap();
    await m.answer(null); // the read and all its re-reads refused by the devnet RPC
    expect(m.w.status).toBe("error");
    expect(m.view().status).toBe("unavailable");
    expect(m.w.fundCalls).toBe(0);
    expect(m.w.faucetAsks).toBe(0);
    // Still waiting, not dropped: the next read that works (the wallet's own watch, or another tap) settles it.
    expect(m.taps.waits(m.w.key)).toBe(true);
    m.w.onChain = LOW;
    m.tap(); // a tap now starts a read (none is in flight)
    expect(m.w.reads).toBe(2);
    await m.answer(LOW);
    await m.w.inflightFund;
    expect(m.w.faucetAsks).toBe(1);
  });

  it("a second tap during the wait joins it: one read, one faucet ask, not two", async () => {
    const m = modelWallet();
    m.load();
    m.w.onChain = LOW;
    m.tap();
    m.tap();
    expect(m.w.reads).toBe(1);
    expect(m.w.fundCalls).toBe(0);
    await m.answer(LOW);
    expect(m.w.fundCalls).toBe(1);
    m.tap(); // a third tap while the funding run is going: nothing more
    await m.w.inflightFund;
    expect(m.w.fundCalls).toBe(1);
    expect(m.w.faucetAsks).toBe(1);
  });
});

describe("the taps' other cases are as before", () => {
  it("a wallet already read as low is funded on the tap itself", async () => {
    const m = modelWallet();
    m.load();
    m.w.onChain = LOW;
    await m.answer(LOW);
    expect(m.w.status).toBe("unfunded");
    expect(m.w.fundCalls).toBe(0); // a page view that never taps asks nothing
    m.tap();
    expect(m.w.fundCalls).toBe(1);
    await m.w.inflightFund;
    expect(m.w.faucetAsks).toBe(1);
  });

  it("a wallet the faucet refused is left to its retry timer; a ready or funding wallet is left alone", () => {
    const w = (status: WalletStatus, refused = false): TapWallet => ({ key: "W", status, refused });
    expect(tapAction(w("error", true))).toBe("none");
    expect(tapAction(w("ready"))).toBe("none");
    expect(tapAction(w("funding"))).toBe("none");
    expect(tapAction(w("unfunded"))).toBe("fund");
    expect(tapAction(w("loading"))).toBe("read");
    expect(tapAction(w("error"))).toBe("read");
    expect(tapAction({ key: null, status: "unfunded", refused: false })).toBe("none");
    expect(settledAction(w("unfunded"))).toBe("fund");
    expect(settledAction(w("ready"))).toBe("done");
    expect(settledAction(w("funding"))).toBe("done");
    expect(settledAction(w("error", true))).toBe("done");
    expect(settledAction(w("loading"))).toBe("wait");
    expect(settledAction(w("error"))).toBe("wait");
  });

  it("a tap that waits for one wallet never funds another (a wallet switch)", () => {
    const taps = fundingTaps();
    let funds = 0;
    const io = { refresh: () => Promise.resolve(), fund: () => (funds += 1, Promise.resolve()) };
    taps.tap({ key: "A", status: "loading", refused: false }, io);
    taps.settle({ key: "B", status: "unfunded", refused: false }, io);
    expect(funds).toBe(0);
    expect(taps.waits("A")).toBe(true);
    expect(taps.waits("B")).toBe(false);
  });

  it("the hook drives the taps: requestFunds taps, and an effect settles on every status change and every tap", () => {
    const src = fs.readFileSync(path.resolve("src/lib/use-funding.ts"), "utf8");
    expect(src).toMatch(/const \[taps\] = useState\(fundingTaps\);/);
    expect(src).toMatch(/taps\.tap\(\{ key: walletKey, status: rawStatus, refused \}, \{ refresh: rawRefresh, fund: rawFund \}\);/);
    expect(src).toMatch(/taps\.settle\(\{ key: walletKey, status: rawStatus, refused \}, \{ fund: rawFund \}\);\s+\}, \[taps, walletKey, rawStatus, refused, rawFund, tapSeq\]\);/);
    // The old rule, which dropped a tap on a wallet still loading, is gone.
    expect(src).not.toMatch(/if \(rawStatus === "unfunded" \|\| \(rawStatus === "error" && !refused\)\) void rawFund\(\);/);
  });
});
