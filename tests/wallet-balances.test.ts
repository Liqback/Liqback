/**
 * Wallet balance reads (src/lib/balances.ts, src/lib/use-balance-reads.ts, src/lib/funding.ts).
 *
 * `refresh()` runs after every trade as `void wallet.refresh()`: a devnet RPC refusal there must not escape
 * as an unhandled rejection (it failed wick-tape:75), and a failed re-read keeps the last good balances
 * rather than showing a made-up number. A failed mUSDC read throws, as a failed SOL read does: only a wallet
 * with no mUSDC account yet reads 0.
 *
 * A failed read (on load or after a trade) is read again with backoff, reads only and a bounded number of
 * times; until one read has succeeded the wallet's balance is "unavailable", never "No test funds yet" and
 * never 0 (the phone gate's crisis:69: the load-time read was refused and the pill said "No test funds yet").
 */
import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { Keypair, type Connection } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNoTokenAccount, readBalances, readBalancesWithBackoff, REREAD_DELAYS_MS } from "@/lib/balances";
import type { WalletStatus } from "@/lib/burner-wallet";
import { BALANCE_UNAVAILABLE_LINE, FALLBACK_IDLE, fundingView, type FundingInput } from "@/lib/funding";
import { walletSwitches } from "@/lib/use-balance-reads";

const owner = Keypair.generate().publicKey;
const rpc429 = () => Promise.reject(new Error("429 Too Many Requests: rate limited"));
const FUNDED = { getBalance: async () => 2_500_000_000, getTokenAccountBalance: async () => ({ value: { uiAmount: 12.5 } }) };

/** A connection with only the two reads `readBalances` makes. */
const conn = (c: { getBalance: () => Promise<number>; getTokenAccountBalance: () => Promise<unknown> }) => c as unknown as Connection;

/** A sleep that records each wait and returns at once. */
const recordedSleep = () => {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
};

const pathTo = (f: string) => path.resolve(__dirname, "..", f);
const readFile = (p: string) => fs.readFileSync(p, "utf8");
const src = (f: string) => readFile(pathTo(f));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("readBalances: a failed mUSDC read is not 0", () => {
  // web3.js's error for a token account that does not exist yet (SolanaJSONRPCError, code -32602).
  const noAccount = () => Promise.reject(new Error("failed to get token account balance: Invalid param: could not find account"));

  it("a wallet with no mUSDC account yet holds 0", async () => {
    const c = conn({ getBalance: async () => 12_000_000, getTokenAccountBalance: noAccount });
    await expect(readBalances(c, owner)).resolves.toEqual({ sol: 0.012, usdc: 0 });
    expect(isNoTokenAccount(new Error("failed to get token account balance: Invalid param: could not find account"))).toBe(true);
  });

  it("an RPC refusal on the mUSDC read throws (unavailable), never reads as an empty wallet", async () => {
    const c = conn({ getBalance: async () => 2_000_000_000, getTokenAccountBalance: rpc429 });
    await expect(readBalances(c, owner)).rejects.toThrow(/429/);
    expect(isNoTokenAccount(new Error("429 Too Many Requests: rate limited"))).toBe(false);
  });

  it("no wallet reads balances through the kit's getBalances (it turns every mUSDC failure into 0)", () => {
    const dir = pathTo("src");
    const files = (fs.readdirSync(dir, { recursive: true }) as string[])
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.replace(/\\/g, "/").startsWith("lib/pmamm-kit/"));
    const users = files.filter((f) => /\bgetBalances\s*[(,}]/.test(readFile(path.join(dir, f))));
    expect(users).toEqual([]);
  });
});

