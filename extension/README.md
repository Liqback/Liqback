# Liqback for Phoenix (developer preview)

A Chrome extension for Phoenix perp traders: paste your Phoenix wallet address, see what liquidation cover
costs for your position, and open that position in [Liqback](https://liqback.fun) in one click.
It is a launcher. The cover itself is bought on the Liqback site, on Solana devnet, with test money.

**Public Beta · Devnet · test money.** Not affiliated with Phoenix.

## What it does

- **Toolbar popup.** A field for a Phoenix wallet address, a SOL / BTC / ETH picker, the live Liqback cover
  card for that wallet (see "The live card" below), and one key, **Open in Liqback**. The key opens
  `https://liqback.fun/?wallet=<address>&symbol=<SOL|BTC|ETH>&autostart=1` in a new tab: Liqback on
  that wallet's position, read-only, with the quote on screen. Nothing is bought by the link; you still tap
  the key on Liqback.
- **On Phoenix's trading app** (`https://www.phoenix.trade`). A small "Liqback" pill in the bottom-left corner
  opens the same panel in place. On a SOL, BTC or ETH market page the panel opens on that market. The `×` on
  the pill hides it until the page is reloaded.
- **No position?** A quiet link opens Liqback's sandbox: a simulated position on test funds.

If the price touches the line just before your liquidation price, the payout locks at the touch and is
claimable when the window ends.

## The live card

The popup frames the site's own embeddable card (`/embed?wallet=…&symbol=…&theme=dark`) above the key. Its
price is an **estimate** for 100% liquidation cover over a 1h window; the final quote is on Liqback. The card
speaks for itself in every state: no open position on that market, no Phoenix account for the address,
liquidation too far or too close for cover, Phoenix busy or unreadable (the card reloads itself), and too
many card loads from one connection (it reloads itself after the wait).

The card needs the site to allow it. Chrome does not count a `chrome-extension://` page under
`frame-ancestors *` ("'*' matches only URLs with network schemes"), so the site answers `/embed` with
`Content-Security-Policy: frame-ancestors * chrome-extension:` (`next.config.ts`, `EMBED_CSP`). Against a
deployment that still sends the older `frame-ancestors *`, the card area shows Chrome's own "refused to
connect" page (seen in Chromium on 2026-12-07) and the key still works. The popup cannot see that refusal
(the frame "loads" either way), so there is one switch, `CARD_IN_EXTENSION_PAGES` in `lib/airbag.js`:

- **`true` (as shipped).** The card is framed. With the new header put in by a test browser, it showed in
  the popup and in the panel on Phoenix for every example wallet tried.
- **`false`.** No frame, and no request to Liqback until you press the key. The popup says "Your quote is on
  Liqback" and the key opens it. Checked loaded in Chromium against the live site.

## Load it unpacked

There is no build step and no dependency: the folder is the extension.

1. Get this repository on your machine (clone it or download the ZIP) and find the `extension/` folder.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension/` folder (the one that holds `manifest.json`).
5. Pin "Liqback for Phoenix" from the puzzle-piece menu, click it, and paste your Phoenix wallet address.

Edge (`edge://extensions`, turn on "Developer mode", "Load unpacked") and Brave (`brave://extensions`) use the
same extension platform and load the same folder unchanged. Brave's Shields can block frames from other
sites; if the card stays empty there, the **Open in Liqback** key still works. Firefox and Safari are not
supported. Needs Chrome 102 or newer.

## Permissions, and why

| In the manifest | Why |
| --- | --- |
| `storage` | Remembers the address you pasted and the market you picked, in the extension's own storage on this device (`chrome.storage.local`). Nothing is synced. |
| Content script on `https://www.phoenix.trade/*` | Draws the pill on Phoenix's trading app. This is the only site the extension runs on. Chrome words this as "read and change your data on www.phoenix.trade"; what the script reads is listed below. |
| `popup.html` web-accessible to `https://www.phoenix.trade/*` | Lets the pill show the extension's own panel in a frame on that page. No other site can load it. |
| Content policy: `frame-src https://liqback.fun` plus the site's older Vercel address (the same site), everything else `'none'` or `'self'` | The popup may frame the Liqback card and nothing else. `connect-src 'none'`: the extension's pages cannot make a network request of their own. |

No `tabs`, no `<all_urls>`, no host permissions, no background worker, no remote code, no analytics.

## What it never does

- It never touches a wallet. It does not look for a wallet in the page, connect to one, read a balance, or
  ask for a signature. It has no code that can build or send a transaction.
- It adds no script to Phoenix's page. The content script runs in the extension's isolated world and reads one
  thing from the page: the path in the address bar (for example `/SOL`), to pick the market. It does not read
  Phoenix's cookies, its stored data, its page content, your positions or your address. It listens to no
  keys; while the panel is open it listens for a click outside it, to close it.
- It never reads keys or seed phrases, and never asks for one. An address is public; that is all it takes.
- It sends your address to one place only: the Liqback site, in the card's URL and in the cover link. Liqback
  reads the position from Phoenix mainnet, read-only.
- It does not fill in the address for you. Phoenix's app could not be checked with a connected wallet when
  this was built, so reading an address from its page would be a guess. You paste it once and it is
  remembered; **Forget** removes it.
- It does not buy cover. The estimate and the key lead to Liqback, where the cover is bought.

## Known limits

- **Preview.** Loaded unpacked in developer mode; it is not in the Chrome Web Store, and Chrome shows its
  developer-mode notice while it is loaded.
- **Devnet, test money.** Cover is bought on the Liqback site with a devnet wallet the site manages, in test
  mUSDC. Phoenix prices and positions are mainnet and read-only. No real funds move anywhere.
- **The card depends on the site's header.** It shows once the deployed site sends
  `frame-ancestors * chrome-extension:` on `/embed` (see "The live card"). Until that deployment is live the
  card area shows Chrome's refusal page; the key works either way.
- **The card's price is an estimate** for a 1h window at 100% cover; the final quote, other windows and
  sizes are on Liqback.
- **Checked in one browser.** Loaded unpacked in Chromium 156 (the popup page, and the pill and panel on
  `www.phoenix.trade`, `/SOL`, `/BTC`, `/ETH`). The card was seen with the new header put in by the test
  browser, not yet against a deployed site that sends it. Not seen: a priced card (no example wallet was
  near enough to liquidation), the popup opened from the toolbar button (it was opened as a page), Chrome's
  stable channel, Edge and Brave.
- **SOL, BTC and ETH only**, as on Liqback.
- **Rate limit.** The site serves 30 uncached card loads a minute per connection. Past that the card says
  so and reloads itself.
- **The pill is fixed** to the bottom-left corner of Phoenix's app and cannot be moved, only hidden.
- The address you paste is the one your Phoenix account trades from. If you sign in to Phoenix without a
  browser wallet, copy that account's address from Phoenix.

## Files

```
manifest.json       Manifest V3
popup.html/.css/.js the popup, and the panel the pill opens
content/pill.js     the pill on www.phoenix.trade
lib/airbag.js       the pure logic: address check, the two URLs, what is stored
lib/airbag.test.js  its tests (vitest), which also check the manifest and the shipped files
vitest.config.js    lets that one file run on its own
fonts/              the Liqback site's three faces (SIL Open Font License, see fonts/LICENSE.md)
icons/              the Liqback mark
```

## Tests

From the repository root, with the repository's own Vitest:

```
npx vitest run --root extension
```

Author: Liqback contributors.
