/**
 * The service worker (background.js) run against a stand-in for chrome.* and the recorded answers in
 * extension/fixtures. No browser, no network: fetch is replaced and every call to it is checked.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { STORAGE_KEY } from "./airbag.js";
import { DISMISS_KEY, WATCH_KEY } from "./watch.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(here, "..", "fixtures", name), "utf8"));
// The recorded longs are each under the $10 of margin cover needs; the worker is tested on the same
// longs with $20 more margin each (portfolio-three-longs-margin20.json is built from the same).
const RECORDED_THREE = fixture("positions-three-longs.json");
const THREE = { ...RECORDED_THREE, positions: RECORDED_THREE.positions.map((p) => ({ ...p, collateralUsd: p.collateralUsd + 20 })) };
const ONE = fixture("positions-one-sol-long.json");
const STATE = fixture("keeper-state.json");
const PF = fixture("portfolio-three-longs-margin20.json");

const listeners = { changed: [], message: [], alarm: [], installed: [], startup: [] };
const store = {};
const badge = { text: null, color: null, title: null };
const alarms = new Map();
const calls = [];
let phoenixBusy = false;
/** Whether the site serves GET /api/portfolio (it does not until the route is deployed: 404). */
let portfolioServed = true;

function fire(list, ...args) {
  for (const fn of list) fn(...args);
}

const chromeStub = {
  runtime: {
    id: "liqback-ext",
    onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
    onStartup: { addListener: (fn) => listeners.startup.push(fn) },
    onMessage: { addListener: (fn) => listeners.message.push(fn) },
  },
  storage: {
    local: {
      async get(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: store[k], newValue: structuredClone(v) };
          store[k] = structuredClone(v);
        }
        fire(listeners.changed, changes, "local");
      },
    },
    onChanged: { addListener: (fn) => listeners.changed.push(fn) },
  },
  alarms: {
    get: async (name) => alarms.get(name),
    create: async (name, info) => void alarms.set(name, { name, ...info }),
    onAlarm: { addListener: (fn) => listeners.alarm.push(fn) },
  },
  action: {
    setBadgeText: async ({ text }) => void (badge.text = text),
    setBadgeBackgroundColor: async ({ color }) => void (badge.color = color),
    setBadgeTextColor: async () => {},
    setTitle: async ({ title }) => void (badge.title = title),
  },
};

async function fakeFetch(url, init) {
  calls.push({ url, init });
  const u = new URL(url);
  const json = (status, body) => ({ status, json: async () => body });
  if (u.pathname === "/api/keeper/state") return json(200, STATE);
  if (u.pathname === "/api/portfolio") {
    if (!portfolioServed) return json(404, null);
    if (phoenixBusy) return json(429, { ok: false, retrying: true });
    const a = u.searchParams.get("wallet");
    if (a === PF.authority) return json(200, PF);
    return json(200, { ok: true, authority: a, rows: [], uncovered: 0, cheapest: null });
  }
  if (u.pathname === "/api/phoenix/position") {
    if (phoenixBusy) return json(429, { ok: false, retrying: true });
    const a = u.searchParams.get("authority");
    if (a === THREE.authority) return json(200, THREE);
    if (a === ONE.authority) return json(200, ONE);
    return json(200, { ok: true, authority: a, positions: [] });
  }
  return json(404, null);
}

/** Let the worker's chained promises run out. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

const ask = (sender = { id: "liqback-ext" }) =>
  new Promise((resolve) => {
    let answered = false;
    const kept = listeners.message.map((fn) => fn({ type: "liqback-watch" }, sender, (v) => ((answered = true), resolve(v))));
    if (!kept.some(Boolean)) resolve(answered ? undefined : "not-handled");
  });

const send = (msg, sender = { id: "liqback-ext" }) =>
  new Promise((resolve) => {
    const kept = listeners.message.map((fn) => fn(msg, sender, resolve));
    if (!kept.some(Boolean)) resolve("not-handled");
  });

beforeAll(async () => {
  vi.stubGlobal("chrome", chromeStub);
  vi.stubGlobal("fetch", fakeFetch);
  await import("../background.js");
  await settle();
});

describe("the service worker", () => {
  it("sets its alarm when it starts", () => {
    expect(alarms.get("liqback-watch")).toMatchObject({ periodInMinutes: 2 });
  });

  it("reads a newly pasted wallet's portfolio at once and puts the uncovered count on the badge", async () => {
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: THREE.authority, symbol: "SOL" } });
    await settle();
    const watch = store[WATCH_KEY];
    expect(watch).toMatchObject({ wallet: THREE.authority, ok: true, uncovered: 3, nudge: "3 open positions not covered · Cover from $0.67 (estimate)" });
    expect(badge).toMatchObject({ text: "3", color: "#FF4D00" });
    expect(badge.title).toMatch(/3 positions not covered/);
    // One read: the site's portfolio.
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/portfolio"]);
  });

  it("only ever calls the Liqback origin, without cookies", () => {
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe("https://liqback.fun");
      expect(c.init).toMatchObject({ credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    }
  });

  it("answers its own pages from the last read when it is younger than 15 s, and no one else", async () => {
    const before = calls.length;
    const got = await ask();
    expect(got).toMatchObject({ wallet: THREE.authority, uncovered: 3 });
    expect(calls.length).toBe(before);
    expect(await ask({ id: "someone-else" })).toBe("not-handled");
  });

  it("keeps the last list, marked stale, when Phoenix is busy on an alarm", async () => {
    store[WATCH_KEY] = { ...store[WATCH_KEY], at: 0 };
    phoenixBusy = true;
    fire(listeners.alarm, { name: "liqback-watch" });
    await settle();
    phoenixBusy = false;
    expect(store[WATCH_KEY]).toMatchObject({ ok: true, stale: true, reason: "busy", uncovered: 3 });
    expect(badge.text).toBe("3");
  });

  it("works out the card on Phoenix for the content script, which imports nothing (L6)", async () => {
    const first = await send({ type: "liqback-card", path: "/" });
    expect(first).toMatchObject({ uncovered: 3, badge: "3" });
    expect(first.entry).toMatchObject({ status: "not-covered" });
    // Closing it is the service worker's write; the next card is another position.
    expect(await send({ type: "liqback-dismiss", key: first.entry.dismissKey })).toBe(true);
    expect(store[DISMISS_KEY]).toContain(first.entry.dismissKey);
    const next = await send({ type: "liqback-card", path: "/", fresh: true });
    expect(next.entry.dismissKey).not.toBe(first.entry.dismissKey);
    expect(await send({ type: "liqback-dismiss", key: 7 })).toBe(false);
    expect(await send({ type: "liqback-card", path: "/" }, { id: "someone-else" })).toBe("not-handled");
    expect(await send({ type: "liqback-other" })).toBe("not-handled");
    delete store[DISMISS_KEY];
  });

  it("follows a change of wallet, reads the two answers where the site has no portfolio yet, and clears the badge when the wallet is forgotten", async () => {
    portfolioServed = false;
    const before = calls.length;
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: ONE.authority, symbol: "SOL" } });
    await settle();
    expect(store[WATCH_KEY]).toMatchObject({ wallet: ONE.authority, uncovered: 1, nudge: "1 open position not covered" });
    expect(calls.slice(before).map((c) => new URL(c.url).pathname)).toEqual(["/api/portfolio", "/api/phoenix/position", "/api/keeper/state"]);
    expect(badge.text).toBe("1");
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: "", symbol: "SOL" } });
    await settle();
    expect(store[WATCH_KEY]).toMatchObject({ wallet: "", entries: [] });
    expect(badge.text).toBe("");
  });
});
