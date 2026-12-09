# Any position mode

Dec 8 2026. Behind `ANY_POSITION.ENABLED` in `src/config/any-position.ts`. **Off**, and it stays off until the owner turns it on, after the review in §5.

## 1. What it is

A trader with a perp on any venue can buy cover by typing the position in. That covers venues Liqback has no adapter for yet, and centralised exchanges. Liqback reads nothing from that venue.

The trader picks:
- the asset: SOL, BTC or ETH, the assets with pools today;
- the side;
- their venue's liquidation price (required);
- their margin (required). It is what liquidation would cost them, and cover % applies to it, as it does to a Phoenix position's margin;
- entry and leverage (optional). They are shown on the card only.

**Why it works.** Every Liqback cover already pays on a price touch, not on the venue's liquidation event. A Phoenix cover pays if the Phoenix mark touches the pool's trigger inside the window. A typed-in cover is the same YES share in the same Phoenix pools. Its trigger is set from the trader's liquidation price, by the same rule as for a Phoenix position: just ahead of the line, 0.5% to 1.5% (`LIQ_BUFFER`, `MAX_STRIKE_GAP` in `src/lib/engine/strikes.ts`).

**Where it sits.** On main there is no venue picker yet, so the entry is a fourth pill, "Any position", beside "Demo position", "Try a real trader" and "Paste Phoenix wallet". The form (`src/components/AnyPosition.tsx`) reads no venue. When `claude/multi-venue` lands, the same form goes behind the picker's "Any position" entry (§7).

## 2. What is said before purchase

This box sits right above Activate, in both card layouts (`BasisBox`; the sentences are in `src/lib/any-position.ts`):

> Pays if the Phoenix mark price touches your price. Your venue's price can differ, so you could be liquidated without a payout, or get a payout without being liquidated.
>
> Its trigger is $X, 0.6% above the $Y you typed, so it pays as the price nears your line.
>
> The gap between the Phoenix mark and other venues' prices has not been measured yet, so no figure is shown.
>
> Recorded by the keeper from Phoenix: the mark at or through the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth there together, held for two readings at least 2 s apart.

On a phone, the pinned "Quick activate" bar is not offered for a typed-in position. The trader reaches Activate past the box, not around it.

The form also says: "Nothing you type is checked: no venue is read and no margin is verified. Liqback never connects to your venue or touches your position. A typed-in position's cover pays at most 100 mUSDC (test money on devnet), whatever margin you type."

## 3. The reference price (owner's decision)

**Today: the Phoenix mark.** This is the rule every live pool already resolves on (`checkTouch` in `src/lib/engine/barrier.ts`). A touch is the Phoenix mark at or through the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth agreeing within 0.3%, held over two samples at least 2 s apart. So pool names, the keeper, the checker and proof receipts are all unchanged.

**Would Pyth be better for venue-neutral cover?** The trade-off, for the owner to decide:

| | Phoenix mark (today) | Pyth price |
|---|---|---|
| Neutrality | One venue's own mark. Phoenix builds it from its oracle with a smoothed basis, median(bid, ask, last), and external perps (Phoenix docs, cited in the multi-venue research). A thin Phoenix book can move it when other venues do not. | An aggregate of many publishers, not tied to any venue. Closer to what "the market price" means for a trader elsewhere. |
| Built | Yes. Sampled, resolved, proved and checked today. | Read today only as one of the three feeds in the 2-of-3 rule. It is optional: `PYTH_HERMES_API_KEY`, server-side only. A Pyth-only rule would be a new resolution rule. |
| Pools | Typed-in cover shares the existing pools and their liquidity. | It needs its own pools, so a Pyth pool is never resolved on Phoenix prices. That means a new pool-name prefix, as `ABG-HL:` is for Hyperliquid in `docs/MULTI_VENUE.md`. It splits liquidity. It is out of scope here ("no change to pool names"). |
| Independent check | The 1-minute Phoenix mark candles re-derive it. | Pyth's published history re-derives it. |

My suggestion, if asked: keep the Phoenix mark for the beta, since it shares built and checked pools. Then measure the gap (§4) before choosing. If the gap to the big venues is routinely larger than the 0.5% to 1.5% trigger buffer, Pyth is worth its own pools. This is a suggestion only; the decision is the owner's.

## 4. The measured gap

**No figure exists.** Nothing in this repository has recorded the Phoenix mark and another venue's price at the same moments. The multi-venue research (`E:\Claude\scratch\liqback-venues\VENUES.md`) recorded Hyperliquid answers, but no simultaneous Phoenix mark. So the page shows no number.

**How to get one.** Sample the Phoenix mark and each venue's mark (or its liquidation price source) at the same timestamps for at least a week. The keeper already samples Phoenix every few seconds. Alternatively, line up 1-minute mark candles: Phoenix `GET /v1/candles/{SYM}?timeframe=1m` returns mark OHLC, and Hyperliquid `candleSnapshot` returns its own. Put the result in a data file in the repository. Then add an entry to `MEASURED_GAPS` in `src/config/any-position.ts` with the median, the 99th percentile, the period and the file. The page then shows that line, with its source, for that asset only (`gapLines`).

