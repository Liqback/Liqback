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

> Pays if the Phoenix price falls to $X before the window ends. That trigger is 0.6% above the $Y you typed, so it can pay before your price is reached. Your venue's price can differ, so you could be liquidated without a payout, or get a payout without being liquidated.
>
> The gap between the Phoenix mark and other venues' prices has not been measured yet, so no figure is shown.
>
> What counts as reaching it: the Phoenix mark at or past the trigger, or two of the Phoenix mark, the Phoenix oracle and Pyth at or past it within 0.3% of each other, so it can pay even if the mark alone does not get there. Either has to hold for two readings at least 2 s apart.

The first sentence names the trigger the trader is buying, not the price they typed: the pool's trigger sits 0.5% to 1.5% ahead of it (§1). A short says "rises to" and "below". Before the keeper has named a trigger, the first sentence reads "Pays if the Phoenix price falls to the cover's trigger before the window ends. The trigger is set 0.5% to 1.5% above the liquidation price you typed." The last line is the pool's real touch rule (`checkTouch`, `AGREE_RATIO`, `PERSIST_MS` in `src/lib/engine/barrier.ts`; `paysIf` and `TOUCH_RULE` in `src/lib/any-position.ts`), so it says plainly that a payout does not need the mark itself to touch.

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
| Open pools for typed-in asks | At most 2 new pools opened by typed-in sales may be live at once, between them. They also count toward the keeper's own open-pool cap (`KEEPER_MAX_OPEN_MARKETS`), so this sub-cap keeps typed-in asks from crowding Phoenix covers out of it. Buying into a pool that is already open is not limited. At the sub-cap the keeper answers "Too many open pools for typed-in positions right now. Cover on an open pool near your line can still be bought; try again in a minute." | `ANY_POSITION.MAX_OPEN_POOLS`, `DECLARED_POOLS_FULL` in `keeper/core.ts` |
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
- **Keeper** (`keeper/quote-check.ts`, `keeper/core.ts`). A `declared` quote is accepted only with the mode on, only for a `declared` sale with no account, and under the mode's cap. Such a sale skips the keeper's own Phoenix position read, which has no account to read, and uses the typed liquidation price. A Phoenix quote never passes as a typed-in one, nor the other way round. It still runs `chooseStrike`, `strikeInBand`, the open-pool cap and the switch check, and a pool it opens for such a sale carries `declaredOpen: true` in the keeper's store, so the sub-cap in §6 can count them. That is one optional field on a stored pool record. It is not on `/state`, it is not a new storage key, and a keeper that loses its disk forgets it (the sub-cap then counts from zero). A keeper deployed before this change refuses a `declared` quote, because it expects `exempt: null` plus an account.

### Merging with `claude/multi-venue`

Read against `claude/multi-venue` at 5673454 (committed code only), not landed on main. Not merged here. Without the changes below, a typed-in position on that branch can be shown but never bought: `saleVenue` gives it no venue, so `useCover` stops at `if (!venue) return null`, and `receiptSource` would throw if it got that far. Each change keeps the switch as a lock on the page, as the server and the keeper already do.

**1. `src/lib/types.ts`: the unions.** Take both sides:
- `PerpPosition.source`: `"phoenix-live" | "hyperliquid-live" | "pacifica-live" | "jupiter-live" | "simulated" | "declared"`.
- `PolicyReceipt.positionSource`: `"phoenix-live" | "hyperliquid-live" | "simulated" | "declared"`.
- `SignedQuoteResponse.exempt`: `"demo" | "declared" | null` (this branch).
- A declared position sets no `venue`, so `positionVenue` gives `"phoenix"`. That is right for pricing: its pool, its live risk mode (`ProtectView` `liveMode`) and its price notes are Phoenix's. But the card must keep this branch's "Typed in · not read from a venue" badge, and never call it a Phoenix position.

**2. `src/lib/venues/hl-sale.ts` `saleVenue` (line 32).** It returns null for `"declared"` today. Add, before the final `return null`:
```ts
// A typed-in position (Any position mode, src/config/any-position.ts) is sold on a Phoenix-price pool, only with the switch on.
if (p.source === "declared") return ANY_POSITION.ENABLED ? "phoenix" : null;
```
Import `ANY_POSITION` from `@/config/any-position`, which imports nothing, so there is no cycle. `saleAuthority` needs no change: it already returns null for `"declared"`, so no `authority` is sent.

**3. `src/lib/venues/meta.ts` `receiptSource` (line 142).** It throws for `"declared"` today. Widen it and add one line:
```ts
export function receiptSource(source: PerpPosition["source"], flags: VenueFlags = VENUES): PolicyReceipt["positionSource"] {
  if (source === "phoenix-live" || source === "simulated") return source;
  if (source === "hyperliquid-live" && flags.HYPERLIQUID_ENABLED) return source;
  if (source === "declared" && ANY_POSITION.ENABLED) return source;
  throw new Error("Cover is not sold on this venue's positions yet.");
}
```
Update its doc comment to name typed-in positions. Guardian's `buy.ts:174` also calls it, but Guardian only watches live reads and its own simulations, so it never passes `"declared"`.

