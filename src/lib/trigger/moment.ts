/**
 * The trigger moment: what the page says when a cover's payout locks.
 *
 *   Your own cover   a short centred moment, then a toast top-right until the claim (src/components/TriggerMoment.tsx)
 *   Other covers     a toast for a touch held by an outside wallet, live or sandbox and labelled as which, at most
 *                    one every 20 s, and a compact list in the footer (src/components/TouchAlerts.tsx)
 *
 * Everything here is read from what the page already polls: the keeper's `/state` (its newest pools with their
 * touch proofs, and its last 40 trades with the keeper's own test and sandbox flags) and this browser's receipts.
 * Nothing here fetches.
 *
 * Honesty (the coordinator's rule for this feature): a touch is labelled as what it is. A toast is only for a touch
 * held by a wallet that is not one of Liqback's own test wallets. A sandbox one says so twice: "Sandbox:" first on
 * its line, and "Sandbox pool · Simulated wick · Outside wallet" under it (Nathan, Dec 8: "Yes, labelled toasts").
 * A touch held only by test wallets never toasts, and a pool whose holders `/state` no longer lists is left out
 * rather than given a number it cannot show. Your own cover's touch is never a feed toast: it gets the moment.
 */
import { fmtAgo, fmtCountdown, fmtUsd, sideLabel } from "../format";
import { sideForDir, type KeeperMarket, type PolicyEvent, type PolicyReceipt, type Side, type Sym, type TouchProof } from "../types";

/** A touch this fresh (s) gets the centred moment; an older one that was never shown gets only the toast. */
export const CELEBRATE_WITHIN_SECS = 10 * 60;
/** The persistent toast stays for a cover touched within this long (s) and not yet claimed. */
export const TOAST_WITHIN_SECS = 24 * 3600;
/** At most one feed toast this often (s). */
export const FEED_GAP_SECS = 20;
/** A feed toast only for a touch at most this old (s) when it would show; an older one waits in the footer list. */
export const FEED_FRESH_SECS = 120;
/** How long a feed toast stays on screen (ms). */
export const FEED_TOAST_MS = 8000;
/** The centred moment closes by itself after this long (ms) unless the pointer is on it. */
export const MOMENT_AUTO_CLOSE_MS = 5000;

/** What pops a feed toast: outside wallets' touches, live or sandbox (labelled). Test-wallet touches never do. */
export const TOAST_KINDS: readonly FeedKind[] = ["live", "sandbox"];

// ---- your own cover ------------------------------------------------------------

export interface OwnTrigger {
  policyId: string;
  market: string;
  symbol: Sym;
  side: Side;
  /** The YES this browser's receipt holds: one mUSDC each at a YES resolution. */
  payoutUsdc: number;
  touch: TouchProof;
  /** On-chain window end (unix s): the keeper resolves after it, then the claim opens. */
  endTs: number;
  /** Resolved YES on-chain: the claim is open now. */
  claimable: boolean;
}

type MarketView = Pick<KeeperMarket, "pda" | "touch" | "resolved" | "endTs">;

/**
 * This wallet's covers whose payout has locked and are not yet claimed, newest touch first. `touches` adds a touch
 * the keeper has answered with but `/state` does not list yet (the demo wick's own answer).
 */
export function ownTriggers(
  policies: readonly PolicyReceipt[],
  markets: readonly MarketView[],
  wallet: string | null,
  now: number,
  touches: ReadonlyMap<string, TouchProof> = new Map(),
): OwnTrigger[] {
  if (!wallet) return [];
  const byPda = new Map(markets.map((m) => [m.pda, m]));
  const out: OwnTrigger[] = [];
  for (const p of policies) {
    if (p.wallet !== wallet || p.claimSig || p.exitSig) continue;
    const m = byPda.get(p.market);
    const touch = m?.touch ?? touches.get(p.market) ?? null;
    if (!touch) continue;
    if (m?.resolved?.side === "no") continue;
    if (now - touch.ts > TOAST_WITHIN_SECS) continue;
    out.push({
      policyId: p.id,
      market: p.market,
      symbol: p.symbol,
      side: p.side,
      payoutUsdc: p.yesRaw / 1_000_000,
      touch,
      endTs: m?.endTs ?? p.endTs,
      claimable: m?.resolved?.side === "yes",
    });
  }
  return out.sort((a, b) => b.touch.ts - a.touch.ts);
}

/**
 * Which trigger gets the centred moment now: the newest one not shown before whose touch is fresh. `stale` lists
 * the ones never shown that are too old for it; the caller marks them shown so they never pop later.
 */
