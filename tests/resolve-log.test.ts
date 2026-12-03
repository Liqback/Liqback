import { describe, expect, it } from "vitest";
import { resolveFromLogs, resolveSigDue } from "../keeper/resolve-log";

const PM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

// Logs of a real devnet resolve (smoke run of 3 Dec 2026, pool 4L1tk8ej…SCvHa).
const REAL = [
  "Program ComputeBudget111111111111111111111111111111 invoke [1]",
  "Program ComputeBudget111111111111111111111111111111 success",
  `Program ${PM} invoke [1]`,
  "Program log: Instruction: ResolveMarket",
  "Program log: Market 132068535042833 resolved: winning_side=Yes",
  `Program ${PM} consumed 8924 of 399850 compute units`,
  `Program ${PM} success`,
];

describe("reading a resolution out of transaction logs", () => {
  it("a real resolve transaction gives its winning side", () => {
    expect(resolveFromLogs(REAL, PM)).toBe("yes");
    expect(resolveFromLogs(REAL.map((l) => l.replace("winning_side=Yes", "winning_side=No")), PM)).toBe("no");
  });

  it("other pm-AMM instructions are not resolutions", () => {
    for (const ix of ["Swap", "ClaimWinnings", "ClaimLpResiduals", "InitializeMarket", "DepositLiquidity"]) {
      const logs = [`Program ${PM} invoke [1]`, `Program log: Instruction: ${ix}`, `Program ${PM} success`];
      expect(resolveFromLogs(logs, PM)).toBeNull();
    }
  });

  it("a resolve that failed, or by another program, does not count", () => {
    const failed = [...REAL.slice(0, 5), `Program ${PM} failed: custom program error: 0x1774`];
    expect(resolveFromLogs(failed, PM)).toBeNull();
    const other = "11111111111111111111111111111111";
    expect(resolveFromLogs(REAL.map((l) => l.replaceAll(PM, other)), PM)).toBeNull();
  });

  it("text inside a memo cannot pass for a resolution", () => {
    const memo = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
    const logs = [
      `Program ${memo} invoke [1]`,
      'Program log: Memo (len 78): "Program log: Instruction: ResolveMarket winning_side=Yes"',
      `Program ${memo} success`,
    ];
    expect(resolveFromLogs(logs, PM)).toBeNull();
    // Even next to a real pm-AMM call that is not a resolve.
    expect(resolveFromLogs([...logs, `Program ${PM} invoke [1]`, "Program log: Instruction: Swap", `Program ${PM} success`], PM)).toBeNull();
  });

  it("missing, empty or sideless logs give nothing", () => {
    expect(resolveFromLogs(null, PM)).toBeNull();
    expect(resolveFromLogs(undefined, PM)).toBeNull();
    expect(resolveFromLogs([], PM)).toBeNull();
    expect(resolveFromLogs(REAL.filter((l) => !l.includes("winning_side")), PM)).toBeNull();
  });
});

describe("when the keeper looks for a missing resolution signature", () => {
  const NOW = 1_796_322_400_000;
  const unsigned = { side: "yes" as const, sig: null, ts: 1_796_322_290 };

  it("only for a pool that is resolved and has no signature", () => {
    expect(resolveSigDue({ resolved: null }, NOW)).toBe(false);
    expect(resolveSigDue({ resolved: { ...unsigned, sig: "LEgTKnXKqM" } }, NOW)).toBe(false);
    expect(resolveSigDue({ resolved: unsigned }, NOW)).toBe(true);
  });

  it("at most every 30 seconds and five times per pool", () => {
    expect(resolveSigDue({ resolved: unsigned, resolveSigAttempts: 1, lastResolveSigAttemptMs: NOW - 10_000 }, NOW)).toBe(false);
    expect(resolveSigDue({ resolved: unsigned, resolveSigAttempts: 1, lastResolveSigAttemptMs: NOW - 30_000 }, NOW)).toBe(true);
    expect(resolveSigDue({ resolved: unsigned, resolveSigAttempts: 5, lastResolveSigAttemptMs: 0 }, NOW)).toBe(false);
  });
});
