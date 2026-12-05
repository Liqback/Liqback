import { describe, expect, it } from "vitest";
import { retryableError } from "@/lib/engine/calm";
import { transportErrorCopy } from "@/lib/engine/guards";

describe("retryableError: what the cover card answers with a calm notice and a Try again key", () => {
  it("a rate-limited, slow or unreachable devnet RPC", () => {
    for (const raw of ["429 Too Many Requests", "502 Bad Gateway", "TypeError: Failed to fetch", "block height exceeded: blockhash expired"]) {
      const copy = transportErrorCopy(raw)!;
      expect(copy, raw).not.toBeNull();
      expect(retryableError(copy), copy).toBe(true);
    }
  });

  it("a pool not visible yet, a busy Phoenix or keeper, a pool-opening rate limit", () => {
    expect(retryableError("The cover pool is not visible on devnet yet. Tap again in a moment.")).toBe(true);
    expect(retryableError("Phoenix is busy. Try again in a few seconds.")).toBe(true);
    expect(retryableError("New cover pools are rate-limited. Try again in 2 minutes.")).toBe(true);
    expect(retryableError("Too many open cover pools right now. Try again in a minute.")).toBe(true);
  });

  it("not what waiting will not fix: no funds, a cancelled signature, an unpriceable pool, nothing at all", () => {
    expect(retryableError(transportErrorCopy("custom program error: 0x1"))).toBe(false);
    expect(retryableError(transportErrorCopy("User rejected the request."))).toBe(false);
    expect(retryableError("This pool is too thin to fill the cover right now. Underwriters can deepen it.")).toBe(false);
    expect(retryableError("Not enough mUSDC in the wallet for this.")).toBe(false);
    expect(retryableError("")).toBe(false);
    expect(retryableError(null)).toBe(false);
  });
});
