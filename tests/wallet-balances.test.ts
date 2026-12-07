/**
 * Wallet balance reads (src/lib/balances.ts). `refresh()` runs after every trade as `void wallet.refresh()`:
 * a devnet RPC refusal there must not escape as an unhandled rejection (it failed wick-tape:75), and a
 * failed re-read keeps the last good balances rather than showing a made-up number.
 */
import fs from "node:fs";
import path from "node:path";
import { Keypair, type Connection } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { rereadBalances } from "@/lib/balances";

const owner = Keypair.generate().publicKey;
const rpc429 = () => Promise.reject(new Error("429 Too Many Requests: rate limited"));

/** A connection with only the two reads `getBalances` makes. */
const conn = (c: { getBalance: () => Promise<number>; getTokenAccountBalance: () => Promise<unknown> }) => c as unknown as Connection;

describe("rereadBalances: a re-read after a trade never throws", () => {
  it("reads SOL and mUSDC", async () => {
    const c = conn({ getBalance: async () => 2_500_000_000, getTokenAccountBalance: async () => ({ value: { uiAmount: 12.5 } }) });
    await expect(rereadBalances(c, owner)).resolves.toEqual({ sol: 2.5, usdc: 12.5 });
  });

  it("an RPC refusal on the SOL read resolves to null (keep the last good balances), not a rejection", async () => {
    const c = conn({ getBalance: rpc429, getTokenAccountBalance: async () => ({ value: { uiAmount: 1 } }) });
    await expect(rereadBalances(c, owner)).resolves.toBeNull();
  });
});

describe("both wallets' refresh() go through rereadBalances", () => {
  for (const f of ["src/lib/burner-wallet.ts", "src/lib/use-solflare.ts"]) {
    it(f, () => {
      const src = fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");
      const refresh = src.slice(src.indexOf("const refresh = useCallback("));
      const body = refresh.slice(0, refresh.indexOf("}, ["));
      expect(body).toMatch(/await rereadBalances\(connection, /);
      expect(body).toMatch(/if \(b\) setBalances\(b\)/);
      // The old shape: a bare await whose rejection escaped `void wallet.refresh()`.
      expect(src).not.toMatch(/setBalances\(await /);
    });
  }
});