export function pickMoment(triggers: readonly OwnTrigger[], shown: ReadonlySet<string>, now: number): { show: OwnTrigger | null; stale: string[] } {
  const unseen = triggers.filter((t) => !shown.has(t.policyId));
  const fresh = unseen.filter((t) => now - t.touch.ts <= CELEBRATE_WITHIN_SECS);
  return { show: fresh[0] ?? null, stale: unseen.filter((t) => !fresh.includes(t)).map((t) => t.policyId) };
}

/** "SOL long cover" */
export const coverName = (symbol: Sym, side: Side): string => `${symbol} ${sideLabel(side).toLowerCase()} cover`;

/** When the claim opens, as the moment and the toast say it. */
export function claimLine(t: Pick<OwnTrigger, "claimable" | "endTs">, now: number): string {
  if (t.claimable) return "Claim open now";
  const left = t.endTs - now;
  return left > 0 ? `Claim opens in ${fmtCountdown(left)}` : "Claim opens once the keeper resolves";
}

/** The kind of touch, said in a word or two beside the amount. */
export const touchKindLine = (touch: Pick<TouchProof, "simulated">): string =>
  touch.simulated ? "Simulated wick · sandbox pool" : "Phoenix touch · live rule";

// ---- other covers --------------------------------------------------------------

/**
 * live     a live pool, touched by the live rule, held by at least one outside wallet
 * sandbox  a sandbox pool or a simulated wick, held by at least one outside wallet
 * test     held only by Liqback's own test wallets (or wallets the traction counts leave out)
 */
export type FeedKind = "live" | "sandbox" | "test";

export interface FeedTouch {
  pda: string;
  symbol: Sym;
  side: Side;
  ts: number;
  kind: FeedKind;
  /** YES held in the pool by the wallets this item is about (outside wallets; for "test", the test wallets). */
  payoutUsdc: number;
  /** Wallets holding cover in the pool that this item counts. */
  holders: number;
  /** What it is, in the page's own words: "Live pool", "Sandbox pool", "Simulated wick", "Test wallet", … */
  labels: string[];
  memoSig?: string;
}

type FeedMarket = Pick<KeeperMarket, "pda" | "symbol" | "dir" | "demo" | "touch">;
type FeedEvent = Pick<PolicyEvent, "market" | "wallet" | "kind" | "yes" | "test" | "excluded">;

/**
 * Touches on other covers, newest first, from `/state`. `mine` holds the pools this browser holds cover in (those
 * are "your own"). A pool with no holders in `/state`'s trades is left out: there is no amount to show for it.
 */
