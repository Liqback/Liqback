import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SITE_ORIGIN } from "./airbag.js";
import {
  DISMISS_MAX,
  LIQ_BUFFER,
  MAX_STRIKE_GAP,
  NETWORK_LINE,
  READ_LINE,
  REFRESH,
  MIN_MARGIN_USD,
  STATUS_WORDS,
  sizeText,
  tooSmallText,
  addDismissed,
  badgeText,
  badgeTitle,
  buildWatch,
  coverStatus,
  dirForSide,
  dismissKey,
  formatUsd,
  itemsFromReads,
  pickCardEntry,
  portfolioUrl,
  readPortfolioAnswer,
  poolsUrl,
  positionsUrl,
  readDismissed,
  readPoolsAnswer,
  readPositionsAnswer,
  readWatch,
  strikeQualifies,
} from "./watch.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(here, "..", "fixtures", name), "utf8"));

// Recorded from the live site on 2026-12-08 (extension/fixtures, each file says how).
const ONE = fixture("positions-one-sol-long.json");
const THREE = fixture("positions-three-longs.json");
// The recorded longs carry $1.79 to $2.57 of margin, under the $10 cover needs: they read Too small to
// cover. The list itself is tested on the same positions with $20 more margin each (not recorded).
const ROOMY = { ...THREE, positions: THREE.positions.map((p) => ({ ...p, collateralUsd: p.collateralUsd + 20 })) };
const FLAT = fixture("positions-flat.json");
const STATE = fixture("keeper-state.json");

describe("the site's rules, mirrored", () => {
  it("joins a pool by the same buffer and gap as src/lib/engine/strikes.ts", () => {
    const src = readFileSync(join(here, "..", "..", "src", "lib", "engine", "strikes.ts"), "utf8");
    expect(src).toMatch(new RegExp(`export const LIQ_BUFFER\\s*=\\s*${LIQ_BUFFER};`));
    expect(src).toMatch(new RegExp(`export const MAX_STRIKE_GAP\\s*=\\s*${MAX_STRIKE_GAP};`));
    // The comparison itself, word for word modulo spacing.
    expect(src).toMatch(/return strike >= lo - 1e-9 && strike <= hi \+ 1e-9;/);
  });

  it("pays a long from a DN pool and a short from an UP pool", () => {
    expect(dirForSide("long")).toBe("DN");
    expect(dirForSide("short")).toBe("UP");
  });

  it("takes a strike 0.5% to 1.5% on the safe side of the liquidation line, and no other", () => {
    expect(strikeQualifies("long", 100, 100.5)).toBe(true);
    expect(strikeQualifies("long", 100, 101.5)).toBe(true);
    expect(strikeQualifies("long", 100, 100.4)).toBe(false);
    expect(strikeQualifies("long", 100, 101.6)).toBe(false);
    expect(strikeQualifies("long", 100, 99)).toBe(false);
    expect(strikeQualifies("short", 100, 99.5)).toBe(true);
    expect(strikeQualifies("short", 100, 98.5)).toBe(true);
    expect(strikeQualifies("short", 100, 99.6)).toBe(false);
    expect(strikeQualifies("short", 100, 101)).toBe(false);
  });

  it("reads only from the Liqback origin", () => {
    const w = ONE.authority;
    expect(positionsUrl(w)).toBe(`${SITE_ORIGIN}/api/phoenix/position?authority=${w}`);
    expect(poolsUrl()).toBe(`${SITE_ORIGIN}/api/keeper/state`);
    for (const bad of ["", "abc", `${w}&x=1`, null, undefined]) expect(positionsUrl(bad)).toBeNull();
    expect(new URL(positionsUrl(w)).origin).toBe("https://liqback.fun");
  });

  it("asks no more often than the site's cache and Phoenix's pace allow", () => {
    expect(REFRESH.minGapMs).toBeGreaterThanOrEqual(15_000);
    expect(REFRESH.visibleMs).toBeGreaterThanOrEqual(REFRESH.minGapMs);
    expect(REFRESH.alarmMinutes).toBeGreaterThanOrEqual(1);
    expect(REFRESH.poolsMaxAgeMs).toBeGreaterThanOrEqual(30_000);
  });
});

