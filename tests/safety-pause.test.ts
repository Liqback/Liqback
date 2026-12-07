/**
 * FINAL_SWEEP B1 / J1 (MASTER_DEV_HANDOFF Session A step 1): a crisis that empties the standing set on
 * purpose is amber "safety-pause" with HTTP 200, never red; red stays for real faults. Pure: no RPC.
 */
import { describe, expect, it } from "vitest";
import { healthHttpStatus, healthOf, safetyPauseWords, standingHeldWords, type HealthInput } from "../keeper/health";
import {
  heldEndedAtOf,
  STANDING_REOPEN_GRACE_SECS,
  STANDING_SLOTS,
  standingRoomFreesAt,
  standingStatus,
  type StandingStatus,
} from "../keeper/standing";
import { measuringWords, type RegimeView } from "../src/lib/risk/regime";

// Sun Dec 6 2026, 7:35 AM CST: SOL, BTC and ETH all in CRISIS, 0 of 6 standing pools open.
const NOW = Date.UTC(2026, 11, 6, 13, 35) / 1000;
const SPOTS = { SOL: 60, BTC: 44_000, ETH: 1300 };
const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const crisis = (reason: string): RegimeView => ({ regime: "CRISIS", reason, since: NOW - 3600, feedAgeSecs: 2, sigmaRatio: 1.4 });
const ALL_CRISIS = {
  SOL: crisis("SOL volatility went over 2.0x its usual level and is 1.4x now; new cover resumes after 20 calm minutes."),
  BTC: crisis("A BTC price feed moved 5.4% within 60 minutes."),
  ETH: crisis("ETH volatility went over 2.0x its usual level and is 1.5x now; new cover resumes after 20 calm minutes."),
};

/** The live morning of Dec 6: every slot empty and held by the crisis rule until 9:52 AM CST. */
const heldAll = (over: Partial<StandingStatus> = {}): StandingStatus => ({
  wanted: 6,
  filled: 0,
  dropped: 0,
  next: null,
  heldEmpty: 6,
  heldUntil: NOW + 2 * 3600 + 17 * 60,
  heldAssets: ["SOL", "BTC", "ETH"],
  heldBy: ["crisis"],
  ...over,
});

const input = (over: Partial<HealthInput> = {}): HealthInput => ({
  configured: true,
  keeperPubkey: KEEPER,
  lastTickTs: NOW - 2,
  now: NOW,
  sol: 13.79,
  usdc: 75_000,
  seedUsdc: 5000,
  openPools: 12,
  standingEnabled: true,
  standing: heldAll(),
  regimes: ALL_CRISIS,
  ...over,
});

describe("standingStatus: which empty slots are held by design, and until when", () => {
  it("counts held empty slots, their assets and rules, and the latest hold end", () => {
    const until = { SOL: NOW + 600, BTC: NOW + 7200, ETH: NOW + 3600 } as const;
    const st = standingStatus(13.79, [], SPOTS, NOW, () => true, (s) => until[s]);
    expect(st).toMatchObject({ wanted: 6, filled: 0, next: null, heldEmpty: 6, heldUntil: NOW + 7200, heldAssets: ["SOL", "BTC", "ETH"], heldBy: ["crisis"] });
  });

  it("a hold with no end yet (the crisis is still live) makes heldUntil null", () => {
    const st = standingStatus(13.79, [], SPOTS, NOW, () => "crisis", (s) => (s === "BTC" ? null : NOW + 600));
    expect(st.heldEmpty).toBe(6);
    expect(st.heldUntil).toBeNull();
  });

  it("ELEVATED holds only its own asset's slots, and the next slot moves on", () => {
    const st = standingStatus(13.79, [], SPOTS, NOW, (s) => (s === "SOL" ? "elevated" : null));
    expect(st).toMatchObject({ heldEmpty: 2, heldAssets: ["SOL"], heldBy: ["elevated"], heldUntil: null });
    expect(st.next).toMatchObject({ symbol: "BTC" });
  });

  it("nothing held: zero held, no end", () => {
    expect(standingStatus(13.79, [], SPOTS, NOW)).toMatchObject({ heldEmpty: 0, heldUntil: null, heldAssets: [], heldBy: [] });
  });

  it("heldEndedAt: set the pass the hold ends, kept while the set stays empty, cleared once a pool opens or a hold returns", () => {
    const held = heldAll();
    const after: StandingStatus = { ...heldAll(), heldEmpty: 0, heldUntil: null, heldAssets: [], heldBy: [] };
    expect(heldEndedAtOf(held, held, NOW)).toBeNull();
    expect(heldEndedAtOf(held, after, NOW)).toBe(NOW);
    expect(heldEndedAtOf({ ...after, heldEndedAt: NOW - 30 }, after, NOW)).toBe(NOW - 30);
    expect(heldEndedAtOf({ ...after, heldEndedAt: NOW - 30 }, { ...after, filled: 1 }, NOW)).toBeNull();
    expect(heldEndedAtOf(null, after, NOW)).toBeNull();
  });
});

