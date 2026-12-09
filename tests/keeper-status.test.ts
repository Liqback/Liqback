import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  KEEPER_FLOOR_SOL,
  KEEPER_LOW_SOL,
  KEEPER_TICK_FRESH_SECS,
  NO_DEMO_POOL,
  NO_NEW_POOL,
  keeperCannotOpenPool,
  keeperStatus,
  newPoolBlocker,
} from "@/lib/engine/keeper-status";

/**
 * Found on 2026-12-04 while timing a first tap: the tap is fast (2.6 s to ARMED on a cold pool), but
 * each cold pool costs the keeper 0.0278 devnet SOL of rent that nothing returns, and the header
 * said LIVE whatever the keeper held. A keeper under its floors refuses the tap; the header says so.
 */
const NOW = 2_000_000_000;
const ticking = (keeperSol?: number) => ({ configured: true, now: NOW, lastTickTs: NOW - 2, keeperSol });

describe("what the header says about the keeper", () => {
  it("a keeper that ticks and holds enough SOL is LIVE", () => {
    expect(keeperStatus(ticking(8.93), false)).toEqual({ label: "LIVE", tone: "live", note: null });
    expect(keeperStatus(ticking(KEEPER_LOW_SOL), false).label).toBe("LIVE");
  });

  it("close to its 1 SOL reserve it still opens pools and pays fees: LOW ON SOL", () => {
    const s = keeperStatus(ticking(1.9999), false);
    expect(s.label).toBe("LOW ON SOL");
    expect(s.tone).toBe("warn");
    expect(s.note).toContain("2.000 devnet SOL"); // the figure as the keeper's own refusals print it, three places
    expect(s.note).toContain("still opens pools and pays new wallets' fees");
    expect(keeperStatus(ticking(KEEPER_FLOOR_SOL), false).label).toBe("LOW ON SOL"); // at the floor it still opens one
  });

  it("under the reserve a first tap is refused and no fee is paid: OUT OF SOL", () => {
    const s = keeperStatus(ticking(0.97), false);
    expect(s.label).toBe("OUT OF SOL");
    expect(s.tone).toBe("down");
    expect(s.note).toContain("0.970 devnet SOL");
    expect(s.note).toContain("cannot open a new one or pay a new wallet's fees");
    expect(s.note).toContain("still watches and settles"); // open policies are not at risk
    expect(keeperStatus(ticking(0), false).label).toBe("OUT OF SOL");
  });

  it("a balance the keeper could not read claims nothing", () => {
    for (const sol of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(keeperStatus(ticking(sol), false).label, String(sol)).toBe("LIVE");
    }
  });

  it("not reachable, not there, not configured and not ticking come first, as before", () => {
    expect(keeperStatus(ticking(0.01), true).label).toBe("RETRYING");
    expect(keeperStatus(null, true).label).toBe("RETRYING");
    expect(keeperStatus(null, false).label).toBe("—");
    expect(keeperStatus(undefined, false).label).toBe("—");
    expect(keeperStatus({ ...ticking(0.01), configured: false }, false).label).toBe("OFFLINE");
    // A keeper that is not watching is IDLE whatever it holds: that is the larger fault.
    expect(keeperStatus({ ...ticking(0.01), lastTickTs: NOW - KEEPER_TICK_FRESH_SECS }, false).label).toBe("IDLE");
    expect(keeperStatus({ ...ticking(5), lastTickTs: null }, false).label).toBe("IDLE");
    expect(keeperStatus({ ...ticking(5), lastTickTs: NOW - KEEPER_TICK_FRESH_SECS + 1 }, false).label).toBe("LIVE");
    for (const s of [keeperStatus(null, true), keeperStatus(null, false), keeperStatus({ ...ticking(1), configured: false }, false)]) {
      expect(s.tone).toBe("quiet");
      expect(s.note).toBeNull();
    }
  });
});

