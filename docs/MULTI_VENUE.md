# Multi-venue: the venue layer, Hyperliquid, Pacifica and Jupiter

Branch `claude/multi-venue`, Dec 8 2026. Everything here is behind `VENUES.HYPERLIQUID_ENABLED`,
`VENUES.PACIFICA_ENABLED` or `VENUES.JUPITER_ENABLED` in `src/config/venues.ts`, all **off**. With them off the site
behaves exactly as before: the Phoenix position route goes through the venue layer but makes the same cached read, and
no other venue shows.

The venue research (status, APIs, liquidation formulas, price history, rate limits, terms, recommended order) is in
`E:\Claude\scratch\liqback-venues\VENUES.md`, outside the repo.

## 1. What is built

| Piece | Where | State |
|---|---|---|
| `Venue` interface: `positions`, `markPrice`, `candles` (with their basis, mark or trade), `liquidationFills`, `liqPrice` | `src/lib/venues/types.ts` | done |
| Phoenix as the first venue: wraps `readTraderPositions`, `getTick`, `fetchCandleWindow` (mark candles), the Wick Tape's fills parser | `src/lib/venues/phoenix.ts` | done; `/api/phoenix/position` reads through it |
| Hyperliquid adapter: positions, marks, trade candles, our liquidation price beside Hyperliquid's | `src/lib/venues/hyperliquid.ts` | done, read-only, unit-tested on recorded answers |
| Registry (`getVenue`, off venues return null) and browser-side metadata (names, address formats) | `src/lib/venues/index.ts`, `meta.ts` | done |
| Pool names with a venue tag | `src/lib/venues/pool-name.ts` | done; the keeper opens `ABG-HL:` pools only with the switch on, and guards its own open ones either way |
| Independent check from Hyperliquid trade candles: a gap in the keeper's samples, and the cross-check of a resolved pool | `src/lib/venues/hyperliquid-check.ts` | done; wired into the keeper (section 5) |
| `GET /api/venues/hyperliquid/position?user=0x…` | `src/app/api/venues/hyperliquid/position/route.ts` | 404 while off |
| Paste flow: a "Venue" picker (Phoenix, Hyperliquid), a 0x address is read on Hyperliquid, the venue on every position | `ProtectView`, `PositionCard`, `CoverCard` | shows only with the switch on |
| Pacifica, read-only: adapter, `GET /api/venues/pacifica/position?account=…`, picker entry and label | `src/lib/venues/pacifica.ts`, its route | behind `VENUES.PACIFICA_ENABLED` (off); section 8 |
| Jupiter Perps (JLP: SOL, ETH, BTC), read-only: position PDAs over RPC, our liquidation price, the oracle with its on-chain time, `GET /api/venues/jupiter/position?wallet=…`, picker entry and label | `src/lib/venues/jupiter.ts`, its route | behind `VENUES.JUPITER_ENABLED` (off); section 9 |
| Keeper side of Hyperliquid pools: mark sampling, touch rule and receipt, gaps, resolution, pulls, risk state, open path, cross-check | `keeper/hl-watch.ts`, `keeper/hl-risk.ts`, `src/lib/venues/hl-touch.ts`, branches in `keeper/core.ts`, `resolver.ts` | **built**, behind the switch (section 4) |
| `/proof`: every resolved Hyperliquid pool and its cross-check, disagreements first | `src/app/proof/HlCrossCheck.tsx` | renders only when the keeper has a Hyperliquid pool |
| `POST /api/cover/quote` and `/api/cover/market` with `venue: "hyperliquid"` and a 0x account | `src/lib/server/schemas.ts`, the quote route | refused while off, as any 0x account was before |
| The page's side of Hyperliquid cover: the cover card's quote and Activate, the receipt, Guardian, the policy page | `src/lib/venues/hl-sale.ts`, `use-cover.ts`, `guardian/buy.ts`, `ProtectView`, `CoverCard`, the policy page; `/state` `hlRisk` | **built**, behind the same switch (section 4b) |
| Keeper side of Jupiter pools (`ABG-JP:`): sampling the dovesAg oracle, the same touch rule with slots in the receipt, gaps from Pyth (key needed), resolution, pulls, risk state, open path, cross-check | `keeper/jup-watch.ts`, the shared code in `keeper/hl-watch.ts` and `hl-risk.ts`, `src/lib/venues/jupiter-check.ts`, `pyth-candles.ts` | **built**, behind `VENUES.JUPITER_ENABLED` (section 9b) |
| The page's side of Jupiter cover: quote, Activate, receipt, Guardian, policy page, `/proof`; `/state` `jupRisk` | the same files as Hyperliquid's, by venue | **built**, behind the same switch (section 9b) |

With the switch on, a Hyperliquid position is shown with the label "Hyperliquid mainnet, read-only; cover on Solana
devnet, test money": the position is only read, and the cover is bought on Solana devnet with test money. The cover
card quotes it and Activate buys it, Guardian can buy it, and the receipt records it (section 4b). With the switch off,
both purchase paths (`useCover.activate`, `guardianBuy`) refuse a Hyperliquid position before anything is sent, and a
receipt can record only a Phoenix or simulated position (`receiptSource`). Jupiter works the same way behind its own
switch (section 9b). Pacifica positions are never sold cover: the card says so in place of a quote.

The position chart is hidden for a Hyperliquid position: it draws the site's own price history, which is Phoenix's.

## 2. Hyperliquid, as read

