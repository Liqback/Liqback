import { describe, expect, it } from "vitest";
import { GAS_TOTAL_GRANTS, GAS_WALLET_GRANTS, GAS_WINDOW_SECS, gasRefusal, pruneGasLog } from "../keeper/gas";

const NOW = 1_796_320_000;
const W = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";

describe("fee sponsorship budget", () => {
  it("a wallet that runs dry again inside the hour is topped up again (it used to be locked out for an hour)", () => {
    // One grant 20 minutes ago, as left by a wallet that has since spent it on new token accounts.
    const log = pruneGasLog({ [W]: [NOW - 1200] }, NOW);
    expect(gasRefusal(log, W, NOW)).toBeNull();
  });

  it("a store written by the previous keeper (one timestamp per wallet) still reads", () => {
    const log = pruneGasLog({ [W]: NOW - 600, old: NOW - GAS_WINDOW_SECS - 1 }, NOW);
    expect(log).toEqual({ [W]: [NOW - 600] });
    expect(gasRefusal(log, W, NOW)).toBeNull();
  });

  it("stops at the per-wallet cap and says when the next top-up frees up", () => {
    const grants = Array.from({ length: GAS_WALLET_GRANTS }, (_, i) => NOW - 3000 + i * 600);
    const log = pruneGasLog({ [W]: grants }, NOW);
    const refusal = gasRefusal(log, W, NOW);
    expect(refusal).toMatch(/used its 4 sponsored fee top-ups for this hour/);
    // Oldest grant was 3000s ago: it leaves the window in 600s.
    expect(refusal).toMatch(/in about 10 minutes\.$/);
    // Another wallet is not affected by this one's cap.
    expect(gasRefusal(log, "someone-else", NOW)).toBeNull();
  });

  it("grants older than an hour no longer count", () => {
    const grants = Array.from({ length: GAS_WALLET_GRANTS }, (_, i) => NOW - GAS_WINDOW_SECS - 10 - i);
    const log = pruneGasLog({ [W]: grants }, NOW);
    expect(log).toEqual({});
    expect(gasRefusal(log, W, NOW)).toBeNull();
  });

  it("the hourly total across all wallets is capped, so the keeper's SOL cannot be drained", () => {
    const log: Record<string, number[]> = {};
    for (let i = 0; i < GAS_TOTAL_GRANTS; i++) log[`w${i}`] = [NOW - i];
    expect(gasRefusal(pruneGasLog(log, NOW), W, NOW)).toBe("Fee sponsorship is busy. Try again in a few minutes.");
    delete log.w0;
    expect(gasRefusal(pruneGasLog(log, NOW), W, NOW)).toBeNull();
  });

  it("garbage in the stored log is dropped, never counted", () => {
    const log = pruneGasLog({ [W]: [Number.NaN, NOW - 5], bad: Number.NaN as number }, NOW);
    expect(log).toEqual({ [W]: [NOW - 5] });
  });
});
