/**
 * The service worker (background.js) run against a stand-in for chrome.* and the recorded answers in
 * extension/fixtures. No browser, no network: fetch is replaced and every call to it is checked.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { STORAGE_KEY } from "./airbag.js";
import { WATCH_KEY } from "./watch.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(here, "..", "fixtures", name), "utf8"));
const THREE = fixture("positions-three-longs.json");
const ONE = fixture("positions-one-sol-long.json");
const STATE = fixture("keeper-state.json");

const listeners = { changed: [], message: [], alarm: [], installed: [], startup: [] };
const store = {};
const badge = { text: null, color: null, title: null };
const alarms = new Map();
const calls = [];
let phoenixBusy = false;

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

  it("reads a newly pasted wallet at once and puts the uncovered count on the badge", async () => {
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: THREE.authority, symbol: "SOL" } });
    await settle();
    const watch = store[WATCH_KEY];
    expect(watch).toMatchObject({ wallet: THREE.authority, ok: true, uncovered: 3 });
    expect(badge).toMatchObject({ text: "3", color: "#FF4D00" });
    expect(badge.title).toMatch(/3 positions not covered/);
    expect(calls.map((c) => new URL(c.url).pathname).sort()).toEqual(["/api/keeper/state", "/api/phoenix/position"]);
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

  it("follows a change of wallet, and clears the badge when the wallet is forgotten", async () => {
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: ONE.authority, symbol: "SOL" } });
    await settle();
    expect(store[WATCH_KEY]).toMatchObject({ wallet: ONE.authority, uncovered: 1 });
    expect(badge.text).toBe("1");
    await chromeStub.storage.local.set({ [STORAGE_KEY]: { v: 1, wallet: "", symbol: "SOL" } });
    await settle();
    expect(store[WATCH_KEY]).toMatchObject({ wallet: "", entries: [] });
    expect(badge.text).toBe("");
  });
});