All from the public info API, `POST https://api.hyperliquid.xyz/info`, no key. Recorded answers are in
`tests/fixtures/hyperliquid/` (Dec 8 2026, public traders taken from that minute's `recentTrades`).

- **Positions**: `{"type":"clearinghouseState","user":"0x…"}`. Per position: `szi` (signed size), `entryPx`,
  `positionValue`, `unrealizedPnl`, `marginUsed`, `leverage {type, value, rawUsd?}`, `maxLeverage`,
  `liquidationPx` (null when no positive price liquidates the account). Per account: `crossMarginSummary`
  (`accountValue`, `totalNtlPos`), `crossMaintenanceMarginUsed`.
- **Margin and leverage on the card**: isolated, the position's own `marginUsed`; cross, the account value shared by
  every cross position (`marginShared`, `accountLeverage = totalNtlPos / accountValue`), as Phoenix cross accounts are
  shown. Leverage is where the position stands (notional / margin), not `leverage.value`, which is the setting.
- **Liquidation price**: Hyperliquid's own `liquidationPx` is the one used. Ours is worked out from the same read and
  kept beside it (`LiqRead.agrees`):
  `liq = P − side · margin_available / |szi| / (1 − l · side)`, `l = 1 / (2 · tier max leverage)`;
  cross `margin_available = accountValue − crossMaintenanceMarginUsed`, `P = positionValue / |szi|`;
  isolated reduces to `liq = −rawUsd / (szi − |szi| · l)`. It agreed within 0.01% on every SOL, BTC and ETH position
  in the 20 accounts read (one BNB position, outside our three assets, was 2.8% off: not investigated). Positions past
  their margin table's first tier are not worked out (a maintenance deduction applies).
- **Prices**: `{"type":"metaAndAssetCtxs"}` gives `markPx` and `oraclePx` per asset, index-aligned with `universe`, and
  each asset's margin table. The answer carries no timestamp.
- **History**: `{"type":"candleSnapshot",…}` 1-minute candles are **trade prices**, not the mark. There is no public
  mark-price history. This is the main gap against Phoenix (whose candles carry `markLow`/`markHigh`).
- **Liquidations**: no market-wide liquidation list on the info API; `userFills` marks a fill as a liquidation only for
  the account asked about. `hyperliquidVenue.liquidationFills` answers null (no feed), and the tape stays Phoenix's.

## 3. Pool names and memos: how old pools keep parsing

Today every pool is `ABG:{SYM}:{DN|UP}:{K}:{endTs}[:D]` and every reader (`discover`, the resolver, the verifier,
`/proof`, `/safety`'s `startsWith("ABG:")`) goes through `decodeMarketName`, which rejects any other prefix.

A Hyperliquid pool would be named `ABG-HL:{SYM}:{DN|UP}:{K}:{endTs}[:D]`:

- `ABG:` names are untouched and decode exactly as before (`decodeVenueMarketName` = `decodeMarketName` + venue
  "phoenix"). Nothing is renamed: no storage key, env var, memo tag or on-chain name changes.
- A keeper or page deployed today reads `ABG-HL:` as "not ours" and skips it. That is the point: an old keeper can
  never adopt a Hyperliquid pool and resolve it against Phoenix prices.
- The touch memo needs no new version: `ABG-TOUCH/1|ABG-HL:SOL:DN:…|px=…|src=hyperliquid-mark|…`. The decoder
  already reads any name and any `src`; `PriceSource` gains `hyperliquid-mark` and `hyperliquid-oracle`.
- The longest name (`ABG-HL:BTC:UP:123456.1234:…:D`) is under the 64-byte limit.

## 4. The keeper's Hyperliquid side (built, behind the switch)

**Settlement, the owner's decision (Dec 8 2026): "Mark price, cross-check".** A Hyperliquid pool resolves on
Hyperliquid's mark price as the keeper samples it. Every sample that decides a touch is written into the on-chain
receipt. The checker re-derives each resolution from public Hyperliquid trade candles within a 0.5% band and shows
every disagreement on `/proof`.

Everything below runs with `VENUES.HYPERLIQUID_ENABLED` on, and only on pools with `venue: "hyperliquid"`. Such a pool
is opened only with the switch on. With it off, the keeper still adopts any `ABG-HL:` pool of its own, and samples,
guards, resolves and cross-checks it until it ends (security review L3, §4c): the switch stops new pools, never the
guard on open ones. With none open, the keeper takes no Hyperliquid request. A keeper built before the venue layer
skips every `ABG-HL:` name. A Phoenix pool never goes through any of this, and nothing here reads a Phoenix price.

1. **Store.** `StoredMarket.venue` (absent means Phoenix), `hlCross` (an open cross) and `hlCover` (which part of the
   window was sampled, and the gaps in it). `/state` shows `venue` and `crossCheck` on Hyperliquid pools only, so a
   Phoenix pool's answer is unchanged.
2. **Sampling.** Each keeper pass makes one REST read of `metaAndAssetCtxs` (`hlMarksNow`), which gives mark, oracle
   and Hyperliquid's own time for SOL, BTC and ETH. The keeper reads it every pass while the switch is on, open pools or
   not, so volatility is measured before cover is sold.
   - **REST, not the websocket.** The plan preferred the websocket, but `activeAssetCtx` carries no time at all, and the
     receipt must name Hyperliquid's time. Hyperliquid's info API stamps no time on the mark either, so the time used
     is the HTTP `Date` header of the answer, in whole seconds. That is a **response time**: it shows the answer was
     fresh when it left Hyperliquid, not when Hyperliquid computed the mark, and nobody can read it back later. It
     proves less than Phoenix's or Jupiter's own price times do.
   - **A 429 is honoured.** Hyperliquid's `retry-after` (default 5 s, at most 60 s) holds every Hyperliquid request in
     the process until it has passed (`hlBackoffSecs` in `src/lib/venues/hyperliquid.ts`). The samples missed meanwhile
     leave a gap, judged from candles as below.
   - **When a sample counts.** A sample without that header, or with one more than 15 s from our clock (a cached
     answer, a clock fault), is not counted.
   - **Cost.** Weight 20 per pass, about every 2 s, is about 600 of Hyperliquid's 1,200 per minute per IP. The keeper
     has its own IP on Fly.
3. **Touch rule** (`src/lib/venues/hl-touch.ts` `stepHlMark`). This is Phoenix's arm (a) only: the mark at or
   through K.
   - The mark must stay there in consecutive samples at least 2 s apart on our clock, with no gap over 90 s.
   - The two deciding samples must come in answers Hyperliquid sent on different seconds (their Date headers), so they
     are two answers Hyperliquid gave and not one answer read twice.
   - The oracle is read and recorded, but never decides: Hyperliquid liquidates on its mark.
   - **The receipt** (`ABG-TOUCH/1`, no new version) carries both samples. The first is `px` (value), `ts` (our time)
     and `mts` (Hyperliquid's time). The confirming one is `cpx`, `cts` and `cmts`. `ep=hl/info:metaAndAssetCtxs`
     names the endpoint read.
   - `cmts` and `ep` are new optional keys. Old decoders ignore them, and a Phoenix receipt never carries them, so its
     memo text is byte for byte what it was (pinned in `tests/hl-settle.test.ts`).
   - As on Phoenix, the keeper pulls its liquidity first and publishes the receipt after.
4. **Gaps (tightened by the security review, Dec 8: §4c).** Phoenix fills a gap in the keeper's samples from its
   1-minute mark candles. Hyperliquid has none, so a stretch of more than 10 s (`HL_GAP_SECS`) without a sample is
   judged from its 1-minute trade candles with the band (`judgeGapFromTrades`):
   - A whole minute that traded through K by more than 0.5% is a touch only when something confirms it: the next minute
     did the same, or the keeper's first sample after the stretch (kept with the gap as `after`) is at or through K.
     Its receipt says `src=hyperliquid-trade`, `ep=hl/info:candleSnapshot`, and is stamped at the end of that minute.
     One minute through K with nothing to confirm it leaves the stretch open: a single print is not a touch.
   - A stretch whose every minute stayed more than 0.5% from K is clear.
   - Anything else (a minute within the band, a missing minute, a cross only in an edge minute) stays open. An open
     stretch holds the pool for review at expiry, with an ALERT log line and `resolveHold`. It never resolves NO.
   - The stretch before the first sample (recorded as a gap the moment the first sample comes) and the one after the
     last count as gaps too.
   - New gaps are judged together, their candle reads at once, within `HL_CANDLE_BUDGET_MS` (3 s) per pass. A read past
     the budget leaves its gap open, and the resolver judges it at expiry.
5. **Resolver.** `weighEvidence` is unchanged up to the chain memo. For a Hyperliquid pool it then calls
   `weighHlWindow` and never reads a Phoenix candle.
   - YES comes from a receipt, or from a trade candle found in a gap.
   - NO only when the samples covered the window, every gap settled clear, AND the trade candles over the whole window
     say NO too: every minute there and none within 0.5% of K. Otherwise the pool is held for review. The coverage kept
     with the pool is the sampled mark low and high.
   - The resolver reads the window's candles once and judges every gap from that read.
   - Anything else is held for review.
6. **Open path** (`findOrCreateHlMarket`). The request carries `venue: "hyperliquid"` and a 0x `authority`.
   - It runs the same gates in the same order as the Phoenix path: kill switch, signed quote, sale caps, payout cap,
     a fresh price (at most 10 s old), the risk state, Hyperliquid's own `liquidationPx` read fresh, and the strike.
   - It is matched only against `ABG-HL:` pools (`candidates("hyperliquid")`). A Phoenix request is never matched to a
     Hyperliquid pool, and the reverse holds too.
   - `createPool` names the pool `ABG-HL:…` and seeds it at σ_eff from Hyperliquid's own log.
   - **Defaults, owner can change:**
     - live cover only (the simulated position is Phoenix's);
     - no 24-hour window;
     - no RISK_MODES_V2 modes;
     - no busy-side multiplier, which reads Phoenix's last-hour move.
   - The seed and deployment caps count both venues' pools per asset.
7. **Risk state (default, owner can change: per venue and symbol).** `keeper/hl-risk.ts` keeps Hyperliquid's own
   state, fed only by Hyperliquid's mark and oracle:
   - a price log, crisis marks (a 5-minute or 60-minute move) and volatility marks;
   - stored under a new store key, `venueRisk.hyperliquid`. Phoenix's `crisis`, `volMarks` and `modes` are not touched.

   It has these effects:
   - A move on one venue pauses only that venue's pools on that asset.
   - `guardHlPools` makes the halt-zone and crisis pulls for Hyperliquid pools on Hyperliquid's price. Phoenix's
     `guardOpenPools` skips Hyperliquid pools.
   - After a restart, live Hyperliquid cover waits about six minutes for volatility to be measured. There is no
     candle back-fill, because the candles are trades.
8. **Quote signing.** The `/api/cover/quote` schema takes `venue` and a 0x account, both only with the switch on. The
   route then reads the position from Hyperliquid, so the margin check runs on Hyperliquid's figures. A 0x account
   cannot collide with a base58 one, so the signed `authority` binds the venue with no change to the quote format.
9. **Rate limits.** Covered in step 2. Position reads are cached as Phoenix's are (5 s fresh, 2 min stale), and both
   the open path and the quote refuse a stale copy.

## 4c. The security review's fixes (Dec 8 2026), Hyperliquid and Jupiter alike

An independent review of `5673454` found these. Each fix applies to both venues, since Jupiter runs through the same
code (`keeper/hl-watch.ts` with `JUP_WATCH`).

| Finding | Fix | Pinned in |
|---|---|---|
| H1: a hole of 90 s or less was not a gap, so a NO rested on samples alone (a cascade with Hyperliquid timing out for 80 s while the mark sat through K for 30 s paid NO); the first 90 s of a pool were the same | `HL_GAP_SECS` is 10 s; the window's start is a gap from the first sample; no NO unless the candles over the whole window stay more than 0.5% from K | `tests/hl-keeper.test.ts`, `tests/jup-keeper.test.ts` |
| M1: a slow Hyperliquid API delayed Phoenix's protection | the venue steps run after every Phoenix step of the pass (sample, guard, kill switch, unsold pull); gap candle reads run at once within a 3 s budget | `tests/venues.test.ts` (order), `tests/hl-keeper.test.ts` (budget) |
| M2: in a gap, one trade print resolved YES | a touch needs two minutes in a row through K, or one and the keeper's next sample at or through K; otherwise the gap stays open | `tests/hl-settle.test.ts`, `tests/jup-keeper.test.ts` |
| M3: /safety left out ABG-HL pools | it counts every venue's prefix (`VENUE_PREFIX`) | `tests/safety.test.ts` |
| L1: the signed quote did not name the venue | a `venue` claim, checked by `checkSaleQuote`; a quote without one is a Phoenix quote | `tests/quote-check.test.ts`, `tests/margin.test.ts` |
| L2: the Date header was described as Hyperliquid's own time; 429s were retried at once | described as a response time (types, comments, §4); `retry-after` honoured | `tests/venues.test.ts`, `tests/hl-buy.test.ts` |
| L3: turning a switch off with pools open left them unguarded | the keeper adopts, samples, guards and cross-checks its own pools of a venue whatever the switch; the switch stops new pools only | `tests/venues.test.ts`, `tests/jupiter.test.ts` |
| L4: no rate limit on the venue position routes | 30 reads a minute per network (`netKey`), every venue together (`src/lib/server/venue-limit.ts`) | `tests/venue-limit.test.ts` |
| L6: "mark samples only" on the policy | the policy line and touch rules say how gaps and NO are decided | `tests/hl-buy.test.ts`, `tests/jup-buy.test.ts` |
| A screenshot build's switch could be committed | a test fails if any `VENUES` switch is true, or the file says SCREENSHOT | `tests/venues-flags-off.test.ts` |

**What it costs.** A pool whose price came within 0.5% of its strike without touching is now held for review instead
of resolving NO, and so is every untouched Jupiter pool without a Pyth key. A held pool is checked again every
`RESOLVE_RECHECK_SECS`, logs an ALERT and shows `resolveHold`; the operator settles it. How often this happens on real
cover is not measured yet: the switches are off. If it is often, the band (0.5%) is the number to revisit, from the
keeper's own samples beside the trade candles (§5).

## 4b. The page's side of Hyperliquid cover (built, behind the same switch)

One switch, `VENUES.HYPERLIQUID_ENABLED`: on, a Hyperliquid position is both read and sold cover; off, neither. The
steps are Activate's and Guardian's own. What differs by venue is in `src/lib/venues/hl-sale.ts`, which both read.

1. **Which positions.** `saleVenue(position)` is "phoenix" for a Phoenix or simulated position, and "hyperliquid" for
   a Hyperliquid one only with the switch on. Any other venue gets null: the card holds, and both purchase paths
   refuse.
2. **What is sent.** The lookup, the signed quote and the sale carry `venue: "hyperliquid"` and the 0x account in
   lower case (`saleAuthority`). The keeper reads the position from Hyperliquid itself, re-checks the margin on its
   own read, and matches only `ABG-HL:` pools. The page refuses a pool the keeper names on another venue's price
   (`market.venue`), before anything is signed.
3. **The price, holds and floor.** A Hyperliquid cover is checked on Hyperliquid's figures, never Phoenix's. `/state`
   now carries `hlRisk` per asset, only with the switch on, from the keeper's last read in hand (a page load never
   calls Hyperliquid). It holds σ, the keeper's refusal word for word, and the last mark and oracle with their age.
   - No quote or sale on a Hyperliquid price older than 10 s, or from a keeper that sends no `hlRisk`.
   - The keeper's own hold: a move or volatility crisis on Hyperliquid, or volatility still being measured.
   - No 24-hour window (the keeper refuses it).
   - Phoenix's regime, RISK_MODES_V2 modes, busy-side surcharge and "open assets" line do not apply.
   - The model floor reads Hyperliquid's mark and oracle and Hyperliquid's σ, with no busy-side or mode multiplier:
     the same inputs the keeper seeds a Hyperliquid pool with.
   - The margin check's refusals name Hyperliquid (`verifyMargin` `venueName`). This also corrects the quote
     route's words from section 4.
4. **The receipt.** `positionSource: "hyperliquid-live"`, and `positionAuthority` is the 0x account. Reopened, the
   policy is read on Hyperliquid and its position is drawn on Hyperliquid's price from `/state`: the live read while
   Hyperliquid lists it, the record after ("Hyperliquid · as covered"). It covers that Hyperliquid position only,
   never a Phoenix one with the same id.
5. **Words.**
   - Armed: "The keeper is watching Hyperliquid's mark."
   - Under the policy: the pool "resolves from the keeper's recorded Hyperliquid mark samples, with any stretch the
     keeper missed judged from Hyperliquid's trade candles, and pays NO only when those trades agree".
   - The policy page (`/cover/<pool>`) states Hyperliquid's touch rule in place of Phoenix's, and its sample count
     says "Hyperliquid mark".
   - My policies tags the pool "· Hyperliquid".
6. **Guardian.** It watches a Hyperliquid account read on Hyperliquid's route, with the switch on. It skips a
   position while Hyperliquid's price is stale or the keeper holds the asset. `guardianBuy` refuses on those again
   itself, because the model floor applies no floor without a price.

Defaults, owner can change: these are the keeper's (section 4), and the page follows them. Live cover only; no 24-hour
window; no modes or busy-side surcharge.

## 5. The cross-check (built)

`crossCheckResolution` (`src/lib/venues/hyperliquid-check.ts`) runs from `crossCheckHlPools`, beside Phoenix's
verifier in each verifier pass, on every Hyperliquid pool resolved in the last hour. Its verdict is kept with the
pool (`crossCheck`), and `/proof` lists every resolved Hyperliquid pool with it, disagreements first. A
disagreement is also logged (`RESOLUTION MISMATCH … (Hyperliquid)`) and counted in `/health`'s verifier mismatches.
It never changes a pool's side.

| Resolved | Agrees | Disagrees | Unknown |
|---|---|---|---|
| YES on a mark receipt | a trade in the receipt's minute(s), on Hyperliquid's clock, came within 0.5% of K | every one of those minutes has a candle and all stayed more than 0.5% from K | a receipt minute has no candle |
| YES on a trade receipt | that candle traded through K by more than 0.5% | it did not | its minute has no candle |
| NO | every whole minute has a candle and none came within 0.5% of K | a whole minute traded through K by more than 0.5% | a minute within the band, a gap, a cross only in an edge minute |

So a Hyperliquid pool is checked less tightly than a Phoenix one. A path that came within the band is "trades cannot
settle it", never a match. The candles reach back only about 3.5 days, and the check runs within the hour.

**Default, owner can change: the 0.5% band.** To set it from evidence, compare the keeper's own mark samples with the
trade candles over a week and take the widest minute-level gap between them.

## 6. Checked, and not

- `tests/venues.test.ts` and `tests/venues-route-on.test.ts`: recorded fixtures, the liquidation formula against
  Hyperliquid's own figures, pool-name and memo compatibility, the checker, the switch, the purchase refusals, and
  with the switch off, no Hyperliquid request taken by the API, nor by the keeper unless a pool of its own is open.
- `tests/hl-settle.test.ts`: the mark read and Hyperliquid's time from a recorded answer and its Date header; the
  touch rule; the receipt's memo text (and a Phoenix memo unchanged); gaps and the cross-check on recorded SOL trades.
- `tests/hl-keeper.test.ts`: the keeper on recorded answers. It covers sampling to a receipt, a gap settled clear, a
  touch found in a gap, NO and YES resolutions, a hold, the cross-check stored with each pool, and the risk state.
  Phoenix's watcher, guard and verifier list never take a Hyperliquid pool, and a Hyperliquid pool reads no Phoenix
  price (any other host fails the test).
- `tests/hl-buy.test.ts`: the page's side on a recorded Hyperliquid position.
  - Which venue sells, and the account sent.
  - The price, holds, σ and floor inputs, against a keeper where Phoenix is in SURGE with a busy side.
  - Guardian's buy end to end against stubbed keeper routes and a stubbed pool and swap: what it asks, the receipt it
    writes, a Phoenix pool refused, no request on a stale price or a hold, and the floor reading Hyperliquid's mark
    and not Phoenix's.
  - The receipt rebuilt on Hyperliquid's price, and the policy's words.
- `tests/hl-keeper.test.ts` also checks `hlRiskView` on the recorded mark read.
- Not checked:
  - any live Hyperliquid read through the site or the keeper (the switch is off; live app pages are not opened; no
    keeper was run);
  - a devnet purchase on a Hyperliquid position. No local keeper runs, and the faucet is blocked, so no swap was
    sent. The screenshots use stubbed keeper answers and a receipt in the shape `activate()` writes. The
    keeper's "no pool yet" answer was computed with its own `chooseStrike` and `openingPriceBps` on the recorded
    Hyperliquid tick, and the receipt was priced with the same `quoteCover` the card shows. The receipt has no buy
    signature and its pool is not on chain, so its card reads "signature not returned by the RPC" and "Cover
    value now: unavailable";
  - the open path end to end (no pool was opened, nothing was signed);
  - the band's size (a starting figure).

## 7. From the venue research (VENUES.md), and what it changes here

The full survey, with a source for each claim, is in the hand-over (`E:\Claude\scratch\liqback-venues\VENUES.md`).
These points bear on the code and the plan above:

- **Candle reach**: `candleSnapshot` serves only the latest 5,000 candles, so 1-minute candles reach back about 3.5
  days, and an older window answers `[]`, not an error. The checker must run within that time of a pool's end, or the
  keeper must store the candles it used; otherwise a later check can only say "unknown".
- **Null liquidation price**: `liquidationPx` was null on 78 of 177 positions seen, all longs with no positive
  liquidation price. Treat null as "not coverable" when cover is sold.
- **Per-position max leverage**: `position.maxLeverage` can differ from the asset's universe figure (an HLP account showed
  50 for BTC against 40). `computeHlLiq` uses the universe tiers, so for such an account our check may disagree with
  Hyperliquid's figure, which is the one shown. Using the position's own figure for the first tier is a small follow-up.
- **HIP-3 dexes**: `clearinghouseState` without `dex` returns the main dex only. That is what is read today; HIP-3 coins
  (`xyz:…`) are priced by their deployer, not the validator mark, and are out of scope.
- **Websocket cap**: user-specific subscriptions are capped at 10 unique users per IP. The keeper's mark sampler needs
  only `activeAssetCtx` per coin, which is not user-specific.
- **Pump.fun**: its perps are Hyperliquid positions on the main dex, held under a 0x address Pump.fun creates for the user
  (not their Solana wallet). The adapter here already reads them if the user pastes that 0x address.
- **Terms**: the only Hyperliquid terms found cover its web interface (excludes US and Ontario persons); no API or data
  terms were found. Phoenix's terms (§7.5(c), updated 2026-11-23) bar automated access without written consent, which
  bears on the keeper and checker that run today.

## 8. Pacifica (read-only, built behind its own switch)

Owner's priority, Dec 8 2026: "i want mainly solana!". Pacifica is first. It is behind `VENUES.PACIFICA_ENABLED`, which
is **off**. With the switch off nothing changes: the picker offers Phoenix only, `/api/venues/pacifica/position`
answers 404, and nothing reads Pacifica.

**What is built:**

| Piece | Where |
|---|---|
| Adapter: positions, the account's cross equity, mark and oracle with Pacifica's own time, max leverage, mark candles | `src/lib/venues/pacifica.ts` |
| `GET /api/venues/pacifica/position?account=<Solana wallet>`, answering like the Phoenix route | `src/app/api/venues/pacifica/position/route.ts` |
| Picker entry "Pacifica"; the label "Pacifica mainnet, read-only; cover on Solana devnet, test money" on every Pacifica position; in place of a quote, "Cover for Pacifica positions is not on sale on this page yet." | `src/config/venues.ts`, `src/lib/venues/meta.ts` (`label`, `coverHold` per venue) |
| Recorded answers and tests | `tests/fixtures/pacifica`, `tests/pacifica.test.ts`, `tests/pacifica-route-on.test.ts` |

**How it reads:**

- **Accounts are Solana wallets, like Phoenix's.** The address cannot tell the two venues apart, so the venue
  picked decides where a wallet is read. A Solana wallet stays on Pacifica while Pacifica is picked, and goes to
  Phoenix otherwise, as before. A 0x address still goes to Hyperliquid.
- **Liquidation price.** Liqback uses Pacifica's own figure (`liquidation_price`). A negative one means no positive
  price liquidates the position, and it is shown as "no liq price".
  - Ours is not worked out. Pacifica's published formula
    (`liq = [P − side · margin / size] / (1 − side / max_leverage / 2)`, with margin = cross equity less the other
    positions' maintenance) missed Pacifica's figure by 1–48% on every SOL, BTC and ETH cross position in six public
    leaderboard accounts read on 2026-12-09. The cross estimate evidently counts things the docs do not give.
  - No isolated position was open in the accounts read. The isolated path (its own `margin`) is tested on a
    constructed position only.
- **Margin and leverage, as for Phoenix and Hyperliquid:**
  - Cross positions share `cross_account_equity` (`marginShared`), and the account's leverage counts every symbol it
    holds at Pacifica's mark.
  - Pacifica reports no unrealised PnL per position, so it is worked out from the entry and the mark.
- **Candles follow the mark.** `/kline/mark` gives 1-minute mark-price candles, the price Pacifica liquidates on.
  - So a Pacifica pool could be checked by the Phoenix checker unchanged (`asCheckerCandles` →
    `keeper/verifier.ts` `expectedOutcome`), with no band. The tests run it on the recorded hour: NO, YES at 01:38
    UTC, and unknown on an edge minute.
  - The recorded trade candles differ from the mark candles in 38 of 60 minutes, so the trade feed must not stand
    in for the mark.
- **Liquidation tape: none.** Pacifica has no market-wide liquidation feed. The public `/trades` list (the last 40)
  marks a liquidation's `cause`, but carries no account and no transaction.
- **Rate limit.** 1,000 credits a minute per IP, per the `ratelimit-policy` header (the docs say 100). A position read
  is two requests, plus the shared prices read (2 s cache) and `/info` (1 min cache).
- **The keeper never reads Pacifica.** No pool can settle on it: the pool-venue type is `phoenix | hyperliquid`, and
  a test fails if any `keeper/*.ts` names Pacifica. Selling Pacifica cover would need the keeper's side, the way
  Hyperliquid has it (§4).

**Terms note** (Pacifica Terms of Use, updated June 11, 2026, [app.pacifica.fi/term](https://app.pacifica.fi/term);
re-read Dec 9 2026):

- **Who.** SkyLake Global Corp, Panama. The terms cover the website, the app **and the API** ("the Interface").
- **Restricted territories.** The US, Canada, the UK, China, Russia, Ukraine, Cuba, Iran, Venezuela, Syria, North
  Korea, the Philippines, and any comprehensively sanctioned jurisdiction. The Interface blocks by IP, and users agree
  not to get around it with VPNs or proxies.
- **Suspension.** Grounds include "unauthorized access to the API". Every endpoint used here is public and needs no
  key.
- **Prohibited uses.** IP infringement, cyberattack, fraud, market manipulation, getting around the geoblocking,
  exploiting bugs, and reverse engineering the mobile app. No clause bars reading public data, scraping, or showing
  it elsewhere.
- **Owner decision before the switch goes on.** The site's server functions run in a US region by default (Vercel;
  no region is set in this repo), and US persons are a restricted territory. Reading Pacifica's API from there, and
  showing Pacifica positions to US visitors, may count as use from a restricted territory, even though the API
  answers. Options:
  - run the Pacifica route from a non-restricted region;
  - keep it to non-US visitors;
  - ask Pacifica.

  Nothing here gets around a block: the reads come from wherever the server runs, under its own IP.

## 9. Jupiter Perps (read-only, built behind its own switch)

This is the second Solana venue. It is behind `VENUES.JUPITER_ENABLED`, which is **off**. With the switch off the
picker offers Phoenix only, `/api/venues/jupiter/position` answers 404, and nothing reads Jupiter (the keeper's side,
section 9b, sits behind the same switch). Only the JLP pool's
SOL, ETH and BTC markets are covered. The Beta markets (GUM orderbook) are not.

**What is built:**

| Piece | Where |
|---|---|
| Adapter, straight from the accounts over Solana RPC: position PDAs, custodies, the dovesAg oracle; our liquidation price | `src/lib/venues/jupiter.ts` |
| `GET /api/venues/jupiter/position?wallet=<Solana wallet>`, answering like the Phoenix route | `src/app/api/venues/jupiter/position/route.ts` |
| Picker entry "Jupiter"; the label "Jupiter Perps on Solana mainnet, read-only; cover on Solana devnet, test money"; in place of a quote, "Cover for Jupiter positions is not on sale on this page yet." | `src/config/venues.ts`, `src/lib/venues/meta.ts` |
| Recorded accounts, Jupiter's own figures beside them, and tests | `tests/fixtures/jupiter/positions.json`, `tests/jupiter.test.ts` |

**How it reads:**

- **Positions.** A wallet has nine possible position accounts: SOL, ETH and BTC long, with the asset as collateral,
  and short, with USDC or USDT. Each sits at the PDA
  `["position", wallet, pool, custody, collateral custody, [1] long | [2] short]`. All nine are read in one
  `getMultipleAccounts`.
  - The derivation is checked against Jupiter: every position its API lists for a recorded wallet is among the nine.
  - A closed position stays on chain with size 0 and is left out. One recorded wallet holds five accounts, one of
    them open.
- **IDL drift.** On chain a Position account is 216 bytes. The community IDL says 210, and a `dataSize: 210` filter
  finds nothing. The fields read all end by byte 210, and each account's 8-byte discriminator is checked, so a
  different account never decodes.
- **The price Jupiter liquidates on is its oracle.** Each market's custody names a dovesAg price feed. The feed holds
  the price and the on-chain time it was written, about 1 s old when read. A position's mark and oracle are both
  that price.
- **Liquidation price: ours, by Jupiter's reference method.** Jupiter publishes no figure on chain. The method uses:
  - the close fee: base plus a price-impact fee;
  - the borrow fee accrued since the position's snapshot;
  - size / max leverage (500x).

  On all twelve open positions in the recording, ours agrees with the figure Jupiter's own app shows (its positions
  API, which rounds to the cent) within 0.01% (`LIQ_AGREE_REL`, the same bound Hyperliquid's check uses).
  - Coverage: twelve positions in nine wallets: seven on SOL (longs with SOL collateral, shorts with USDC), four BTC
    longs and one ETH long.
  - The largest gap is 1.2 cents, on a BTC long at $45,161.77. On BTC and ETH ours runs a fraction of a cent low,
    consistent with the app accruing borrow fees to a later time than the custody's last on-chain update.
  - The figure moves as borrow fees accrue.
  - The page says the figure is ours. Under a Jupiter position the card reads "The liquidation price is worked out
    from Jupiter's accounts the way its own code does, and can differ from its app by a cent." The other venues show
    the venue's own figure and say so (`VENUE_META.liqSource`, `venuePriceNote`).
- **Leverage** is Jupiter's own measure, size over collateral in USD. Unrealised PnL is worked out from the entry and
  the oracle.
- **No price history.** Jupiter publishes no oracle-price history (`candleBasis: "none"`; `candles` answers an empty
  list). So a Jupiter pool's touch rests on reads the keeper takes of the oracle itself, as Hyperliquid's rests on the
  keeper's mark samples (§4). Section 9b says how, and what that leaves unchecked.
- **Liquidation tape: not built.** Liquidations are on-chain events (`LiquidateFullPositionEvent`), read through the
  event authority's signatures.
- **RPC.** The read uses the public endpoint `api.mainnet-beta.solana.com`, as the Wick Tape's trader search does.
  - Each read is one `getMultipleAccounts` for the wallet, plus two for the custodies and oracles (2 s cache).
  - The public endpoint is rate-limited and not meant for production. Before the switch goes on, a dedicated mainnet
    RPC should replace it (`VENUES.JUPITER_RPC_URL`).

**Terms note** (re-read Dec 9 2026):

- **At runtime the site reads no Jupiter service.** It reads the Perpetuals program's accounts from a Solana RPC
  node. Jupiter's Terms of Use (Block Raccoon S.A.) govern its website interface ("the Interface"). Its prohibited
  localities, which include the US, are where it "does not interact with digital wallets". They bear on trading
  through jup.ag, not on reading public chain state.
- **The recorded fixture** includes one answer from `perps-api.jup.ag/v1/positions`, an undocumented Jupiter host,
  for the cross-check.
  - Jupiter's SDK & API License grants use "for any informational, comparison, or testing purpose" and bars
    distributing the API itself, which this does not do.
  - Nothing at runtime calls it.
- **Naming.** The page says "Jupiter Perps … read-only", so nothing suggests the cover is Jupiter's product. The
  licence's naming clause (§2.3) concerns its swap APIs, which are not used.

## 9b. Jupiter cover: the keeper's side and the page's (built, behind the same switch)

Everything here is behind `VENUES.JUPITER_ENABLED` (**off**). Off, the keeper opens no `ABG-JP:` pool and `/state`
has no `jupRisk`; it reads Jupiter's oracle only while an `ABG-JP:` pool of its own is still open, to guard and resolve
it (§4c); the API refuses a `venue: "jupiter"`
request; the page sells nothing on a Jupiter position. Defaults below are mine; the owner can change any of them.

**How a Jupiter pool settles.**

- **The price: Jupiter's dovesAg oracle**, the price Jupiter liquidates on, read by the keeper from the oracle account
  over Solana RPC about every 2 seconds (`keeper/jup-watch.ts`). One `getMultipleAccounts` on the three oracle
  accounts per pass; the custodies that name them are read once a minute. Each read checks the oracle's mint is the
  market's own.
- **A read counts** only if its oracle was written at most 30 s before it arrived, and not more than 5 s after (our
  clock against Solana's).
- **Touch rule: the same as Hyperliquid's** (`keeper/hl-watch.ts` with `JUP_WATCH`). The oracle at or through K in two
  reads at least 2 s apart on the keeper's clock, with two different on-chain publish times. Two reads of the same
  publish are one sample.
- **The receipt** (the touch memo on chain) names both reads: price, publish time (`mts`, `cmts`), the oracle account
  (`ep=solana:<account>`), and the slot each read was answered at (`slot`, `cslot`, new fields; a Phoenix or
  Hyperliquid memo is unchanged). `src=jupiter-oracle`.
- **Gaps.** A stretch of more than 10 s without a read is judged from Pyth's 1-minute candles for the same asset,
  within the 0.5% band (`src/lib/venues/pyth-candles.ts`, `JUP_PYTH` in `hyperliquid-check.ts`), on Hyperliquid's
  rules (§4c): a touch there needs two minutes through K, or one and the keeper's next read. A touch found there is
  `src=jupiter-pyth`, `ep=pyth/v1/real_time/history`.
  - **Pyth's history now needs a key.** Hermes and the history endpoint answer 401 without one (checked Dec 8). The
    keeper reads it only with `PYTH_HERMES_API_KEY` set, at `PYTH_HISTORY_URL` (default
    `https://pyth.dourolabs.app/v1/real_time/history`, TradingView UDF format).
  - **Without a key a gap stays open**, and at expiry the pool is held for review. It never resolves NO on a stretch
    nobody read.
  - **And without a key no Jupiter pool resolves NO at all.** As for Hyperliquid (§4c), a NO needs the candles over the
    whole window to agree, and without a key they cannot be read: every untouched Jupiter pool is held for review. So a
    Pyth key on the keeper is a precondition for switching Jupiter on, not an improvement.
  - **A dedicated Solana RPC first.** The position route and the keeper read Jupiter's accounts over
    `VENUES.JUPITER_RPC_URL`, today the public mainnet endpoint, which rate-limits hard. Before the switch goes on it
    needs a dedicated RPC (the routes are limited per network, §4c, but the keeper's oracle reads are not).
- **Risk state:** Jupiter's own (`venueRiskState("jupiter")` in `keeper/hl-risk.ts`, kept under `venueRisk.jupiter`):
  the 5-minute move pause, the volatility pause, and no sale until volatility is measured. Phoenix's regime, modes and
  busy-side multiplier play no part.
- **Open path:** the same function as Hyperliquid's (`findOrCreateHlMarket` with `JUP_SALE`). Live cover only, no
  24-hour window. Before a pool is opened the keeper reads the position from Jupiter's accounts itself
  (`verifiedJupLiq`, refusing a stale copy) and never takes the page's liquidation price.

**What can be checked independently, and what cannot.** Plainly:

- **Can, by anyone, from the chain alone:** that the receipt follows its own rule. Both reads through K, at least 2 s
  apart, two different publish times, the confirming slot not before the first, an oracle account named.
  `/proof` checks this for every resolved Jupiter pool (`jupRecordCheck`). For a NO, that the keeper's own recorded
  low (or high) stayed on the safe side of K.
- **Can, with a Pyth key:** whether Pyth's 1-minute candles agree with the result, within 0.5%
  (`jupCrossCheck`). Pyth is a proxy here: Jupiter's dovesAg oracle is Jupiter's own feed, not Pyth's price, so
  the band is there to absorb the difference, and a disagreement means "look at this pool", not "the keeper lied".
- **Cannot, as built:** that the oracle account really held those prices at those slots. That needs the account's
  history. Public RPC keeps only the current state. Two ways to get it, neither built:
  - an archive node (or a provider's account-history API) read at the two slots;
  - scanning the oracle's update transactions for the window and decoding the price each one wrote.
- **Cannot:** anything in a gap when the keeper has no Pyth key. Such a pool is held, never paid NO.
- **Cannot:** that the keeper read often enough between gaps. The keeper's own `hlCover` record says when it read;
  nothing outside the keeper confirms it.

So a Jupiter result is checkable to the same standard as a Hyperliquid one only with a Pyth key, and less than
Phoenix's: Phoenix's candles are the price the pool settles on, Pyth's are not.

**The page's side.** The same files as Hyperliquid's, by venue (`SampledVenue` in `src/lib/venues/hl-sale.ts`):

- the cover card's quote and Activate (`use-cover.ts`) and Guardian (`guardian/buy.ts`, `use-guardian.ts`) read
  Jupiter's price, holds and σ from `/state` `jupRisk`, never `hlRisk` or Phoenix's;
- the quote route reads the position from Jupiter's accounts (`readJupiterPositions`) with "Jupiter" in its words;
- the receipt records `positionSource: "jupiter-live"` and the base58 wallet, and the policy is rebuilt on Jupiter's
  oracle as the keeper last read it;
- the policy page states Jupiter's touch rule (`JUP_TOUCH_RULE`), the cover card and armed line say "Jupiter's
  oracle", and `/proof` lists Jupiter pools in their own panel, with the archive-node limit said in it;
- the position list shows the cover line for any position whose cover is on sale (`saleVenue`), not Phoenix's only.

**Checked:**

- `tests/jup-keeper.test.ts`: the oracle read on the recorded accounts; the touch with slots and its memo round trip;
  one publish read twice is one sample; a gap with no key stays open and the pool is held (no request is made); a
  gap settled from Pyth candles, and a touch found in them; NO and YES resolutions; a pool never read is held; both
  cross-checks; Jupiter's risk state and `jupRisk`. Phoenix's watcher and verifier never take a Jupiter pool.
- `tests/jup-buy.test.ts`: the page's side on the recorded 49x SOL long, as `tests/hl-buy.test.ts` does for
  Hyperliquid, including Guardian's buy end to end against stubbed keeper routes, and a Phoenix or Hyperliquid pool
  refused.
- **The Pyth answers in the tests are synthetic**, in Pyth's documented UDF shape. No real Pyth history could be
  recorded without a key, and this repo never holds one.

**Not checked:** any live read of Jupiter or Pyth through the keeper (no keeper was run, the switch is off); a devnet
purchase (the faucet is blocked; the screenshots use stubbed keeper answers); the open path end to end; the band's
size against Jupiter's oracle (Pyth was not readable to compare).

## 10. Bullet: checked before starting, not built

The brief was to check Bullet's klines and review its terms attachment before starting. Both checks were done on
Dec 9 2026, and both point to the owner deciding first.

**Klines: still not published.**
- `GET /fapi/v1/markPriceKlines`, `/fapi/v1/klines` and `/fapi/v1/indexPriceKlines` (SOL-USD, 1m) all answer 404.
- The REST OpenAPI has no kline path.
- The WebSocket docs list `SYMBOL@kline_INTERVAL` as "coming soon", and the changelog through 2026-12-02 does not
  ship it.
- So, like Jupiter, there is no public history of the price Bullet liquidates on. A pool's touch could rest only on
  samples a keeper records itself.
  - The source would be `@markPrice`, which public hosts throttle to once a second per market (changelog
    2026-12-02), or `GET /fapi/v1/premiumIndex`.
  - `premiumIndex` gives the mark with Bullet's own time; SOL-USD read 59.5698 at `time` 1796783304978.
- Positions with a returned `liquidationPrice` (`/fapi/v2/positionRisk`) and a public liquidation feed with addresses
  are as noted in VENUES.md §5.

**Terms (Bullet Terms & Conditions, "Last Updated: 6 July 2026", the PDF attached to
docs.bullet.xyz/legals/terms-and-conditions, read in full as text):**
- **Scope.** "Protocol" expressly includes its APIs and SDKs. The terms say the Protocol "may not be accessed by"
  Restricted Persons.
- **Restricted Persons (§4).** These include:
  - anyone residing, located, incorporated or with a registered office in the **United States** or **Singapore**;
  - sanctioned territories;
  - citizens of Restricted Territories wherever they are.
- **Permitted API uses (§8.2).** These include "portfolio management tools, analytics, and data visualisation
  applications" and "integration of Protocol functionality into existing platforms or services". A read-only
  position view fits.
- **§8.3.** Using the APIs "to enable access by persons or entities located in Restricted Jurisdictions … is
  expressly forbidden".
- **§8.4, the blocker.** "Developers creating publicly accessible applications using the Protocol's APIs or SDKs are
  required to implement robust geo-blocking controls to prevent access by Restricted Persons", kept up to date,
  monitored, and logged.
  - Liqback is a public site whose server runs in a US region by default.
  - Showing Bullet positions would need geo-blocking of US and Singapore visitors, at least on the Bullet route and
    picker entry, with access logs.
- **§12.4.** No use of Bullet's trademarks or branding "without prior written permission". Naming the venue in a
  picker is descriptive, but the clause is broad.
- **No clause on scraping or caching** public data was found. Rate limits are §8.1, with suspension for abuse.

**Not built, pending the owner:**
1. Accept §8.4 geo-blocking (US and Singapore at minimum) for a Bullet view, or skip Bullet.
2. Whether to ask Bullet for written permission to name it (§12.4).
3. Whether a keeper-recorded mark is acceptable as the settlement price until klines ship (the Hyperliquid
   approach, §4), or Bullet waits for klines.