describe("reading the site's answers", () => {
  it("keeps the shown fields of each position, and only for the wallet asked about", () => {
    const r = readPositionsAnswer(200, ONE, ONE.authority);
    expect(r.ok).toBe(true);
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ symbol: "SOL", side: "long", liqPrice: 56.22, sizeBase: 64.88 });
    expect(Object.keys(r.positions[0])).not.toContain("authority");
    expect(readPositionsAnswer(200, ONE, THREE.authority)).toEqual({ ok: false, reason: "down" });
    expect(readPositionsAnswer(200, THREE, THREE.authority).positions.map((p) => p.symbol)).toEqual(["ETH", "SOL", "BTC"]);
    expect(readPositionsAnswer(200, FLAT, FLAT.authority)).toEqual({ ok: true, positions: [] });
  });

  it("drops a malformed position and reads Phoenix's -1 as no liquidation price", () => {
    const w = ONE.authority;
    const p = ONE.positions[0];
    const body = {
      ok: true,
      authority: w,
      positions: [{ ...p, symbol: "DOGE" }, { ...p, side: "up" }, { ...p, sizeBase: 0 }, { ...p, authority: "x" }, null, { ...p, liqPrice: -1, distanceToLiqPct: -1 }],
    };
    const r = readPositionsAnswer(200, body, w);
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0].liqPrice).toBeNull();
    expect(r.positions[0].distanceToLiqPct).toBeNull();
  });

  it("names why a read failed", () => {
    const w = ONE.authority;
    expect(readPositionsAnswer(429, { ok: false, retrying: true }, w)).toEqual({ ok: false, reason: "busy" });
    expect(readPositionsAnswer(502, null, w)).toEqual({ ok: false, reason: "busy" });
    expect(readPositionsAnswer(400, { ok: false }, w)).toEqual({ ok: false, reason: "refused" });
    expect(readPositionsAnswer(0, null, w)).toEqual({ ok: false, reason: "down" });
  });

  it("keeps the open live pools of the keeper's list", () => {
    const r = readPoolsAnswer(STATE);
    expect(r.ok).toBe(true);
    // At the recording: 17 pools listed, 8 open (all standing pools), none demo.
    expect(STATE.markets).toHaveLength(17);
    expect(r.pools).toHaveLength(8);
    expect(r.pools.every((p) => p.endTs > STATE.now)).toBe(true);
    const base = { ...STATE.markets[0], endTs: STATE.now + 600 };
    const more = readPoolsAnswer({
      now: STATE.now,
      markets: [base, { ...base, demo: true }, { ...base, touch: { price: 1 } }, { ...base, resolved: { side: "yes" } }, { ...base, endTs: STATE.now }, { ...base, symbol: "DOGE" }],
    });
    expect(more.pools).toHaveLength(1);
    expect(readPoolsAnswer(null).ok).toBe(false);
    expect(readPoolsAnswer({ markets: [] }).ok).toBe(false);
  });
});

describe("Not covered, and what it can and cannot say", () => {
  const sol = readPositionsAnswer(200, ONE, ONE.authority).positions[0];
  const pools = readPoolsAnswer(STATE);

  it("reads the recorded SOL long as Not covered: the nearest SOL DN pool is above the line but not within its join band", () => {
    // Liquidation 56.22: a pool serves it between 56.50 and 57.06. The open SOL DN pool sat at 56.44.
    expect(pools.pools.find((p) => p.symbol === "SOL" && p.dir === "DN").strike).toBe(56.44);
    expect(coverStatus(sol, pools)).toBe("not-covered");
  });

  it("reads a pool at the line as a pool, never as this trader's cover", () => {
    const withPool = { ok: true, pools: [...pools.pools, { symbol: "SOL", dir: "DN", strike: 56.6, endTs: STATE.now + 3600 }] };
    expect(coverStatus(sol, withPool)).toBe("pool-open");
    expect(STATUS_WORDS["pool-open"]).toEqual({ chip: "Pool open", sub: "A cover pool is open at this line; it may not be yours." });
    // The wrong direction or market does not count.
    expect(coverStatus(sol, { ok: true, pools: [{ symbol: "SOL", dir: "UP", strike: 56.6, endTs: 0 }] })).toBe("not-covered");
    expect(coverStatus(sol, { ok: true, pools: [{ symbol: "ETH", dir: "DN", strike: 56.6, endTs: 0 }] })).toBe("not-covered");
  });

  it("says unknown when the pool list was not read, and Not covered when there is no line to cover", () => {
    expect(coverStatus(sol, { ok: false, pools: [] })).toBe("unknown");
    expect(coverStatus({ ...sol, liqPrice: null }, pools)).toBe("not-covered");
  });
});