**4. `src/lib/guardian/engine.ts` `coveredByPolicy` (line 75).** A typed-in receipt must never mark a read position as covered. If it did, Guardian would skip buying cover for a real position. Today that holds by accident: a declared receipt carries no `positionId`, and its source differs. Make it explicit, as the first condition inside `policies.some(...)`:
```ts
// A typed-in position's cover is never a read position's (src/lib/any-position.ts): nothing ties the two.
r.positionSource !== "declared" &&
```
Add a test beside the existing `coveredByPolicy` tests. An open receipt with `positionSource: "declared"`, and even `positionId` set to a live position's id, must cover neither that Phoenix read nor a Hyperliquid one.

**5. `src/lib/use-cover.ts`.** Both branches edit the same lines. Keep multi-venue's `venue` / `hl` / `posAccount` (`saleAuthority`) and add this branch's declared parts:
- `const declared = position?.source === "declared";` beside `demo`.
- `lookupBody` (around line 138): keep `...(posAccount ? { authority: posAccount } : {})` and `...(hl ? { venue: "hyperliquid" } : {})`. Add `...(declared ? { declared: true as const } : {})`, and add `declared` to the memo's dependencies.
- The quote POST (around line 373): add `...(lookupBody.declared ? { declared: true } : {})` beside `venue`.
- `maxPayoutUsdc` (line 218): `Math.min(modePayoutCap(...), declared ? ANY_POSITION.MAX_PAYOUT_USDC : Infinity)`.
- The receipt (around line 503): `positionSource: receiptSource(position.source)` (change 3). Keep `position.source !== "simulated" && posAccount ? {...} : {}`. `posAccount` is null for a declared position, so its receipt carries no account and no `positionId`, which is what `declaredFromReceipt` and change 4 expect.
- `marginCheck` (line 285) stays as it is: it runs for Phoenix and Hyperliquid reads only, and a typed-in margin is not checked (§2).
- The `market.venue` check (line 400) needs nothing: the keeper opens a declared sale's pool on Phoenix, and `saleVenue` says `"phoenix"`.

**6. The keeper (`keeper/core.ts`).** Multi-venue sends Hyperliquid asks to `findOrCreateHlMarket`. A declared ask carries no `venue`, so it stays on the Phoenix path, which holds this branch's `declaredSale` branch and the sub-cap. Take both sides of `findOrCreateMarket`. Only the Phoenix path's `verifiedLiq` call is skipped for a declared sale. The quote check (`keeper/quote-check.ts` `sameSale`) must keep the declared branch apart from any venue branch: a declared quote never passes for a Hyperliquid sale, nor the other way round. If the merged `sameSale` compares `venue`, a declared quote has none, and a declared sale has none.

**7. The picker and `ProtectView`.** Multi-venue's venue picker gets an "Any position" entry that sets `mode` to `"any"`, in place of this branch's fourth pill. Show it only when `ANY_POSITION.ENABLED`. The form (`AnyPositionForm`) is venue-agnostic and needs no change. Both branches edit the live-read `useSWR` key and the `GuardianPanel` line: keep multi-venue's `positionsUrl(venue, …)`, read it only in `"live"`/`"real"` mode, and pass Guardian an account only in those modes, as this branch does.

**8. After the merge.** Run `tests/any-position*.test.ts` and multi-venue's venue tests, add the test from change 4, and run `e2e/any-position.spec.ts` (switch on, on a local build only, not port 3100) to see a typed-in position reach the box above Activate.

## 8. Tests

- `tests/any-position.test.ts`: the checks, every refusal's words, the position built, the sentences before purchase, and no banned word anywhere.
- `tests/any-position-server.test.ts`: with the switch off, the schemas, `issueQuote` and the keeper all refuse.
- `tests/any-position-on.test.ts`: with the switch on (mocked), the quote is signed without a Phoenix read, the 100 mUSDC cap holds at both ends, and quotes do not cross between modes.
- `tests/any-position-keeper.test.ts`: the keeper's declared branch itself (`findOrCreateMarket`, chain and prices mocked). A declared sale reads no Phoenix position but still runs `strikeInBand`, the 100 mUSDC cap and the switch check. Over the sub-cap it is refused while a Phoenix cover still opens a pool, and joining an open pool is not limited.
- `e2e/any-position.spec.ts`: off, there is no entry. On (a local build only), a wrong side is refused in words, and a good line gets the box above Activate, at 1440 and 390 wide. Faucet and gas are blocked by `page.route`, and nothing is bought.
