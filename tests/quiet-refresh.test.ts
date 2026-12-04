import { describe, expect, it } from "vitest";
import { settleQuietly } from "@/lib/engine/guards";

describe("settleQuietly: a background balance refresh can never reject", () => {
  const noSleep = async () => undefined;

  it("runs once when the read works", async () => {
    let runs = 0;
    await settleQuietly(async () => void (runs += 1), { sleep: noSleep });
    expect(runs).toBe(1);
  });

  it("a rate-limited read is retried once after a pause, and that is enough when it recovers", async () => {
    let runs = 0;
    const pauses: number[] = [];
    await settleQuietly(
      async () => {
        runs += 1;
        if (runs === 1) throw new Error('429 :  {"jsonrpc":"2.0","error":{"code": 429, "message":"Connection rate limits exceeded"}}');
      },
      { retryAfterMs: 4000, sleep: async (ms) => void pauses.push(ms) },
    );
    expect(runs).toBe(2);
    expect(pauses).toEqual([4000]);
  });

  it("when the RPC stays down it gives up after the retry and still resolves", async () => {
    let runs = 0;
    const result = settleQuietly(
      async () => {
        runs += 1;
        throw new Error("429 Too Many Requests");
      },
      { sleep: noSleep },
    );
    await expect(result).resolves.toBeUndefined();
    expect(runs).toBe(2);
  });

  it("a read that throws before returning a promise is contained too", async () => {
    const boom = (() => {
      throw new TypeError("connection is gone");
    }) as unknown as () => Promise<unknown>;
    await expect(settleQuietly(boom, { sleep: noSleep })).resolves.toBeUndefined();
  });
});