describe("readBalancesWithBackoff: a refused read is read again, a bounded number of times, and never throws", () => {
  it("the schedule: up to 4 re-reads after 2, 4, 8 and 16 s, so at most 5 reads and 30 s of waits", () => {
    expect(REREAD_DELAYS_MS).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(REREAD_DELAYS_MS.reduce((a, b) => a + b, 0)).toBe(30_000);
  });

  it("a read that succeeds at once waits for nothing", async () => {
    const { waits, sleep } = recordedSleep();
    await expect(readBalancesWithBackoff(conn(FUNDED), owner, { sleep })).resolves.toEqual({ sol: 2.5, usdc: 12.5 });
    expect(waits).toEqual([]);
  });

  it("reads again after each refusal until a read succeeds", async () => {
    let calls = 0;
    const c = conn({
      getBalance: () => (++calls < 3 ? rpc429() : Promise.resolve(2_500_000_000)),
      getTokenAccountBalance: FUNDED.getTokenAccountBalance,
    });
    const { waits, sleep } = recordedSleep();
    const misses: number[] = [];
    await expect(readBalancesWithBackoff(c, owner, { sleep, onMiss: (n) => misses.push(n) })).resolves.toEqual({ sol: 2.5, usdc: 12.5 });
    expect(calls).toBe(3);
    expect(waits).toEqual([2_000, 4_000]);
    expect(misses).toEqual([1, 2]);
  });

  it("gives up after 5 reads with null (keep the last good balances, or none), never a rejection", async () => {
    let reads = 0;
    const c = conn({ getBalance: () => (reads++, rpc429()), getTokenAccountBalance: FUNDED.getTokenAccountBalance });
    const { waits, sleep } = recordedSleep();
    const misses: number[] = [];
    await expect(readBalancesWithBackoff(c, owner, { sleep, onMiss: (n) => misses.push(n) })).resolves.toBeNull();
    expect(reads).toBe(5);
    expect(waits).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(misses).toEqual([1, 2, 3, 4, 5]);
  });

  it("on the real clock: the last read starts 30 s after the first, and nothing reads after it", async () => {
    vi.useFakeTimers();
    const startedAt: number[] = [];
    const c = conn({ getBalance: () => (startedAt.push(Date.now()), rpc429()), getTokenAccountBalance: FUNDED.getTokenAccountBalance });
    const t0 = Date.now();
    let result: unknown = "pending";
    void readBalancesWithBackoff(c, owner).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(result).toBeNull();
    expect(startedAt.map((t) => t - t0)).toEqual([0, 2_000, 6_000, 14_000, 30_000]);
  });

  it("stops at once when its answer is no longer wanted (another wallet, the page left)", async () => {
    let reads = 0;
    let wanted = true;
    const c = conn({ getBalance: () => (reads++, rpc429()), getTokenAccountBalance: FUNDED.getTokenAccountBalance });
    const sleep = async () => void (wanted = false);
    await expect(readBalancesWithBackoff(c, owner, { sleep, alive: () => wanted })).resolves.toBeNull();
    expect(reads).toBe(1);
    await expect(readBalancesWithBackoff(conn(FUNDED), owner, { alive: () => false })).resolves.toBeNull();
  });

  it("reads only: the two balance reads are all it asks of the RPC, and it fetches nothing (no faucet, no keeper)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const asked: string[] = [];
    const methods: Record<string, () => Promise<unknown>> = { getBalance: rpc429, getTokenAccountBalance: FUNDED.getTokenAccountBalance };
    const c = new Proxy({}, { get: (_t, name: string) => (asked.push(name), methods[name]) }) as unknown as Connection;
    const { sleep } = recordedSleep();
    await readBalancesWithBackoff(c, owner, { sleep });
    expect(new Set(asked)).toEqual(new Set(["getBalance", "getTokenAccountBalance"]));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the wallet says its balance is unavailable until a read succeeds (src/lib/funding.ts)", () => {
  const input = (over: Partial<FundingInput> = {}): FundingInput => ({
    rawStatus: "error",
    balances: null,
    rawError: "Devnet RPC is rate-limiting the balance check",
    lastFund: null,
    wanted: false,
    faucetRetryAt: null,
    fallback: FALLBACK_IDLE,
    gasError: null,
    keeperOffline: false,
    clock: () => "4:37 PM",
    ...over,
  });

  it("a refused first read is 'unavailable', not 'No test funds yet' (unfunded), tapped or not", () => {
    for (const wanted of [false, true]) {
      expect(fundingView(input({ wanted }))).toEqual({ status: "unavailable", error: BALANCE_UNAVAILABLE_LINE, notice: null });
    }
  });

  it("once a read has succeeded the wallet says what it read", () => {
    expect(fundingView(input({ rawStatus: "unfunded", balances: { sol: 0, usdc: 0 } })).status).toBe("unfunded");
    expect(fundingView(input({ rawStatus: "ready", balances: { sol: 0.05, usdc: 250 } })).status).toBe("ready");
    // A later read failed but an earlier one succeeded: what it read stands.
    expect(fundingView(input({ balances: { sol: 0, usdc: 0 } })).status).toBe("unfunded");
    expect(fundingView(input({ balances: { sol: 0.05, usdc: 250 } })).status).toBe("ready");
  });

  it("loading, funding and Liqback's test funds on the way still say so", () => {
    expect(fundingView(input({ rawStatus: "loading" })).status).toBe("loading");
    expect(fundingView(input({ rawStatus: "funding", wanted: true })).status).toBe("funding");
    expect(fundingView(input({ fallback: { phase: "sending", error: null, retryable: false } })).notice?.kind).toBe("fallback-sending");
  });

  it("property: with no balances read the view never says unfunded or ready", () => {
    const statuses: WalletStatus[] = ["loading", "funding", "error"];
    fc.assert(
      fc.property(fc.constantFrom(...statuses), fc.boolean(), fc.boolean(), (rawStatus, wanted, keeperOffline) => {
        const v = fundingView(input({ rawStatus, wanted, keeperOffline }));
        expect(["unfunded", "ready"]).not.toContain(v.status);
        if (rawStatus === "error") expect(v.status).toBe("unavailable");
      }),
    );
  });
});

describe("another wallet shows no balances until it is read (a Solflare account switch)", () => {
  const A = Keypair.generate().publicKey.toBase58();
  const B = Keypair.generate().publicKey.toBase58();

  it("walletSwitches: another address is a switch; the same one again, or none, is not", () => {
    const seen = walletSwitches();
    expect(seen(null)).toBe(false); // nothing connected yet
    expect(seen(A)).toBe(false); // the first wallet: nothing was shown before it
    expect(seen(A)).toBe(false); // the same account again (Solflare's refund(), an effect re-run)
    expect(seen(B)).toBe(true); // Solflare switched accounts: A's balances must go
    expect(seen(null)).toBe(false); // disconnected: reset() has already cleared the balances
    expect(seen(B)).toBe(false); // the same account reconnected
    expect(seen(A)).toBe(true);
  });

  it("the read hook drops the previous wallet's balances on a switch, before the new wallet's read starts", () => {
    const s = src("src/lib/use-balance-reads.ts");
    const drop = s.indexOf("if (switched.current(ownerKey)) setBalances(null);");
    expect(drop).toBeGreaterThan(-1);
    // Both wallets go through this hook, called before the effect that starts their first read (React runs
    // effects in the order they are declared).
    const firstRead: Record<string, RegExp> = {
      "src/lib/burner-wallet.ts": /\/\/ First load, and whenever the wallet changes/,
      "src/lib/use-solflare.ts": /setLastFund\(null\);\s+void fund\(\);/,
    };
    for (const [f, marker] of Object.entries(firstRead)) {
      const w = src(f);
      const hook = w.indexOf("useBalanceReads(connection, publicKey,");
      expect(hook, f).toBeGreaterThan(-1);
      expect(w.search(marker), f).toBeGreaterThan(hook);
    }
  });
});

describe("both wallets read through useBalanceReads (src/lib/use-balance-reads.ts)", () => {
  for (const f of ["src/lib/burner-wallet.ts", "src/lib/use-solflare.ts"]) {
    it(f, () => {
      const s = src(f);
      expect(s).toMatch(/useBalanceReads\(connection, publicKey, setBalances, setStatus, setError\)/);
      const refresh = s.slice(s.indexOf("const refresh = useCallback("));
      expect(refresh.slice(0, refresh.indexOf("}, ["))).toMatch(/await read\(/);
      // A funding run whose balance read failed reads again (reads only) and lets the first good read settle it.
      expect(s).toMatch(/settleOnRead\.current = true;\s+void read\(/);
      // The old shape: a bare await whose rejection escaped `void wallet.refresh()`.
      expect(s).not.toMatch(/setBalances\(await /);
    });
  }

  it("the burner's page load starts from no balances (never the last wallet's) and reads with backoff", () => {
    const s = src("src/lib/burner-wallet.ts");
    const load = s.slice(s.indexOf("// First load, and whenever the wallet changes"));
    expect(load.slice(0, load.indexOf("}, ["))).toMatch(/setBalances\(null\);[\s\S]*settleOnRead\.current = true;\s+void read\(keypair\.publicKey\)/);
  });

  it("asks nobody for funds: no fetch, no faucet, no top-up; one read at a time per wallet", () => {
    const s = src("src/lib/use-balance-reads.ts");
    expect(s).not.toMatch(/fetch\(|askFaucet|topUp|\/api\//);
    expect(s).toMatch(/readBalancesWithBackoff\(connection, who,/);
    expect(s).toMatch(/if \(reading\.current\?\.key === key\) return reading\.current\.p;/);
  });
});