export function feedTouches(
  markets: readonly FeedMarket[],
  events: readonly FeedEvent[],
  opts: { mine: ReadonlySet<string>; keeper: string | null },
): FeedTouch[] {
  const out: FeedTouch[] = [];
  for (const m of markets) {
    const touch = m.touch;
    if (!touch || opts.mine.has(m.pda)) continue;
    // Net YES per wallet from the trades /state still lists (buys in, sales out). The keeper's own LP legs are not cover.
    const held = new Map<string, { yes: number; test: boolean; counted: boolean }>();
    for (const e of events) {
      if (e.market !== m.pda || e.wallet === opts.keeper) continue;
      if (e.kind !== "buy" && e.kind !== "sell") continue;
      const h = held.get(e.wallet) ?? { yes: 0, test: false, counted: true };
      h.yes += e.kind === "buy" ? e.yes : -e.yes;
      if (e.test) h.test = true;
      // A demo-pool flag is the pool's, not the wallet's; any other exclusion means the wallet is not counted.
      if (e.excluded && e.excluded !== "demo") h.counted = false;
      held.set(e.wallet, h);
    }
    const holders = [...held.values()].filter((h) => h.yes > 1e-9);
    if (holders.length === 0) continue;
    const outside = holders.filter((h) => !h.test && h.counted);
    const sandbox = m.demo || touch.simulated;
    const kind: FeedKind = outside.length === 0 ? "test" : sandbox ? "sandbox" : "live";
    const counted = kind === "test" ? holders : outside;
    const labels = [m.demo ? "Sandbox pool" : "Live pool", touch.simulated ? "Simulated wick" : "Live rule"];
    if (kind === "test") labels.push(holders.every((h) => h.test) ? "Test wallet" : "Not counted");
    else labels.push(outside.length === 1 ? "Outside wallet" : `${outside.length} outside wallets`);
    labels.push("Devnet test funds");
    out.push({
      pda: m.pda,
      symbol: m.symbol,
      side: sideForDir(m.dir),
      ts: touch.ts,
      kind,
      payoutUsdc: Math.round(counted.reduce((s, h) => s + h.yes, 0) * 100) / 100,
      holders: counted.length,
      labels,
      memoSig: touch.memoSig,
    });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/** "SOL long cover touched · $40.00 payout locked · 12s ago"; a sandbox touch starts "Sandbox: ". */
export function feedLine(t: Pick<FeedTouch, "symbol" | "side" | "payoutUsdc" | "ts"> & { kind?: FeedKind }, now: number): string {
  const ago = fmtAgo(t.ts, now);
  return `${t.kind === "sandbox" ? "Sandbox: " : ""}${coverName(t.symbol, t.side)} touched · ${fmtUsd(t.payoutUsdc)} payout locked · ${ago === "Just now" ? "just now" : ago}`;
}

/**
 * The feed toast to show now, or null: the newest touch of a toasting kind not shown yet, fresh enough, at least
 * FEED_GAP_SECS after the last toast, and none while the visitor is mid-purchase or the setting is off.
 */
export function nextFeedToast(
  items: readonly FeedTouch[],
  state: { shown: ReadonlySet<string>; lastAt: number | null; now: number; enabled: boolean; held: boolean },
): FeedTouch | null {
  if (!state.enabled || state.held) return null;
  if (state.lastAt != null && state.now - state.lastAt < FEED_GAP_SECS) return null;
  return (
    items.find((t) => TOAST_KINDS.includes(t.kind) && !state.shown.has(t.pda) && state.now - t.ts <= FEED_FRESH_SECS) ?? null
  );
}

// ---- placement -----------------------------------------------------------------

/** What the toasts must never cover: the Activate key, the claim keys and the phone's fixed bars. */
export const AVOID_SELECTOR = '#activate-key, [data-avoid-overlay], [aria-label="Quick activate"], [aria-label="Policy status"]';

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/**
 * Where the toasts start: 8px under the pinned bar, and under a phone's page tabs while they are on screen (they
 * scroll away with the page, so then the toasts move up under the bar). Missing parts read as 0.
 */
export const stackTop = (barBottom: number | null | undefined, tabsBottom: number | null | undefined): number =>
  Math.max(8, Math.round(Math.max(barBottom ?? 0, tabsBottom ?? 0) + 8));

/**
 * From 1024px up the toasts sit bottom-right, away from the cover card at the top right: the visitor's own payout
 * toast lowest, any touch toast of another cover LOW_GAP px above it.
 */
export const LOW_QUERY = "(min-width: 1024px)";
export const LOW_GAP = 10;

/** Down there a touch toast also steps aside from the whole cover card, chips included, not only from its keys. */
export const FEED_AVOID_SELECTOR = `${AVOID_SELECTOR}, #cover-quote`;

/** The bars pinned to the bottom of the screen that the low toasts sit above. */
export const BOTTOM_BAR_SELECTOR = '[aria-label="Quick activate"], [aria-label="Policy status"], [data-part="test-funds-toast"]';

/**
 * How far above the screen's bottom edge the low toasts sit: 24px, or 12px above the highest pinned bottom bar that
 * shares their column. Bars that are hidden (no height) or off to the side do not count.
 */
export const stackBottom = (viewH: number, col: Pick<Box, "left" | "right">, bars: Box[]): number =>
  Math.round(
    Math.max(24, ...bars.filter((b) => b.bottom > b.top && b.left < col.right && col.left < b.right && b.top < viewH).map((b) => viewH - b.top + 12)),
  );

/**
 * Where the own payout toast sits (px above the screen's bottom edge, `h` tall) so it covers no key. It never hides
 * (it is the visitor's money): at `base` when clear, else at the lowest spot 12px above or below a key that covers none,
 * never lower than `base` nor higher than `minTop`. With no such spot it stays at `base`.
 */
export function liftClear(viewH: number, col: Pick<Box, "left" | "right">, h: number, base: number, keys: Box[], minTop: number): number {
  const clear = (b: number) => !keys.some((k) => overlaps({ left: col.left, right: col.right, top: viewH - b - h, bottom: viewH - b }, k));
  const spots = [base, ...keys.flatMap((k) => [viewH - k.top + 12, viewH - k.bottom - 12 - h])]
    .map(Math.round)
    .filter((b) => b >= base && viewH - b - h >= minTop)
    .sort((a, b) => a - b);
  return spots.find(clear) ?? base;
}

/** Two boxes share some area (touching edges do not count; an empty box never overlaps). */
export const overlaps = (a: Box, b: Box): boolean =>
  b.right > b.left && b.bottom > b.top && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Words the alerts never use (the site's copy rules): checked by tests/trigger-moment.test.ts. */
export const ALERT_BANNED = /\btoken|reward|insurance|insured|guarantee|instant|risk[- ]free|money is safe|funds are safe/i;
