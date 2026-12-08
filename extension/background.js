/**
 * Liqback for Phoenix: the service worker. Wallet watch and the toolbar badge.
 *
 * For the one wallet the trader pasted (chrome.storage.local, the extension's own storage) it reads,
 * from the Liqback site only, that wallet's portfolio: its open Phoenix positions with their cover state
 * and an estimated premium (GET /api/portfolio), or, where the site does not serve that yet, the
 * positions and the keeper's public pool list (lib/watch.js says what each is and what the states mean). It writes the result to the extension's
 * own storage, where the popup and the card on Phoenix read it, and puts the number of positions that
 * read "Not covered" on the toolbar button.
 *
 * It never touches a wallet, signs nothing, sends nothing but the public address in the read's URL,
 * sends no cookies (credentials: "omit"), and reads no page.
 */
import { STORAGE_KEY, readStored } from "./lib/airbag.js";
import {
  REFRESH,
  WATCH_KEY,
  badgeText,
  badgeTitle,
  buildWatch,
  itemsFromReads,
  poolsUrl,
  portfolioUrl,
  positionsUrl,
  readPoolsAnswer,
  readPortfolioAnswer,
  readPositionsAnswer,
  readWatch,
} from "./lib/watch.js";

const ALARM = "liqback-watch";
const area = chrome.storage.local;

/** The pool list, kept while this worker is awake (it is cheap to read again when it is not). */
let pools = { at: 0, read: null };
let running = null;

async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REFRESH.timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    let body = null;
    try {
      body = await res.json();
    } catch {
      // Not JSON: read as no answer.
    }
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

async function readPools(now) {
  if (pools.read && pools.read.ok && now - pools.at < REFRESH.poolsMaxAgeMs) return pools.read;
  const { body } = await getJson(poolsUrl());
  const read = readPoolsAnswer(body);
  if (read.ok) pools = { at: now, read };
  return read;
}

/** Whether the site served /api/portfolio last time; a 404 is not asked again for an hour. */
let portfolioMissingAt = 0;
const PORTFOLIO_RETRY_MS = 60 * 60_000;

/** The wallet's positions with their cover state: the site's portfolio, or, where it has none yet, the two reads it is built from. */
async function readWallet(wallet, now) {
  if (now - portfolioMissingAt >= PORTFOLIO_RETRY_MS) {
    const { status, body } = await getJson(portfolioUrl(wallet));
    const read = readPortfolioAnswer(status, body, wallet);
    if (read.ok || read.reason !== "missing") return read;
    portfolioMissingAt = now;
  }
  const { status, body } = await getJson(positionsUrl(wallet));
  const positionsRead = readPositionsAnswer(status, body, wallet);
  const poolsRead = positionsRead.ok && positionsRead.positions.length > 0 ? await readPools(now) : { ok: true, pools: [] };
  return itemsFromReads(positionsRead, poolsRead);
}

async function paintBadge(watch) {
  const text = watch && watch.ok ? badgeText(watch.uncovered) : "";
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: "#FF4D00" });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: "#111111" });
  await chrome.action.setTitle({ title: badgeTitle(watch) });
}

/**
 * Read again unless the last read of this wallet is younger than REFRESH.minGapMs (or `force`).
 * Calls that arrive together share one read. Returns what is stored.
 */
function refresh(force = false) {
  if (running) return running;
  running = (async () => {
    const got = await area.get([STORAGE_KEY, WATCH_KEY]);
    const { wallet } = readStored(got[STORAGE_KEY]);
    const previous = readWatch(got[WATCH_KEY]);
    const now = Date.now();
    if (!force && previous && previous.wallet === wallet && now - previous.at < REFRESH.minGapMs) return previous;

    let watch;
    if (!wallet) {
      watch = buildWatch({ wallet: "", at: now });
    } else {
      watch = buildWatch({ wallet, at: now, read: await readWallet(wallet, now), previous });
    }
    await area.set({ [WATCH_KEY]: watch });
    await paintBadge(watch);
    return watch;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function ensureAlarm() {
  if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { periodInMinutes: REFRESH.alarmMinutes, delayInMinutes: 0.1 });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  refresh(true);
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  refresh(true);
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) refresh();
});

// A new or forgotten address is read at once.
chrome.storage.onChanged.addListener((changes, where) => {
  if (where !== "local" || !changes[STORAGE_KEY]) return;
  const before = readStored(changes[STORAGE_KEY].oldValue).wallet;
  const after = readStored(changes[STORAGE_KEY].newValue).wallet;
  if (before !== after) refresh(true);
});

// The popup and the card on Phoenix ask for a fresh read; only this extension's own pages and scripts can ask.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !msg || msg.type !== "liqback-watch") return false;
  refresh(false).then(reply, () => reply(null));
  return true;
});

ensureAlarm();
