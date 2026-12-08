/**
 * Liqback for Phoenix: the popup, and the same page as the panel the pill opens on Phoenix.
 *
 * It reads one address from its own field, points one key at the cover link for it and, where the
 * Liqback site allows it (CARD_IN_EXTENSION_PAGES), frames the Liqback cover card. It keeps the address
 * and the market in chrome.storage.local (the extension's own storage). It makes no network request of
 * its own: the only thing it loads from the web is the framed card, from the Liqback origin. The list of
 * the wallet's positions ("Your positions") is the service worker's last read (background.js), which
 * this page asks for and draws as text.
 */
import {
  CARD,
  CARD_IN_EXTENSION_PAGES,
  DEFAULT_SYMBOL,
  STORAGE_KEY,
  cleanWallet,
  coverLinkUrl,
  embedUrl,
  parsePanelHash,
  pickSymbol,
  readStored,
  shortWallet,
  toStored,
  walletStatus,
} from "./lib/airbag.js";
import { WATCH_KEY, readWatch } from "./lib/watch.js";

const HINT_EMPTY = "Read-only. Kept on this device, sent only to Liqback.";
const HINT_INVALID = "Check the address: 32 to 44 characters.";
const hintSaved = (wallet) => `Kept on this device · ${shortWallet(wallet)}`;
const KEY_READY = "Open in Liqback";
const KEY_WAITING = "Paste a wallet address first";

const $ = (id) => document.getElementById(id);
const app = $("app");
const field = $("wallet");
const view = $("view");
const openKey = $("open");

/** The extension's own storage, or nothing when this page is opened as a plain file. */
const area = typeof chrome !== "undefined" && chrome.storage ? chrome.storage.local : null;

const opened = parsePanelHash(location.hash);
if (opened.panel) document.documentElement.classList.add("is-panel");
if (!CARD_IN_EXTENSION_PAGES) document.documentElement.classList.add("no-card");

let symbol = DEFAULT_SYMBOL;
let frame = null;
let frameSrc = "";
let typing = 0;
/** The address that is saved right now ("" for none). */
let kept = "";
/** False until what was saved has been read. What the trader does before then is kept, and saved after. */
let loaded = false;
let touchedWallet = false;
let touchedSymbol = false;

function setSymbol(next) {
  symbol = pickSymbol(next) ?? DEFAULT_SYMBOL;
  for (const radio of document.querySelectorAll('input[name="symbol"]')) radio.checked = radio.value === symbol;
}

function dropFrame() {
  if (frame) frame.remove();
  frame = null;
  frameSrc = "";
}

/**
 * Frame the card for this URL. A card already on screen for the same URL is left alone.
 *
 * Only when CARD_IN_EXTENSION_PAGES says the site lets an extension page frame it. Where it does not,
 * Chrome draws its own error page in the frame and tells this page nothing (the frame "loads" either
 * way, and there is no honest way to tell from here), so no frame is made: the popup says in its own
 * words that the quote is on Liqback, and the key takes the trader there.
 */
function showCard(src) {
  if (!CARD_IN_EXTENSION_PAGES) {
    dropFrame();
    app.dataset.card = "on-airbag";
    return;
  }
  if (!navigator.onLine) {
    dropFrame();
    app.dataset.card = "offline";
    return;
  }
  if (frame && frameSrc === src) return;
  dropFrame();
  app.dataset.card = "loading";
  frame = document.createElement("iframe");
  frame.title = "Liqback cover card";
  frame.width = String(CARD.width);
  frame.height = String(CARD.height);
  frame.referrerPolicy = "no-referrer";
  frame.addEventListener("load", () => {
    app.dataset.card = "shown";
  });
  frameSrc = src;
  frame.src = src;
  view.append(frame);
}

/** Save the market and the address: the one in the field when it is valid, none when the field is empty, and the last valid one while the field holds a half-typed address. */
function save() {
  // Nothing is written before what was saved has been read (start, below), so a quick tap cannot wipe it.
  if (!loaded) return;
  const status = walletStatus(field.value);
  if (status !== "invalid") kept = cleanWallet(field.value);
  if (!area) return;
  area.set({ [STORAGE_KEY]: toStored({ wallet: kept, symbol }) });
}

/** Bring the page in line with what is in the field. */
function render() {
  const wallet = cleanWallet(field.value);
  const status = walletStatus(wallet);
  app.dataset.wallet = status;

  const link = coverLinkUrl({ wallet, symbol });
  if (link) {
    openKey.href = link;
    openKey.setAttribute("aria-disabled", "false");
    $("open-label").textContent = KEY_READY;
  } else {
    openKey.removeAttribute("href");
    openKey.setAttribute("aria-disabled", "true");
    $("open-label").textContent = KEY_WAITING;
  }

  $("hint-text").textContent = status === "ok" ? hintSaved(wallet) : status === "invalid" ? HINT_INVALID : HINT_EMPTY;
  $("clear").hidden = status === "empty";

  renderWatch();

  const src = embedUrl({ wallet, symbol, theme: "dark" });
  if (src) showCard(src);
  else {
    dropFrame();
    app.dataset.card = "idle";
  }
}

/** The last read the service worker stored (background.js), or null. */
let watch = null;

const WATCH_WORDS = {
  busy: "Phoenix is busy. Reading again shortly.",
  down: "Could not read Phoenix just now. Reading again shortly.",
  refused: "Liqback did not accept that address.",
};

