/**
 * /health when the RPC rate-limits the keeper's transaction-status reads (keeper/confirm.ts
 * `statusReadHold`): a late pass says it is waiting on the RPC. On Dec 7, 2026 a pass stuck on 429s
 * left every price stale, and the only reason /health gave was "Phoenix has stopped answering".
 */
import { describe, expect, it } from "vitest";
import { healthOf, RED_TICK_SECS, type HealthInput } from "../keeper/health";

describe("/health: a late pass held by the RPC's rate limit says so", () => {
  const NOW = 1_796_645_000;
  const base = (over: Partial<HealthInput> = {}): HealthInput => ({
    configured: true,
    keeperPubkey: "KEEPER",
    lastTickTs: NOW - 2,
    now: NOW,
    sol: 8.5,
    usdc: 50_000,
    seedUsdc: 5000,
    openPools: 6,
    standingEnabled: true,
    standing: { wanted: 6, filled: 6, dropped: 0, next: null },
    ...over,
  });
  const heartbeat = (i: HealthInput) => healthOf(i).alerts.find((a) => a.signal === "heartbeat");

  it("names the RPC and the refused reads in the heartbeat alert, and says it is not Phoenix", () => {
    const late = base({ lastTickTs: NOW - RED_TICK_SECS - 15, statusReadHold: { sinceMs: NOW * 1000 - 40_000, refused: 4 } });
    const h = healthOf(late);
    expect(h.status).toBe("red");
    expect(heartbeat(late)?.detail).toBe(
      "The last keeper pass was 45 s ago. The Solana RPC refused 4 of the keeper's transaction-status reads in the last 40 s (its rate limit): the pass is waiting on the RPC, not on Phoenix.",
    );
    expect(h.haltReason).toContain("the pass is waiting on the RPC, not on Phoenix");
  });

  it("leaves the alert as it was without a hold, and raises nothing for a hold while passes are on time", () => {
    expect(heartbeat(base({ lastTickTs: NOW - RED_TICK_SECS - 15 }))?.detail).toBe("The last keeper pass was 45 s ago.");
    const onTime = healthOf(base({ statusReadHold: { sinceMs: NOW * 1000 - 5_000, refused: 1 } }));
    expect(onTime.status).toBe("green");
    expect(onTime.alerts).toEqual([]);
  });
});