describe("the floor is the keeper's own", () => {
  const root = process.cwd();
  const core = readFileSync(join(root, "keeper/core.ts"), "utf8");

  it("is the keeper's KEEPER_MIN_SOL, under which createPool refuses and no fee grant is sent", async () => {
    const { KEEPER_MIN_SOL } = await import("../keeper/limits");
    expect(KEEPER_FLOOR_SOL).toBe(KEEPER_MIN_SOL);
    expect(core).toMatch(/if \(b\.sol < KEEPER_MIN_SOL\) throw new Underfunded\(`keeper is low on devnet SOL/);
    expect(core).toMatch(/if \(keeperSol - \(unseen \+ 1\) \* \(GAS_GRANT_SOL \+ TX_FEE_SOL\) < KEEPER_MIN_SOL\) \{/);
  });

  it("docs/TECHNICAL.md gives the floor, the warning, the labels, and what a pool and a new wallet cost", () => {
    const prose = readFileSync(join(root, "docs/TECHNICAL.md"), "utf8").replace(/\s+/g, " ");
    expect(prose).toContain(
      `Under ${KEEPER_LOW_SOL} SOL the top bar reads **KEEPER LOW ON SOL**; under its ${KEEPER_FLOOR_SOL} SOL reserve it opens no pool and pays no new wallet's fees, and the bar reads **KEEPER OUT OF SOL**.`,
    );
    // The grant is the keeper's constant; the rent is a measurement (0.0278 SOL on 2026-12-04), stated as one.
    expect(prose).toContain("each new wallet it sponsors costs 0.012");
    expect(prose).toContain("Each new pool costs it about 0.028 SOL of rent");
    // "2 SOL is about twenty-five first-time demos": a pool and a fee grant each, down to the reserve.
    const demos = (2 - KEEPER_FLOOR_SOL) / (0.0278 + 0.012);
    expect(demos).toBeGreaterThan(24);
    expect(demos).toBeLessThan(26);
    expect(prose).toContain("2 SOL is about twenty-five first-time demos");
  });
});

describe("before the tap: a cover the keeper would have to open a pool for, and cannot", () => {
  const notFound = { ok: false, code: "not-found" };

  it("is refused before the tap only when no pool is open and the keeper is under its pool floor", () => {
    expect(newPoolBlocker({ keeperSol: 0.05 }, notFound)).toBe(NO_NEW_POOL);
    expect(newPoolBlocker({ keeperSol: KEEPER_FLOOR_SOL - 0.0001 }, notFound)).toBe(NO_NEW_POOL);
    // At the floor the keeper still opens one (it refuses below it, not at it).
    expect(newPoolBlocker({ keeperSol: KEEPER_FLOOR_SOL }, notFound)).toBeNull();
    // Low but over the floor: pools still open.
    expect(newPoolBlocker({ keeperSol: 1.5 }, notFound)).toBeNull();
  });

  it("never stops a cover that joins a pool already open: that costs the keeper nothing", () => {
    expect(newPoolBlocker({ keeperSol: 0 }, { ok: true })).toBeNull();
    // Other refusals carry their own reason, which the card shows instead.
    for (const code of ["uninsurable", "busy", "error", "unconfigured", "underfunded"]) {
      expect(newPoolBlocker({ keeperSol: 0 }, { ok: false, code })).toBeNull();
    }
    // No answer yet: nothing is claimed.
    expect(newPoolBlocker({ keeperSol: 0 }, null)).toBeNull();
    expect(newPoolBlocker({ keeperSol: 0 }, undefined)).toBeNull();
  });

  it("claims nothing from a balance the keeper did not report", () => {
    for (const keeper of [null, undefined, {}, { keeperSol: undefined }, { keeperSol: Number.NaN }, { keeperSol: Number.POSITIVE_INFINITY }]) {
      expect(keeperCannotOpenPool(keeper)).toBe(false);
      expect(newPoolBlocker(keeper, notFound)).toBeNull();
    }
    expect(keeperCannotOpenPool({ keeperSol: 0 })).toBe(true);
  });

  it("agrees with what the header says at the same balance", () => {
    const sol = 0.05;
    const header = keeperStatus({ configured: true, now: NOW, lastTickTs: NOW - 2, keeperSol: sol }, false);
    expect(header.label).toBe("OUT OF SOL");
    expect(header.note).toMatch(/cannot open a new one/);
    expect(keeperCannotOpenPool({ keeperSol: sol })).toBe(true);
    expect(NO_NEW_POOL).toMatch(/out of devnet SOL, so it cannot open one/);
    expect(NO_NEW_POOL).toMatch(/already open can still be joined/);
    expect(NO_DEMO_POOL).toMatch(/out of devnet SOL, so it cannot open the SOL sandbox pool/);
  });

  it("is what the card and Underwrite use, before the tap and after a refused one", () => {
    const cover = readFileSync(join(process.cwd(), "src/lib/use-cover.ts"), "utf8");
    expect(cover).toContain(": newPoolBlocker(keeper, lookup);");
    expect(cover).toContain('setError(res.code === "underfunded" ? NO_NEW_POOL : res.error);');
    const uw = readFileSync(join(process.cwd(), "src/components/UnderwriteView.tsx"), "utf8");
    expect(uw).toContain("keeperCannotOpenPool(keeper)}");
    expect(uw).toContain('body.code === "underfunded" ? NO_DEMO_POOL : body.error');
  });
});