describe("the watch record", () => {
  const at = 1_796_758_000_000;
  const poolsRead = readPoolsAnswer(STATE);

  it("lists the three longs, Not covered first, the closest to liquidation first", () => {
    const w = ROOMY.authority;
    const watch = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, ROOMY, w), poolsRead) });
    expect(watch.ok).toBe(true);
    expect(watch.uncovered).toBe(3);
    expect(watch.entries.map((e) => e.symbol)).toEqual(["BTC", "ETH", "SOL"]);
    const btc = watch.entries[0];
    expect(btc.title).toBe("BTC long · 11x");
    expect(btc.size).toBe("size $19.01 · margin $21.79");
    expect(sizeText({ symbol: "BTC", sizeBase: 0.0004, notionalUsd: null })).toBe("size 0.0004 BTC");
    expect(sizeText({ symbol: "BTC", sizeBase: 0.0004, notionalUsd: 19.0068, collateralUsd: 50, marginShared: 3 })).toBe("size $19.01");
    expect(btc.liqText).toBe("Liquidation $43,591 · 8.3% away");
    expect(btc.chip).toBe("Not covered");
    expect(btc.coverUrl).toBe(`${SITE_ORIGIN}/?wallet=${w}&symbol=BTC&autostart=1&window=1h`);
    expect(watch.entries[1].title).toBe("ETH long · 7.8x");
    expect(watch.entries[1].liqText).toBe("Liquidation $1,280.30 · 11.0% away");
    expect(readWatch(JSON.parse(JSON.stringify(watch)))).toEqual(watch);
  });

  it("reads the recorded longs, each under $10 of margin, as Too small to cover: no price, no cover link, not on the badge", () => {
    expect(MIN_MARGIN_USD).toBe(10);
    const w = THREE.authority;
    const watch = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, THREE, w), poolsRead) });
    expect(watch.uncovered).toBe(0);
    expect(watch.tooSmall).toBe(3);
    expect(watch.cheapest).toBeNull();
    expect(watch.nudge).toBe("3 open positions · all under the $10 margin cover needs.");
    expect(badgeText(watch.uncovered)).toBe("");
    const eth = watch.entries.find((e) => e.symbol === "ETH");
    expect(eth).toMatchObject({ status: "too-small", chip: "Too small to cover", coverUrl: null, premiumUsdc: null, estimateText: null });
    expect(eth.sub).toBe("Margin $2.21 · cover needs at least $10 of margin.");
    expect(eth.size).toBe("size $17.27 · margin $2.21");
    expect(tooSmallText({ collateralUsd: -1 })).toBe("Margin $0.00 · cover needs at least $10 of margin.");
    // With one coverable position beside them, the line names both.
    const mixed = buildWatch({
      wallet: w,
      at,
      read: itemsFromReads(readPositionsAnswer(200, { ...THREE, positions: THREE.positions.map((p, i) => (i === 0 ? { ...p, collateralUsd: 30 } : p)) }, w), poolsRead),
    });
    expect(mixed.uncovered).toBe(1);
    expect(mixed.nudge).toBe("1 open position not covered · 2 too small");
    // A position card on Phoenix still shows for its market, with the why and without the cover key.
    expect(pickCardEntry(watch, "ETH", [])).toBe(eth);
    expect(pickCardEntry(watch, null, [])).toBeNull();
  });

  it("keeps the last good list, marked stale, when Phoenix is busy", () => {
    const w = ONE.authority;
    const good = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, ONE, w), poolsRead) });
    const busy = buildWatch({ wallet: w, at: at + 20_000, read: itemsFromReads({ ok: false, reason: "busy" }, poolsRead), previous: good });
    expect(busy.stale).toBe(true);
    expect(busy.entries).toEqual(good.entries);
    // Not for another wallet's list.
    const other = buildWatch({ wallet: THREE.authority, at, read: itemsFromReads({ ok: false, reason: "busy" }, poolsRead), previous: good });
    expect(other).toMatchObject({ ok: false, reason: "busy", entries: [], uncovered: 0 });
  });

  it("is empty with no wallet, and has nothing to count for a flat one", () => {
    expect(buildWatch({ wallet: "", at })).toMatchObject({ wallet: "", entries: [], uncovered: 0 });
    const flat = buildWatch({ wallet: FLAT.authority, at, read: itemsFromReads(readPositionsAnswer(200, FLAT, FLAT.authority), poolsRead) });
    expect(flat).toMatchObject({ ok: true, entries: [], uncovered: 0 });
    expect(badgeTitle(flat)).toMatch(/No open Phoenix positions/);
  });

  it("puts the uncovered count on the badge, and says the network in its title", () => {
    expect(badgeText(0)).toBe("");
    expect(badgeText(undefined)).toBe("");
    expect(badgeText(3)).toBe("3");
    expect(badgeText(12)).toBe("9+");
    const w = ROOMY.authority;
    const watch = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, ROOMY, w), poolsRead) });
    expect(badgeTitle(watch)).toBe(`Liqback for Phoenix · ${NETWORK_LINE} · 3 positions not covered`);
    expect(badgeTitle(null)).toContain(NETWORK_LINE);
  });

  it("formats prices in each market's precision", () => {
    expect(formatUsd("SOL", 56.22)).toBe("$56.22");
    expect(formatUsd("BTC", 43591.4)).toBe("$43,591");
    expect(formatUsd("ETH", 1280.3)).toBe("$1,280.30");
  });
});