function row(entry) {
  const li = document.createElement("li");
  li.className = "row";
  li.dataset.status = entry.status;
  const title = document.createElement("p");
  title.className = "row-title";
  title.append(entry.title);
  const size = document.createElement("small");
  size.textContent = entry.size;
  title.append(size);
  const liq = document.createElement("p");
  liq.className = "row-liq";
  liq.textContent = entry.liqText;
  const chip = document.createElement("span");
  chip.className = "chip";
  chip.dataset.status = entry.status;
  chip.textContent = entry.chip;
  chip.title = entry.sub;
  chip.setAttribute("aria-description", entry.sub);
  li.append(title, liq, chip);
  if (entry.estimateText) {
    const est = document.createElement("p");
    est.className = "row-est";
    est.textContent = entry.estimateText;
    li.append(est);
  }
  if (entry.coverUrl) {
    const key = document.createElement("a");
    key.className = "row-key";
    key.href = entry.coverUrl;
    key.target = "_blank";
    key.rel = "noopener noreferrer";
    key.textContent = "Cover ↗";
    key.title = "Open this position on Liqback, read-only, with the price for its cover on screen. Nothing is bought by the link.";
    li.append(key);
  }
  return li;
}

/** The wallet's positions, from the service worker's last read of the address in the field. */
function renderWatch() {
  const wallet = cleanWallet(field.value);
  const section = $("watch");
  section.hidden = walletStatus(wallet) !== "ok";
  if (section.hidden) return;
  const note = $("watch-note");
  const count = $("watch-count");
  const rows = $("rows");
  const mine = watch && watch.wallet === wallet ? watch : null;
  count.hidden = true;
  if (!mine) {
    note.textContent = "Reading your Phoenix positions…";
    rows.replaceChildren();
    return;
  }
  if (!mine.ok) {
    note.textContent = WATCH_WORDS[mine.reason] ?? WATCH_WORDS.down;
    rows.replaceChildren();
    return;
  }
  rows.replaceChildren(...mine.entries.map(row));
  note.textContent =
    mine.entries.length === 0 ? "No open Phoenix positions on this wallet." : mine.stale ? "Showing the last read; Phoenix did not answer just now." : "";
  if (mine.nudge) {
    count.hidden = false;
    count.textContent = mine.nudge;
  }
}

/** Ask the service worker to read again (it skips a read younger than 15 s). */
function askWatch() {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
  chrome.runtime.sendMessage({ type: "liqback-watch" }).then(
    (got) => {
      watch = readWatch(got);
      renderWatch();
    },
    () => {},
  );
}

/** A valid address is saved as it is entered; an emptied field forgets it; a half-typed one changes nothing. */
function onEdited() {
  const status = walletStatus(field.value);
  if (status !== "invalid") save();
  render();
}

field.addEventListener("input", () => {
  touchedWallet = true;
  clearTimeout(typing);
  typing = setTimeout(onEdited, 200);
});
field.addEventListener("paste", () => {
  touchedWallet = true;
  clearTimeout(typing);
  typing = setTimeout(onEdited, 0);
});
field.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && openKey.href) openKey.click();
});

$("symbols").addEventListener("change", (e) => {
  touchedSymbol = true;
  setSymbol(e.target.value);
  save();
  render();
});

$("clear").addEventListener("click", () => {
  touchedWallet = true;
  field.value = "";
  save();
  render();
  field.focus();
});

// The key without an address: put the trader in the field instead of going anywhere.
openKey.addEventListener("click", (e) => {
  if (openKey.getAttribute("aria-disabled") === "true") {
    e.preventDefault();
    field.focus();
  }
});
openKey.addEventListener("keydown", (e) => {
  if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    openKey.click();
  }
});
openKey.tabIndex = 0;

addEventListener("online", render);
addEventListener("offline", render);

// The popup and the panel on Phoenix share what is saved: a change in one shows in the other.
if (area && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, where) => {
    if (where !== "local") return;
    if (changes[WATCH_KEY]) {
      watch = readWatch(changes[WATCH_KEY].newValue);
      renderWatch();
    }
    if (!changes[STORAGE_KEY] || document.activeElement === field) return;
    const next = readStored(changes[STORAGE_KEY].newValue);
    // This page's own save comes back here too: nothing to do.
    if (next.wallet === kept && next.symbol === symbol) return;
    kept = next.wallet;
    field.value = next.wallet;
    if (!opened.symbol) setSymbol(next.symbol);
    render();
  });
}

async function start() {
  let saved = readStored(null);
  if (area) {
    try {
      const got = await area.get([STORAGE_KEY, WATCH_KEY]);
      saved = readStored(got[STORAGE_KEY]);
      watch = readWatch(got[WATCH_KEY]);
    } catch {
      // Storage could not be read: start blank, the trader pastes the address again.
    }
  }
  loaded = true;
  kept = saved.wallet;
  // What the trader typed or picked while storage was being read stays as they left it.
  if (!touchedWallet) field.value = saved.wallet;
  // On a Phoenix SOL, BTC or ETH page the panel opens on that market; anywhere else, on the saved one.
  if (!touchedSymbol) setSymbol(opened.symbol ?? saved.symbol);
  if (touchedWallet || touchedSymbol) save();
  render();
  askWatch();
  if (!field.value) field.focus();
}

start();
