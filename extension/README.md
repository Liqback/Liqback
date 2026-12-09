# Liqback for Phoenix (developer preview, v0.3)

A Chrome extension for Phoenix perp traders. Paste your Phoenix wallet address once. The extension lists your
open Phoenix positions, marks those with no [Liqback](https://liqback.fun) cover pool at their liquidation
line as **Not covered**, and counts them on the toolbar button. On Phoenix's trading app, a small card gives
the position's liquidation price and a **Cover this position** link to Liqback. The cover itself is bought
on the Liqback site, on Solana devnet, with test money.

**Public Beta · Devnet · test money.** Positions are read on Phoenix mainnet, read-only. Cover runs on
Solana devnet. Not affiliated with Phoenix.

## What it does

- **Toolbar popup.** A field for your Phoenix wallet address and a SOL / BTC / ETH picker.
  - **Portfolio**: every open position on that wallet, with its liquidation price, its distance, a status
    (below) and, where Liqback can price it, an estimated premium for 1h of cover. Each row has a **Cover**
    link. Above the list, one line counts what is not covered and gives the lowest estimate, for example
    "2 open positions not covered · Cover from $3.10 (estimate)". The figure comes from the site's own
    estimate (the one the /embed card shows), never made up; without one the line stops after the count.
  - The live Liqback cover card (see "The live card") and one key, **Open in Liqback**.
  - Every link opens `https://liqback.fun/?wallet=<address>&symbol=<SOL|BTC|ETH>&autostart=1` (the position
    rows add `&window=1h`). That is Liqback on the wallet's position, read-only, with the quote on screen.
    Nothing is bought by the link; you still tap the key on Liqback.
- **Badge.** The number of your positions that read Not covered, in the one accent (#FF4D00). It is read
  again every 2 minutes in the background, and at once when you paste a new address. **Forget** clears it at
  once without a read: with no address, nothing is sent.
- **On Phoenix's trading app** (`https://www.phoenix.trade`), two things:
  - **The pill.** A small "Liqback" pill in the bottom-left corner opens the same panel in place. It shows the
    Not covered count, and its `×` hides it until the page is reloaded.
  - **The card.** It sits above the pill and shows one position: on a SOL, BTC or ETH market page, your
    position in that market; on any other page, the first one that reads Not covered. It gives market, side,
    leverage and size, the liquidation price and its distance, the status, the estimate where there is one,
    and **Cover this position**. Its
    `×` closes it for that position. A new position in the same market (a new entry price) shows again.
    While the tab is in view the extension reads again every 20 seconds, so a position you just opened shows
    within about 20 seconds.
- **No position?** A quiet link opens Liqback's sandbox: a simulated position on test funds.

If the price touches the line just before your liquidation price, the payout locks at the touch and is
claimable when the window ends.

## What "Not covered" means, exactly

Liqback cover is bought on Solana devnet by a test wallet the Liqback site manages, not by your Phoenix
wallet. The keeper publishes its cover pools but not who holds cover in them. So nothing public says that
a given Phoenix position is covered. What the extension can read is whether a cover pool exists at the
position's liquidation line. It uses the site's own rule (`strikeQualifies` in
`src/lib/engine/strikes.ts`): a pool on the same market, paying in the position's direction, with its
trigger 0.5% to 1.5% on the safe side of the liquidation price.

| Status | Means | Badge |
| --- | --- | --- |
| **Not covered** | No open Liqback pool sits at this liquidation line, so no cover for it exists there. | counted |
| **Pool open** | A cover pool is open at this line; it may not be yours (said under the chip and in its tooltip). The link opens the position on Liqback, where your own cover shows. | not counted |
| **Cover status unknown** | Liqback's pool list did not answer this time; read again shortly. | not counted |
| **Covered** | Only the Liqback site can say this, from the policy receipt in the browser that bought the cover. The extension shows it if the site's answer ever carries it. | not counted |

The labels are the site's own (`PORTFOLIO_LABEL` in `src/lib/portfolio.ts`); a test keeps the two equal.

Two limits follow from this:

- Price-move cover (a trigger a set % from the price instead of at the liquidation line) is not matched. A
  position covered that way still reads Not covered.
- A position Phoenix gives no liquidation price (shared margin, or far away) reads Not covered. Its card says
  that price-move cover is on Liqback.

## Where the data comes from

The extension's service worker (`background.js`) reads public, read-only answers from the Liqback site and
nothing else. First the portfolio:

| Read | What it is |
| --- | --- |
| `GET https://liqback.fun/api/portfolio?wallet=<address>` | The site's shared portfolio (`src/lib/portfolio.ts`): each open position with its status, liquidation price and distance, and the estimate. |

Where the site does not serve that yet (a 404; it lands after the hackathon), it reads the two answers the
portfolio is built from and judges the status itself by the same rule, without estimates, and asks for the
portfolio again an hour later:

| Read | What it is |
| --- | --- |
| `GET https://liqback.fun/api/phoenix/position?authority=<address>` | The site's own read of that wallet's open Phoenix mainnet positions (`src/lib/server/phoenix-positions.ts`), with side, size, leverage, liquidation price and distance. The site keeps each wallet's read for 5 seconds. |
| `GET https://liqback.fun/api/keeper/state` | The keeper's public list of cover pools (`keeper/public.ts`). Read again when older than a minute. |

No position is read from Phoenix's page. Phoenix draws positions only once a wallet connects. Reading
which wallet is connected would mean touching the wallet provider or Phoenix's own storage, and this
extension does neither. So you paste the address once, and it is remembered.

The cover link carries the wallet, the market and the window. Liqback rereads side, size, leverage and the
liquidation price from Phoenix itself and takes none of them from the browser, so the link does not carry
them. If a wallet holds two positions in one market (two Phoenix subaccounts), Liqback opens the first.

## The live card

The popup frames the site's own embeddable card (`/embed?wallet=…&symbol=…&theme=dark`) under the key. Its
price is an **estimate** for 100% liquidation cover over a 1h window; the final quote is on Liqback. The site
answers `/embed` with `Content-Security-Policy: frame-ancestors * chrome-extension:`, which lets an extension
page frame it. One switch, `CARD_IN_EXTENSION_PAGES` in `lib/airbag.js`, turns the frame off. When it is off,
the popup says "Your quote is on Liqback" and the key opens it.

## Load it unpacked

There is no build step and no dependency: the folder is the extension.

1. Get this repository on your machine (clone it or download the ZIP) and find the `extension/` folder.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension/` folder (the one that holds `manifest.json`).
5. Pin "Liqback for Phoenix" from the puzzle-piece menu, click it, and paste your Phoenix wallet address.

Edge (`edge://extensions`) and Brave (`brave://extensions`) use the same extension platform and load the
same folder. Firefox and Safari are not supported. It needs Chrome 102 or newer.

## Permissions, and why

| In the manifest | Why |
| --- | --- |
| `storage` | The address you pasted, the market you picked, the last read and the cards you closed, in the extension's own storage on this device (`chrome.storage.local`). Nothing is synced. |
| `alarms` | Reads your positions again every 2 minutes, so the badge stays current with the popup closed. |
| Host permission `https://liqback.fun/*` | The service worker's two reads above. Without it, the browser would block a cross-origin read from the extension. |
| Content script on `https://www.phoenix.trade/*` | Draws the pill and the card on Phoenix's trading app, the only site the extension runs on. Chrome words this as "read and change your data on www.phoenix.trade". What the script reads is listed below. |
| `popup.html` web-accessible to `https://www.phoenix.trade/*` | The panel the pill opens, framed on Phoenix. No script is web-accessible: the content script imports nothing and gets its card from the service worker by message. |
| Content policy: `connect-src https://liqback.fun`, `frame-src https://liqback.fun`, everything else `'none'` or `'self'` | The extension's pages may read from and frame the Liqback site, and nothing else. |

There is no `tabs`, no `scripting`, no `<all_urls>`, no remote code and no analytics.

## What it never does

- It never touches a wallet. It does not look for a wallet in the page, connect to one, read a balance, or
  ask for a signature. It has no code that can build or send a transaction.
- It adds no script to Phoenix's page. The content script runs in the extension's isolated world and reads one
  thing from the page: the path in the address bar (for example `/SOL`), to pick the market. It does not read
  Phoenix's cookies, its stored data, its page content, your positions or your address. It listens to no
  keys. It listens for two things only: whether the tab is in view (it reads only then), and, while the panel
  is open, a click outside the panel, to close it.
- It never reads keys or seed phrases, and never asks for one. An address is public; that is all it takes.
- It sends your address to one place only: the Liqback site, in the position read, the card's URL and the
  cover link. It sends no cookies with the read.
- It does not buy cover. Every link leads to Liqback, where the cover is bought.

## Chrome Web Store

Not submitted yet. The extension is built to the store's program policies, and `lib/store.test.js` checks
the parts a reviewer looks at:

- **Single purpose:** show Phoenix traders which positions have no Liqback cover, and link to it. One
  content script, on Phoenix's app only.
- **Permission justifications:** the table above, item by item. A host permission makes the store's review
  take longer; this one names only the Liqback origin.
- **Privacy policy:** <https://liqback.fun/extension/privacy> (`src/lib/extension-privacy.ts` on the site,
  linked from the popup's footer). It says what is stored and sent, and that nothing is sold or shared
  (Limited Use). `tests/extension-privacy.test.ts` pins each of its claims to this folder's code.
- **No remote code:** every script is in the package, the content script imports only packaged files, and
  the content policy allows only the package's own scripts. The one web page an extension page loads is the
  Liqback cover card, in a frame.
- **No implied endorsement:** the name says "for Phoenix", and the listing, popup and card say "Not
  affiliated with Phoenix". The store may still question the word Phoenix in the name. "Liqback for Phoenix
  traders" is the fallback.
- **The listing and screenshots** say Public Beta, devnet and test money, as the manifest's description
  and the extension do.

Build the upload from the repository root:

```
node extension/tools/pack.mjs liqback-for-phoenix.zip
```

It holds only what the extension runs (16 files, `manifest.json` at the root): no tests, no `fixtures/`, no
README and no `tools/`. The same folder always gives the same bytes.

## Known limits

- **Preview.** Loaded unpacked in developer mode until the store listing is approved.
- **Devnet, test money.** Cover is bought on the Liqback site with a devnet wallet the site manages, in test
  mUSDC. Phoenix prices and positions are mainnet and read-only. No real funds move anywhere.
- **Not covered is a pool check**, not a check of your own cover (see above).
- **The card sits in a corner**, above the pill. It is not placed next to Phoenix's own positions table,
  because that would mean reading Phoenix's page.
- **Not yet seen loaded with v0.2 or v0.3.** The pure logic and the service worker are tested against answers
  recorded from the live site (`fixtures/`, 2026-12-08), and the portfolio answer against what the site's
  module builds from them. The service worker ran with a stand-in for Chrome's
  APIs. The popup's list, the badge and the card on Phoenix have not been seen in a browser yet. v0.1's popup,
  pill and panel were seen in Chromium 156 on 2026-12-07.
- **SOL, BTC and ETH only**, as on Liqback.
- **Phoenix's pace.** The Liqback site reads Phoenix for everyone, and Phoenix allows a few reads a second. The
  extension reads one wallet at most every 15 seconds (every 2 minutes in the background). When Phoenix is
  busy it keeps the last list, marked as such.

## Files

```
manifest.json         Manifest V3
background.js         the service worker: the two reads, the stored result, the badge
popup.html/.css/.js   the popup, and the panel the pill opens
content/pill.js       the pill and the position card on www.phoenix.trade
lib/airbag.js         pure: address check, the cover and card URLs, what is stored
lib/watch.js          pure: reading the site's answers, the cover status, the estimate, the words on screen
lib/*.test.js         tests (vitest), which also check the manifest and the shipped files
fixtures/             answers recorded from the live site for the tests (not needed to run the extension)
tools/pack.mjs        builds the Chrome Web Store upload (not part of it)
vitest.config.js      lets those files run on their own
fonts/                the Liqback site's three faces (SIL Open Font License, see fonts/LICENSE.md)
icons/                the Liqback mark
```

## Tests

From the repository root, with the repository's own Vitest:

```
npx vitest run --root extension
```

Author: Liqback contributors.
