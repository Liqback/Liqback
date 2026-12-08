/**
 * Liqback for Phoenix: the popup, and the same page as the panel the pill opens on Phoenix.
 *
 * It reads one address from its own field, points one key at the cover link for it and, where the
 * Liqback site allows it (CARD_IN_EXTENSION_PAGES), frames the Liqback cover card. It keeps the address
 * and the market in chrome.storage.local (the extension's own storage). It makes no network request of
 * its own: the only thing ever loaded from the web is the framed card, from the Liqback origin, and the
 * extension's content policy allows nothing else.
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

  const src = embedUrl({ wallet, symbol, theme: "dark" });
  if (src) showCard(src);
  else {
    dropFrame();
    app.dataset.card = "idle";
  }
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
    if (where !== "local" || !changes[STORAGE_KEY] || document.activeElement === field) return;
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
      saved = readStored((await area.get(STORAGE_KEY))[STORAGE_KEY]);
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
  if (!field.value) field.focus();
}

start();
