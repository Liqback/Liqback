# Multi-venue: the venue layer and Hyperliquid (read-only)

Branch `claude/multi-venue`, Dec 8 2026. Everything here is behind `VENUES.HYPERLIQUID_ENABLED` in
`src/config/venues.ts`, which is **off**. With it off the site behaves exactly as before: the Phoenix position route
goes through the venue layer but makes the same cached read, and nothing about Hyperliquid shows.

The venue research (status, APIs, liquidation formulas, price history, rate limits, terms, recommended order) is in
`E:\Claude\scratch\liqback-venues\VENUES.md`, outside the repo.

## 1. What is built

| Piece | Where | State |
|---|---|---|
| `Venue` interface: `positions`, `markPrice`, `candles` (with their basis, mark or trade), `liquidationFills`, `liqPrice` | `src/lib/venues/types.ts` | done |
| Phoenix as the first venue: wraps `readTraderPositions`, `getTick`, `fetchCandleWindow` (mark candles), the Wick Tape's fills parser | `src/lib/venues/phoenix.ts` | done; `/api/phoenix/position` reads through it |
| Hyperliquid adapter: positions, marks, trade candles, our liquidation price beside Hyperliquid's | `src/lib/venues/hyperliquid.ts` | done, read-only, unit-tested on recorded answers |
| Registry (`getVenue`, off venues return null) and browser-side metadata (names, address formats) | `src/lib/venues/index.ts`, `meta.ts` | done |
| Pool names with a venue tag | `src/lib/venues/pool-name.ts` | codec done; nothing opens such a pool yet |
| Independent touch check from Hyperliquid trade candles | `src/lib/venues/hyperliquid-check.ts` | done; not wired into the keeper |
| `GET /api/venues/hyperliquid/position?user=0x…` | `src/app/api/venues/hyperliquid/position/route.ts` | 404 while off |
| Paste flow: a "Venue" picker (Phoenix, Hyperliquid), a 0x address is read on Hyperliquid, the venue on every position | `ProtectView`, `PositionCard`, `CoverCard` | shows only with the switch on |
| Keeper sampling and resolution of Hyperliquid pools | section 4 below | **not built**: written up |

With the switch on, a Hyperliquid position is shown read-only with the label "Hyperliquid mainnet, read-only; cover on
Solana devnet, test money", and the cover card says, in place of a quote, that cover is not sold on it yet: the
keeper records touches from Phoenix prices only, so a pool on a Hyperliquid liquidation line would be resolved against
the wrong price. Both purchase paths (`useCover.activate`, `guardianBuy`) refuse a non-Phoenix position before
anything is sent, and a cover receipt can only record a Phoenix or simulated position (`receiptSource`).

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

## 4. What the keeper must do to sell Hyperliquid cover (not built)

The keeper's risk engine is keyed by symbol and fed by Phoenix ticks (`getTick`, `getTicks`): sampling, crisis and
regime holds, σ, the busy-side multiplier, pulls and seed caps. Making it venue-aware is not small and touches the
live-money path, so it is written up here rather than built. In order:

1. **Store**: `StoredMarket.venue?: VenueId` (absent = Phoenix). `discover()` decodes with `decodeVenueMarketName`.
2. **Sampling**: a Hyperliquid sampler beside `getTicks`. Prefer the websocket (`activeAssetCtx` per coin, which pushes
   `markPx`/`oraclePx`) over polling `metaAndAssetCtxs` every 2 s: that request weighs 20 against a 1,200-per-minute
   per-IP budget (see VENUES.md), so 2-second polling alone would use half of it. Keep REST as the fallback. Stamp each
   tick with our clock (Hyperliquid gives none), so `markTs`/`oracleTs` are absent from Hyperliquid receipts.
3. **Touch rule**: `stepTouch` unchanged, fed `mark = HL markPx`, `oracle = HL oraclePx` (and Pyth if configured). The
   "mark" rule (two samples at or through K at least 2 s apart) is the honest one: Hyperliquid liquidates on its mark.
   Receipts say `src=hyperliquid-mark`.
4. **Gaps**: Phoenix gaps are back-filled from mark candles. Hyperliquid has none, so a gap of more than ~90 s on an open
   pool can only be judged from trade candles with the band of section 5. Decision needed: a gap whose trades came
   within the band is held for review (`side: null`), or resolved YES in the holder's favour.
5. **Resolver**: `weighEvidence` per venue. For a Hyperliquid pool: YES from the touch memo, or from a trade candle wholly
   inside the window through K by more than the band; NO only when every minute has a trade candle and none came within
   the band; anything else held (`side: null`, needs review), as an incomplete Phoenix window is today.
6. **Open path** (`findOrCreateMarket`): `verifiedLiq` reads the position on its venue (`readHyperliquidPositions` for a
   0x account; the request's `authority` field is a Solana address today and needs a venue beside it); the spot and the
   feed-health checks use the venue's tick. Strikes (`src/lib/engine/strikes.ts`) are relative to the mark and carry
   over.
7. **Risk state**: decide whether σ, regime and crisis are per (venue, symbol) or shared per symbol. Shared per symbol is
   simpler and the exposures are correlated; a Hyperliquid-only dislocation would then not be caught. Seed caps should
   count both venues' pools per symbol.
8. **Quote signing** (`/api/cover/quote`, R-API-3): the site's own position read must come from the same venue.
9. **Rate limits**: the keeper runs on Fly with its own IP; the site's reads come from Vercel. Cache as Phoenix's
   reads are cached (5 s fresh, 2 min stale; prices 2 s).

## 5. How the independent checker re-derives a Hyperliquid touch

`expectedOutcomeFromTrades` (`src/lib/venues/hyperliquid-check.ts`) is the Hyperliquid twin of
`keeper/verifier.ts` `expectedOutcome`. Because the only public history is trades, it uses a band (0.5% to start):

- **yes**: a keeper touch receipt, or a whole minute inside the window that traded through K by more than the band;
- **no**: every whole minute has a candle and none traded within the band of K;
- **unknown**: a minute traded within the band (either side), a gap, a failed read, or a cross only in an edge minute.

So a Hyperliquid pool is checked less tightly than a Phoenix one: a path that came near K without a receipt cannot be
confirmed either way from public data. To set the band from evidence rather than a guess, the keeper should record its
own `markPx` samples beside the trade candles for a week and take the widest minute-level gap between them. `/proof`
would link each Hyperliquid pool's window to the same `candleSnapshot` request a reader can run themselves.

## 6. Checked, and not

- `tests/venues.test.ts` (42) and `tests/venues-route-on.test.ts` (2): recorded fixtures, liquidation formula against
  Hyperliquid's own figures, pool-name and memo compatibility, the checker, the switch, the purchase refusals.
- Not checked: any live Hyperliquid read through the site (the switch is off, and live app pages are not opened), the
  websocket sampler (not built), the band's size (a starting figure).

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