describe("health in a crisis: amber safety-pause, not red (FINAL_SWEEP B1/J1)", () => {
  it("all three assets in CRISIS with 0 of 6 standing pools open (the live Dec 6 state): amber, safety-pause, HTTP 200", () => {
    const h = healthOf(input(), "0.1.0+test");
    expect(h.status).toBe("amber");
    expect(h.mode).toBe("safety-pause");
    expect(healthHttpStatus(h)).toBe(200);
    expect(h.alerts.every((a) => a.level === "warn" && a.byDesign)).toBe(true);
    const standing = h.alerts.find((a) => a.signal === "standing")!;
    expect(standing.detail).toMatch(/^Standing pools are closed on SOL, BTC and ETH by the crisis rule until ~\d{1,2}:\d{2} [AP]M CST \(by design\)\.$/);
    expect(h.haltReason).toMatch(/^Safety pause: new cover is paused on SOL, BTC and ETH because the market moved too fast\. Open covers keep tracking and settle as usual\./);
    expect(h.haltReason).toMatch(/Standing pools on SOL, BTC and ETH reopen at ~\d{1,2}:\d{2} [AP]M CST if the market stays calm/);
    expect(h.standing).toMatchObject({ wanted: 6, filled: 0, held: 6, heldUntil: NOW + 2 * 3600 + 17 * 60 });
  });

  it("while the crisis is still live (no end yet): the same amber, 'until the market calms'", () => {
    const h = healthOf(input({ standing: heldAll({ heldUntil: null }) }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(h.alerts.find((a) => a.signal === "standing")!.detail).toBe("Standing pools are closed on SOL, BTC and ETH by the crisis rule until the market calms (by design).");
    expect(h.haltReason).toMatch(/reopen once the market has calmed and their 2-hour cool-down has passed\.$/);
  });

  it("after the CRISIS clears, the 2-hour hold alone is still a safety pause", () => {
    const h = healthOf(input({ regimes: { SOL: { ...ALL_CRISIS.SOL, regime: "NORMAL", reason: null } } }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(h.haltReason).toMatch(/^Safety pause: new cover is on sale; some standing pools stay closed for now\./);
  });

  it("slots empty because SOL is low still page (red)", () => {
    // Under the reserve: red whatever holds the slots.
    const under = healthOf(input({ sol: 0.9 }));
    expect(under.status).toBe("red");
    expect(under.mode).toBe("normal");
    expect(healthHttpStatus(under)).toBe(503);
    // The budget covers no slot at all: red, as before.
    const noBudget = healthOf(input({ sol: 2.5, standing: { wanted: 0, filled: 0, dropped: 6, next: null, heldEmpty: 0, heldUntil: null } }));
    expect(noBudget.status).toBe("red");
    expect(noBudget.haltReason).toMatch(/no longer covers any standing pool/);
  });

  it("still empty past heldUntil (and the reopen grace) pages", () => {
    const heldUntil = NOW - STANDING_REOPEN_GRACE_SECS - 1;
    const h = healthOf(input({ standing: heldAll({ heldUntil }) }));
    expect(h.status).toBe("red");
    expect(h.mode).toBe("normal");
    expect(h.alerts.find((a) => a.signal === "standing")).toMatchObject({ level: "page" });
    expect(h.haltReason).toMatch(/^Standing pools were due to reopen at ~\d{1,2}:\d{2} [AP]M CST and none is open\./);
    // Just past heldUntil, inside the grace: still the calm warn.
    expect(healthOf(input({ standing: heldAll({ heldUntil: NOW - 60 }) })).status).toBe("amber");
  });

  it("the hold over and the set still empty: amber 'reopening' for the grace, then red", () => {
    const after = (endedAt: number): StandingStatus => ({ wanted: 6, filled: 0, dropped: 0, next: STANDING_SLOTS[0], heldEmpty: 0, heldUntil: null, heldEndedAt: endedAt });
    const reopening = healthOf(input({ regimes: {}, standing: after(NOW - 120) }));
    expect(reopening).toMatchObject({ status: "amber", mode: "normal" });
    expect(reopening.alerts.map((a) => a.detail)).toContain("Standing pools are reopening after the crisis hold.");
    expect(healthOf(input({ regimes: {}, standing: after(NOW - STANDING_REOPEN_GRACE_SECS - 1) })).status).toBe("red");
    // Never held: red at once, as before.
    expect(healthOf(input({ regimes: {}, standing: { wanted: 6, filled: 0, dropped: 0, next: STANDING_SLOTS[0] } })).status).toBe("red");
  });

  it("empty slots on an asset that is not held still page when nothing is open", () => {
    const h = healthOf(input({ standing: heldAll({ heldEmpty: 2, heldAssets: ["SOL"] }) }));
    expect(h.status).toBe("red");
    expect(h.haltReason).toMatch(/No standing pool is open\./);
  });

  it("some slots open, the rest held: amber safety-pause; unheld empty ones read 'being reopened' (normal)", () => {
    const part = healthOf(input({ standing: heldAll({ filled: 4, heldEmpty: 2, heldAssets: ["SOL"] }) }));
    expect(part).toMatchObject({ status: "amber", mode: "safety-pause" });
    const mixed = healthOf(input({ standing: heldAll({ filled: 3, heldEmpty: 2, heldAssets: ["SOL"] }) }));
    expect(mixed).toMatchObject({ status: "amber", mode: "normal" });
    expect(mixed.alerts.map((a) => a.detail)).toContain("1 of 6 standing pools are being reopened.");
  });

  it("a real warning next to the pause keeps mode normal (amber), and real faults stay red", () => {
    expect(healthOf(input({ feedDivergence: { SOL: 0.01 } }))).toMatchObject({ status: "amber", mode: "normal" });
    for (const over of [
      { lastTickTs: NOW - 200 },
      { overdueResolves: 1 },
      { unpulledTouchedPools: 1 },
      { swapsAfterTouch: 1 },
      { killSwitch: true },
      { verifier: { lastRunTs: NOW, checked: 4, mismatches: 1, unknown: 0 } },
    ] as Partial<HealthInput>[]) {
      const h = healthOf(input(over));
      expect(h.status).toBe("red");
      expect(h.mode).toBe("normal");
      expect(healthHttpStatus(h)).toBe(503);
    }
  });

  it("green and plain amber read mode normal", () => {
    const calm = input({ regimes: {}, standing: { wanted: 6, filled: 6, dropped: 0, next: null, heldEmpty: 0, heldUntil: null } });
    expect(healthOf(calm)).toMatchObject({ status: "green", mode: "normal" });
    expect(healthOf({ ...calm, sol: 1.5 })).toMatchObject({ status: "amber", mode: "normal" });
  });

  it("the words: held standing slots and the J1 halt reason", () => {
    expect(standingHeldWords({ heldAssets: ["BTC"], heldBy: ["elevated"], heldUntil: null, heldEmpty: 2 })).toBe(
      "Standing pools are closed on BTC by the no-24h-cover-while-volatile rule until the market calms (by design).",
    );
    expect(safetyPauseWords({ crisisAssets: [], standing: null })).toBeNull();
    expect(safetyPauseWords({ crisisAssets: ["BTC"], standing: null })).toBe(
      "Safety pause: new cover is paused on BTC because the market moved too fast. Open covers keep tracking and settle as usual.",
    );
    expect(safetyPauseWords({ crisisAssets: [], standing: heldAll({ heldBy: ["elevated"], heldAssets: ["SOL"] }) })).toMatch(
      /Standing 24-hour pools on SOL stay closed while volatility is elevated\.$/,
    );
  });
});

describe("the pool cap after a big crisis pull: slots wait for the pulled pools to end, by design", () => {
  // Dec 6 after SOL's 2-hour hold: 12 standing pools open, all pulled (8 on Dec 5, 4 at 6:31 AM), so the
  // standing share (8 of 16) is full until five of them end. BTC and ETH are still in CRISIS.
  const ends = Array.from({ length: 12 }, (_, i) => NOW + (i + 1) * 1800);
  const pulled = ends.map((endTs) => ({ endTs, standing: true }));
  const ROOM_AT = ends[4];
  const sol = { ...ALL_CRISIS.SOL, regime: "NORMAL" as const, reason: null };
  const roomStatus = (over: Partial<StandingStatus> = {}): StandingStatus => ({
    ...standingStatus(13.79, [], SPOTS, NOW, (s) => (s === "SOL" ? "room" : "crisis"), (s) => (s === "SOL" ? ROOM_AT : null)),
    ...over,
  });

  it("standingRoomFreesAt: when enough pools have ended for the standing job to have room", () => {
    expect(standingRoomFreesAt(pulled, 16)).toBe(ROOM_AT);
    expect(standingRoomFreesAt([...pulled].reverse(), 16)).toBe(ROOM_AT);
    expect(standingRoomFreesAt(pulled.slice(0, 7), 16)).toBeNull();
    // Visitors' pools fill the whole cap: room as soon as the first pool ends.
    expect(standingRoomFreesAt(ends.map((endTs) => ({ endTs, standing: false })), 16)).toBe(ends[0]);
    expect(standingRoomFreesAt(pulled, 4)).toBeNull();
  });

  it("standingStatus keeps each asset's rule and each rule's end", () => {
    const st = roomStatus();
    expect(st).toMatchObject({
      filled: 0,
      next: null,
      heldEmpty: 6,
      heldAssets: ["SOL", "BTC", "ETH"],
      heldBy: ["crisis", "room"],
      heldOn: { SOL: "room", BTC: "crisis", ETH: "crisis" },
      heldUntilBy: { crisis: null, room: ROOM_AT },
      heldUntil: null,
    });
  });

  it("SOL calm but held by the cap, BTC and ETH in CRISIS: amber safety-pause, HTTP 200, with both rules in words", () => {
    const h = healthOf(input({ standing: roomStatus(), regimes: { ...ALL_CRISIS, SOL: sol } }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(healthHttpStatus(h)).toBe(200);
    expect(h.alerts.every((a) => a.level === "warn" && a.byDesign)).toBe(true);
    expect(h.alerts.find((a) => a.signal === "standing")!.detail).toMatch(
      /^Standing pools are closed on BTC and ETH by the crisis rule until the market calms and on SOL by the pool cap \(open pools, pulled ones included, keep their place until they end\) until ~\d{1,2}:\d{2} [AP]M CST \(by design\)\.$/,
    );
    expect(h.haltReason).toMatch(/^Safety pause: new cover is paused on BTC and ETH because the market moved too fast\./);
    expect(h.haltReason).toMatch(/Standing pools on BTC and ETH reopen once the market has calmed and their 2-hour cool-down has passed\./);
    expect(h.haltReason).toMatch(/Standing pools on SOL reopen at ~\d{1,2}:\d{2} [AP]M CST, when enough open pools have ended \(pulled pools keep their place under the pool cap until they end\)\.$/);
  });

  it("the cap alone (every asset calm): still a safety pause while the pulled pools end", () => {
    const st = standingStatus(13.79, [], SPOTS, NOW, () => "room", () => ROOM_AT);
    const h = healthOf(input({ standing: st, regimes: {} }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(h.alerts.find((a) => a.signal === "standing")!.detail).toMatch(/^Standing pools are closed on SOL, BTC and ETH by the pool cap .* until ~\d{1,2}:\d{2} [AP]M CST \(by design\)\.$/);
    expect(h.haltReason).toMatch(/^Safety pause: new cover is on sale; some standing pools stay closed for now\. Standing pools on SOL, BTC and ETH reopen at ~/);
  });

  it("still empty past the cap's end (and the reopen grace) pages", () => {
    const late = NOW - STANDING_REOPEN_GRACE_SECS - 1;
    const st = standingStatus(13.79, [], SPOTS, NOW, () => "room", () => late);
    const h = healthOf(input({ standing: st, regimes: {} }));
    expect(h.status).toBe("red");
    expect(healthHttpStatus(h)).toBe(503);
    expect(h.haltReason).toMatch(/^Standing pools were due to reopen at ~\d{1,2}:\d{2} [AP]M CST and none is open\./);
  });

  it("low SOL with the slots held by the cap is still red", () => {
    expect(healthOf(input({ sol: 0.9, standing: roomStatus(), regimes: { ...ALL_CRISIS, SOL: sol } })).status).toBe("red");
  });
});

describe("after a keeper restart: volatility is measured again (about 6 minutes), by design", () => {
  const UNTIL = NOW + 300;
  const measuring = (s: string): RegimeView => ({
    regime: null,
    reason: measuringWords(s),
    since: null,
    feedAgeSecs: 1,
    sigmaRatio: null,
    measuringUntil: UNTIL,
  });
  const regimes = { SOL: measuring("SOL"), BTC: measuring("BTC"), ETH: measuring("ETH") };
  const standing = standingStatus(13.79, [], SPOTS, NOW, () => "measuring", () => UNTIL);

  it("amber safety-pause and HTTP 200, never NORMAL and never a crisis; every line says measuring", () => {
    expect(standing).toMatchObject({ heldEmpty: 6, heldBy: ["measuring"], heldOn: { SOL: "measuring", BTC: "measuring", ETH: "measuring" }, heldUntil: UNTIL });
    const h = healthOf(input({ standing, regimes }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause", regime: null, regimeByAsset: { SOL: null, BTC: null, ETH: null } });
    expect(healthHttpStatus(h)).toBe(200);
    expect(h.alerts.every((a) => a.level === "warn" && a.byDesign)).toBe(true);
    expect(h.alerts.filter((a) => a.signal === "regime").map((a) => a.detail)).toEqual(
      ["SOL", "BTC", "ETH"].map(
        (s) =>
          `The keeper is still measuring ${s} volatility, which takes about 6 minutes after it restarts (about 5 min left). Live ${s} cover opens as soon as it is measured. Covers already bought keep tracking and settle as usual.`,
      ),
    );
    expect(h.alerts.find((a) => a.signal === "standing")?.detail).toBe(
      "Standing pools are closed on SOL, BTC and ETH by the restart rule (no live pool until volatility is measured again) until ~7:40 AM CST (by design).",
    );
    expect(h.haltReason).toBe(
      "Safety pause: measuring volatility after a keeper restart: no live SOL, BTC and ETH cover until it is measured (~7:40 AM CST). " +
        "The sandbox runs as usual. Standing pools on SOL, BTC and ETH reopen once volatility is measured again (~7:40 AM CST).",
    );
  });

  it("with an asset in CRISIS too, both are told, the crisis first", () => {
    const h = healthOf(input({ standing: null, standingEnabled: false, regimes: { ...regimes, BTC: ALL_CRISIS.BTC } }));
    expect(h).toMatchObject({ status: "amber", mode: "safety-pause" });
    expect(h.haltReason).toBe(
      "Safety pause: new cover is paused on BTC because the market moved too fast. Open covers keep tracking and settle as usual. " +
        "Measuring volatility after a keeper restart: no live SOL and ETH cover until it is measured (~7:40 AM CST). The sandbox runs as usual.",
    );
  });
});