describe("the card on Phoenix", () => {
  const at = 1_796_758_000_000;
  const w = ROOMY.authority;
  const watch = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, ROOMY, w), readPoolsAnswer(STATE)) });

  it("shows the market in view, else the first Not covered", () => {
    expect(pickCardEntry(watch, "SOL", []).symbol).toBe("SOL");
    expect(pickCardEntry(watch, null, []).symbol).toBe("BTC");
    expect(pickCardEntry(null, "SOL", [])).toBeNull();
    expect(pickCardEntry({ ...watch, ok: false }, "SOL", [])).toBeNull();
  });

  it("stays closed for a position the trader closed it on, and shows again for a new one", () => {
    const sol = watch.entries.find((e) => e.symbol === "SOL");
    const closed = addDismissed([], sol.dismissKey);
    expect(pickCardEntry(watch, "SOL", closed).symbol).toBe("BTC");
    const all = watch.entries.reduce((list, e) => addDismissed(list, e.dismissKey), []);
    expect(pickCardEntry(watch, "SOL", all)).toBeNull();
    const reopened = { ...THREE.positions[1], entryPrice: 70 };
    expect(dismissKey(reopened)).not.toBe(sol.dismissKey);
  });

  it("remembers at most DISMISS_MAX closed cards, as strings", () => {
    let list = [];
    for (let i = 0; i < DISMISS_MAX + 10; i++) list = addDismissed(list, `k${i}`);
    expect(list).toHaveLength(DISMISS_MAX);
    expect(list.at(-1)).toBe(`k${DISMISS_MAX + 9}`);
    expect(readDismissed([1, "a", null, "x".repeat(300)])).toEqual(["a"]);
    expect(readDismissed("nope")).toEqual([]);
  });

  it("says where the position is read and where cover runs", () => {
    expect(READ_LINE).toMatch(/Phoenix mainnet/);
    expect(READ_LINE).toMatch(/devnet/);
    expect(READ_LINE).toMatch(/test money/);
    const pill = readFileSync(join(here, "..", "content", "pill.js"), "utf8");
    expect(pill).toContain("Public Beta · Devnet · test money");
    expect(pill).toMatch(/Position read on Phoenix mainnet, read-only\. Cover runs on Solana devnet with test money/);
    expect(pill).toMatch(/Not affiliated with Phoenix/);
  });
});

