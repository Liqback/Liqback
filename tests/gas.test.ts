import { describe, expect, it } from "vitest";
import {
  GAS_DAILY_BUDGET_SOL,
  GAS_GRANT_SOL,
  GAS_TOTAL_GRANTS,
  GAS_WALLET_GRANTS,
  GAS_WALLET_LIFETIME,
  GAS_WINDOW_SECS,
  gasRefusal,
  pruneGasLog,
} from "../keeper/gas";

const NOW = 1_796_320_000;
const W = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const OPTS = { lifetime: 0, dailyBudgetSol: GAS_DAILY_BUDGET_SOL };

describe("fee sponsorship budget", () => {
  it("one grant per wallet per hour, and the refusal says when the next one frees up", () => {
    expect(GAS_WALLET_GRANTS).toBe(1);
    expect(gasRefusal(pruneGasLog({}, NOW), W, NOW, OPTS)).toBeNull();
    const log = pruneGasLog({ [W]: [NOW - 3000] }, NOW);
    const r = gasRefusal(log, W, NOW, OPTS);
    expect(r?.error).toMatch(/has had its sponsored fee top-up for this hour/);
    // The grant was 3000 s ago: it leaves the hour in 600 s.
    expect(r?.retryAfter).toBe(600);
    expect(r?.error).toMatch(/in about 10 minutes\.$/);
    // Another wallet is not affected by this one's cap.
    expect(gasRefusal(log, "someone-else", NOW, OPTS)).toBeNull();
  });

  it("a grant older than an hour no longer blocks the wallet (but still counts toward the day)", () => {
    const log = pruneGasLog({ [W]: [NOW - GAS_WINDOW_SECS - 1] }, NOW);
    expect(log).toEqual({ [W]: [NOW - GAS_WINDOW_SECS - 1] });
    expect(gasRefusal(log, W, NOW, OPTS)).toBeNull();
  });

  it("a wallet's lifetime cap is final: no retryAfter", () => {
    expect(GAS_WALLET_LIFETIME).toBe(5);
    const r = gasRefusal(pruneGasLog({}, NOW), W, NOW, { ...OPTS, lifetime: GAS_WALLET_LIFETIME });
    expect(r?.error).toMatch(/used all 5 of its sponsored fee top-ups/);
    expect(r?.retryAfter).toBeNull();
    expect(gasRefusal(pruneGasLog({}, NOW), W, NOW, { ...OPTS, lifetime: GAS_WALLET_LIFETIME - 1 })).toBeNull();
  });

  it("the daily SOL budget across all wallets is capped (GAS_DAILY_BUDGET_SOL)", () => {
    const perDay = Math.floor(GAS_DAILY_BUDGET_SOL / GAS_GRANT_SOL + 1e-9);
    expect(perDay).toBe(20);
    const log: Record<string, number[]> = {};
    // Spread over the day, two hours apart and more, so neither hourly cap is what stops it.
    for (let i = 0; i < perDay; i++) log[`w${i}`] = [NOW - 3700 - i * 4000];
    const r = gasRefusal(pruneGasLog(log, NOW), W, NOW, OPTS);
    expect(r?.error).toMatch(/Today's fee sponsorship budget is used up/);
    expect(r?.retryAfter).toBeGreaterThan(0);
    // A bigger budget lets the same day through.
    expect(gasRefusal(pruneGasLog(log, NOW), W, NOW, { ...OPTS, dailyBudgetSol: 1 })).toBeNull();
  });

  it("the hourly total across all wallets is still capped", () => {
    const log: Record<string, number[]> = {};
    for (let i = 0; i < GAS_TOTAL_GRANTS; i++) log[`w${i}`] = [NOW - i];
    const r = gasRefusal(pruneGasLog(log, NOW), W, NOW, { ...OPTS, dailyBudgetSol: 100 });
    expect(r?.error).toMatch(/^Fee sponsorship is busy\. Try again in about/);
    delete log.w0;
    expect(gasRefusal(pruneGasLog(log, NOW), W, NOW, { ...OPTS, dailyBudgetSol: 100 })).toBeNull();
  });

  it("a store written by an older keeper (one timestamp per wallet) still reads", () => {
    const log = pruneGasLog({ [W]: NOW - 600, old: NOW - 86_400 - 1 }, NOW);
    expect(log).toEqual({ [W]: [NOW - 600] });
  });

  it("garbage and future timestamps in the stored log are dropped, never counted", () => {
    const log = pruneGasLog({ [W]: [Number.NaN, NOW - 5, NOW + 3600], bad: Number.NaN as number }, NOW);
    expect(log).toEqual({ [W]: [NOW - 5] });
  });
});