## 5. Open legal question: needs the planned lawyer review first

With no position check, this is a price-touch payout that anyone can buy. A buyer need not hold any perp, on any venue. The cover pays on the Phoenix price touching a level, whatever the buyer owns.

That is a different product from cover tied to a position Liqback has read. It may be treated as a binary option, a prediction market contract or a swap, depending on the jurisdiction. That question goes to the lawyer review already planned, **before any real-money use**, and before the switch is turned on anywhere public.

Questions to put to the lawyer:
- Is a typed-in position's cover, with no proof of an underlying position, a different instrument in law from Phoenix-read cover?
- Is a position check (even a weak one) needed for it to stay "cover" rather than a standalone bet on a price level? An example of a weak check is a signed statement, or a venue screenshot.
- Does the 100 mUSDC cap, or any cap, change the answer?
- Which jurisdictions must be excluded? The multi-venue research found that Hyperliquid's own terms exclude the US and Ontario.

The copy avoids promising anything: no "guaranteed", no "insurance". It says plainly that a payout can come without a liquidation, and a liquidation without a payout.

## 6. Limits and open decisions

| Decision | Built as | Where |
|---|---|---|
| Turn the mode on | Off | `ANY_POSITION.ENABLED` |
| Reference price | Phoenix mark rule, as every pool | §3 |
| Cap per typed-in cover | 100 mUSDC (the per-cover cap is 500). The per-wallet sale caps apply on top. | `ANY_POSITION.MAX_PAYOUT_USDC`, `keeper/sales.ts` |
| Triggers offered | The liquidation line only, no price-move cover | `ProtectView` `moveChoices` |
| Legal | Not reviewed | §5 |

The sanity limits come from the keeper's own strike rules (`chooseStrike`, `strikeInBand`), run on the page first and again by the keeper. Each refusal names the trader's side and price:
- the line must be on the right side of the Phoenix mark;
- the line must not be inside the 0.5% buffer;
- the line must be at most 15% away (`MAX_LIQ_DISTANCE`);
- the trigger must be outside the 1% halt zone;
- a 5-minute window needs the trigger at least 1.5% away.

Every other hold applies to a typed-in cover as to a Phoenix one: a stale feed, a circuit breaker, volatility still being measured, SURGE, the model floor and the last minute.

## 7. How it is built, and merging with `claude/multi-venue`

There is no new on-chain program. Pool names, storage keys and env vars are unchanged. The quote and purchase path is the one every cover takes: `useCover` → `/api/cover/quote` → `/api/cover/market` → swap.

- **Page.** `PerpPosition.source` and `PolicyReceipt.positionSource` gain `"declared"`. `useCover` sends `declared: true` in place of a Phoenix `authority`, and holds the payout to the mode's cap.
- **Server** (`src/lib/server/cover-quote.ts`, `schemas.ts`). A `declared` ask is refused by the schema and by `issueQuote` while the mode is off. With it on, the quote is signed with no Phoenix read, `authority: null`, `exempt: "declared"`, and held to 100 mUSDC.
- **Keeper** (`keeper/quote-check.ts`, `keeper/core.ts`). A `declared` quote is accepted only with the mode on, only for a `declared` sale with no account, and under the mode's cap. Such a sale skips the keeper's own Phoenix position read, which has no account to read, and uses the typed liquidation price. A Phoenix quote never passes as a typed-in one, nor the other way round. A keeper deployed before this change refuses a `declared` quote, because it expects `exempt: null` plus an account.

**Merging with `claude/multi-venue`** (e587d8e, not landed on main):
1. Its `VenueId` and picker get an "Any position" entry that sets `mode` to `"any"`. The form is venue-agnostic and needs no change.
2. Its `use-cover.ts` refuses any `source` other than `"phoenix-live"` and `"simulated"`. Add `"declared"` there. A typed-in cover is a Phoenix-price pool, not a Hyperliquid one.
3. `ProtectView`: both branches edit the live-read `useSWR` key and the `GuardianPanel` line. Keep its `positionsUrl(venue, …)`, and read it only in `"live"`/`"real"` mode, as this branch does.

## 8. Tests

- `tests/any-position.test.ts`: the checks, every refusal's words, the position built, the sentences before purchase, and no banned word anywhere.
- `tests/any-position-server.test.ts`: with the switch off, the schemas, `issueQuote` and the keeper all refuse.
- `tests/any-position-on.test.ts`: with the switch on (mocked), the quote is signed without a Phoenix read, the 100 mUSDC cap holds at both ends, and quotes do not cross between modes.
- `e2e/any-position.spec.ts`: off, there is no entry. On (a local build only), a wrong side is refused in words, and a good line gets the box above Activate, at 1440 and 390 wide. Faucet and gas are blocked by `page.route`, and nothing is bought.