describe("the site's portfolio answer (GET /api/portfolio)", () => {
  const PF = fixture("portfolio-three-longs-margin20.json");
  const RECORDED = fixture("portfolio-three-longs.json");
  const at = 1_796_758_000_000;
  const w = PF.authority;

  it("reads the recorded answer's Too small to cover rows, with no estimate, the same as the fallback", () => {
    const read = readPortfolioAnswer(200, RECORDED, w);
    expect(read.items.map((i) => i.status)).toEqual(["too-small", "too-small", "too-small"]);
    const viaSite = buildWatch({ wallet: w, at, read });
    const viaReads = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, THREE, w), readPoolsAnswer(STATE)) });
    expect(viaSite.entries).toEqual(viaReads.entries);
    expect(viaSite.nudge).toBe("3 open positions · all under the $10 margin cover needs.");
  });

  it("reads the rows, their states and estimates, and builds the same list as the fallback", () => {
    const read = readPortfolioAnswer(200, PF, w);
    expect(read.ok).toBe(true);
    expect(read.items.map((i) => [i.position.symbol, i.status])).toEqual([
      ["BTC", "not-covered"],
      ["ETH", "not-covered"],
      ["SOL", "not-covered"],
    ]);
    const viaSite = buildWatch({ wallet: w, at, read });
    const viaReads = buildWatch({ wallet: w, at, read: itemsFromReads(readPositionsAnswer(200, ROOMY, w), readPoolsAnswer(STATE)) });
    const strip = (e) => ({ ...e, premiumUsdc: null, estimateText: null });
    expect(viaSite.entries.map(strip)).toEqual(viaReads.entries.map(strip));
    expect(viaSite.uncovered).toBe(3);
    expect(viaSite.entries[0].estimateText).toBe("$0.67 (estimate) · 1h window · test money");
    expect(viaSite.cheapest).toEqual({ symbol: "BTC", premiumUsdc: 0.67 });
    expect(viaSite.nudge).toBe("3 open positions not covered · Cover from $0.67 (estimate)");
    // The fallback has no estimate, so its line stops after the count.
    expect(viaReads.nudge).toBe("3 open positions not covered");
  });

  it("falls back on a 404, and names the other failures as the position read does", () => {
    expect(readPortfolioAnswer(404, null, w)).toEqual({ ok: false, reason: "missing" });
    expect(readPortfolioAnswer(429, { ok: false, retrying: true }, w)).toEqual({ ok: false, reason: "busy" });
    expect(readPortfolioAnswer(400, { ok: false }, w)).toEqual({ ok: false, reason: "refused" });
    expect(readPortfolioAnswer(200, PF, ONE.authority)).toEqual({ ok: false, reason: "down" });
    expect(portfolioUrl(w)).toBe(`${SITE_ORIGIN}/api/portfolio?wallet=${w}`);
    expect(portfolioUrl("nope")).toBeNull();
  });

  it("drops a row with an unknown state or a bad estimate, and shows Covered without an estimate", () => {
    const row = PF.rows[0];
    const body = {
      ...PF,
      rows: [{ ...row, state: "maybe" }, { ...row, id: "x:1:BTC", estimate: { premiumUsdc: -1, payoutUsdc: 1 } }, { ...row, id: "y:1:BTC", state: "covered" }],
    };
    const read = readPortfolioAnswer(200, body, w);
    expect(read.items).toHaveLength(2);
    expect(read.items[0].estimate).toBeNull();
    const watch = buildWatch({ wallet: w, at, read });
    const covered = watch.entries.find((e) => e.status === "covered");
    expect(covered).toMatchObject({ chip: "Covered", estimateText: null, premiumUsdc: null });
    expect(watch.entries.at(-1)).toBe(covered);
    expect(watch.uncovered).toBe(1);
  });
});
