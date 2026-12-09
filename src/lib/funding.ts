/**
 * What the wallet's funding state means to a visitor (pure, no I/O). FINAL_SWEEP B6 / handoff D1.
 *
 * The burner is funded lazily: a page view that never trades never asks Predict's faucet (P2-3).
 * When the faucet refuses a new wallet (it has a daily cap), the page says so in plain words
 * (DECLUTTER_SPEC §4.6) and offers Liqback's own test funds (POST /api/cover/faucet, keeper/test-funds.ts),
 * which the Activate key also uses. A wallet that is only waiting for the faucet's next try is "waiting",
 * never a red error. Whenever a wallet holds less than one cover costs, the one "Get test funds from
 * Liqback" button is on offer (`testFundsOffer`).
 */
import type { Balances } from "./pmamm-kit/burner";
import type { FaucetAnswer, WalletStatus } from "./burner-wallet";
import { faucetErrorCopy } from "./engine/guards";
import { TEST_FUNDS_FUNDED_USDC, TEST_FUNDS_LABEL, TEST_FUNDS_SOL, TEST_FUNDS_USDC } from "./test-funds";

/**
 * "waiting": the faucet said not now and asks again later; Liqback's test funds are on offer meanwhile.
 * "unavailable": no balance read has succeeded for this wallet (the devnet RPC refused them), so what it
 * holds is not known: never "No test funds yet" and never 0. The wallet reads again with backoff, and a tap
 * reads (and funds) again.
 */
export type FundingStatus = WalletStatus | "waiting" | "unavailable";

/** The wallet pill's words for "unavailable". */
export const BALANCE_UNAVAILABLE_LABEL = "Balance unavailable";
/** Why, in the wallet's menu. */
export const BALANCE_UNAVAILABLE_LINE = "The devnet RPC refused the balance read, so this wallet's balance is not known yet. Refresh balances reads it again.";

/** Below this a wallet cannot reliably pay for a first trade (new token account + fee). */
export const GAS_LOW_SOL = 0.003;
export const FALLBACK_LABEL = TEST_FUNDS_LABEL;
/** DECLUTTER_SPEC §4.6: Predict's faucet refused (its daily cap, or a 429). */
export const FAUCET_LIMITED_TITLE = "Predict's test-money faucet is busy.";
/** §4.6: Liqback's backup is on its way after Predict's faucet refused. */
export const BACKUP_SENDING = "Using Liqback's backup — one moment.";
/** §4.6: both Predict's faucet and Liqback's backup failed for a passing reason. */
export const BOTH_FAILED = "Test funds are busy right now. Try again in a minute.";
/** The small toast after a claim landed. */
export function testFundsToast(grant: { usdc: number; sol: number }): string {
  return `Liqback sent ${grant.usdc} test mUSDC${grant.sol > 0 ? ` and ${grant.sol} SOL for fees` : ""} to this wallet.`;
}
/** Retries of Predict's faucet per page view, each after its retry-after. */
export const FAUCET_MAX_RETRIES = 4;
/** When the faucet names no retry-after (or is unreachable): ask again after this long. */
export const FAUCET_DEFAULT_RETRY_SECS = 60;
const FAUCET_MIN_RETRY_SECS = 15;
const FAUCET_MAX_RETRY_SECS = 2 * 3600;

export type FallbackPhase = "idle" | "sending" | "sent" | "refused";
export interface FallbackState {
  phase: FallbackPhase;
  /** The keeper's reason, when it refused. */
  error: string | null;
  /** False when asking again cannot help soon (this wallet claimed today, a long limit, or the route is off). */
  retryable: boolean;
}
export const FALLBACK_IDLE: FallbackState = { phase: "idle", error: null, retryable: true };
/** A refused claim whose limit frees up within this long is offered again; a longer wait is not. */
export const FALLBACK_RETRY_MAX_SECS = 600;

/** The keeper route's answer as a fallback state. */
export function fallbackAnswer(httpStatus: number, body: unknown): FallbackState {
  const b = (body ?? {}) as { ok?: unknown; error?: unknown; retryAfter?: unknown };
  if (b.ok === true) return { phase: "sent", error: null, retryable: false };
  // The keeper's own words for a limit or a short wallet; a send that failed on the way (502) or an answer
  // with no words is "busy right now" (§4.6), not a stack of RPC details.
  const said = typeof b.error === "string" && b.error.trim() ? b.error.trim() : null;
  const error = said && httpStatus !== 502 ? said : BOTH_FAILED;
  // A fault on the way (RPC, keeper restart, a short wallet) or a limit that frees up within
  // FALLBACK_RETRY_MAX_SECS may work later in this page view; "already claimed, come back in 19 hours",
  // "already holds mUSDC" (409) and "off here" (403) will not, so the button rests with the reason under it.
  const wait = typeof b.retryAfter === "number" && Number.isFinite(b.retryAfter) ? b.retryAfter : null;
  const retryable = httpStatus >= 500 || (wait != null && wait <= FALLBACK_RETRY_MAX_SECS);
  return { phase: "refused", error, retryable };
}

/** The keeper's answer's grant, for the toast: what it sent, or null when it sent nothing. */
export function grantOf(body: unknown): { usdc: number; sol: number } | null {
  const g = ((body ?? {}) as { ok?: unknown; grant?: { usdc?: unknown; sol?: unknown } }).grant;
  if (!g || typeof g.usdc !== "number" || !(g.usdc > 0)) return null;
  return { usdc: g.usdc, sol: typeof g.sol === "number" && g.sol > 0 ? g.sol : 0 };
}

/**
 * The mUSDC under which a wallet is offered Liqback's test funds: what one cover costs (the quote on
 * screen), or one claim's worth where no quote is on screen; never above what a claim tops up to (a wallet
 * holding TEST_FUNDS_FUNDED_USDC is refused a claim).
 */
export function lowFundsUsdc(coverCostUsdc: number | null): number {
  return coverCostUsdc != null && Number.isFinite(coverCostUsdc) && coverCostUsdc > 0 ? Math.min(coverCostUsdc, TEST_FUNDS_FUNDED_USDC) : TEST_FUNDS_FUNDED_USDC;
}

/**
 * Show the "Get test funds from Liqback" button on its own (cover card, wallet menu)? Yes while a claim is on
 * its way, and whenever the wallet's balance is known and under one cover's cost, unless a funding notice is
 * up (it carries the one button and its words), the keeper is offline, or a claim already landed for it.
 */
export function testFundsOffer(i: {
  balances: Balances | null;
  coverCostUsdc: number | null;
  keeperOffline: boolean;
  fallback: FallbackState;
  noticeUp: boolean;
}): boolean {
  if (i.noticeUp || i.keeperOffline || !i.balances) return false;
  if (i.fallback.phase === "sending") return true;
  if (i.fallback.phase === "sent") return false;
  return i.balances.usdc < lowFundsUsdc(i.coverCostUsdc);
}

/** Seconds until Predict's faucet is asked again after this refusal (its retry-after, bounded). */
export function faucetRetryDelaySecs(fund: FaucetAnswer | null): number {
  const asked = fund && !fund.funded ? fund.retryAfterSecs : undefined;
  const secs = typeof asked === "number" && Number.isFinite(asked) && asked > 0 ? asked : FAUCET_DEFAULT_RETRY_SECS;
  return Math.min(FAUCET_MAX_RETRY_SECS, Math.max(FAUCET_MIN_RETRY_SECS, Math.ceil(secs)));
}

/** The faucet refused for a rate limit: HTTP 429, or a refusal whose words say so. */
export function faucetRateLimited(fund: FaucetAnswer | null): boolean {
  if (!fund || fund.funded) return false;
  return fund.rateLimited === true || /429|rate.?limit|too many|already (claimed|funded)|once per|per hour|cooldown|try again/i.test(fund.reason);
}

// ---- a tap to trade, whatever the wallet's balance read is doing -------------------------------------------

/** What the funding taps need to know about the wallet on screen. */
export interface TapWallet {
  /** The wallet's address; null before it exists. */
  key: string | null;
  status: WalletStatus;
  /** Predict's faucet refused this wallet already (its own retry timer asks again). */
  refused: boolean;
}

/**
 * What a tap does right now:
 *   - "fund": the wallet's balance is known to be low ("unfunded"): ask (the wallet's `fund` reads again and
 *     asks Predict's faucet only if it is still low);
 *   - "read": the balance is not known yet (the first read is in flight, or every read so far was refused):
 *     join the read in flight or start one, and act on its result (`settledAction`);
 *   - "none": funded ("ready"), funding already, or refused by the faucet (its retry timer asks again).
 */
export function tapAction(w: TapWallet): "fund" | "read" | "none" {
  if (!w.key) return "none";
  if (w.status === "unfunded") return "fund";
  if (w.status === "loading" || (w.status === "error" && !w.refused)) return "read";
  return "none";
}

/**
 * A tap that waits on a read, once the wallet's status changes: "fund" when the read says low, "done" when it
 * says funded (no faucet is asked for a funded wallet) or a funding run or refusal took over, "wait" while the
 * balance is still not known (the page says "Balance unavailable"; the next good read acts on the tap).
 */
export function settledAction(w: TapWallet): "fund" | "done" | "wait" {
  if (w.status === "unfunded") return "fund";
  if (w.status === "loading" || (w.status === "error" && !w.refused)) return "wait";
  return "done";
}

/**
 * The visitor's taps to trade, for one page view. A tap is never dropped: one that arrives while the balance
 * is not known yet waits for the read and acts on it. One tap waits at a time per wallet: a second tap during
 * the wait joins it (the wallet's read joins the read in flight), so the faucet is asked once, not twice.
 * `io` is the wallet hook's own `refresh` (reads only, with backoff) and `fund` (reads, then asks if low).
 */
export function fundingTaps() {
  let waiting: string | null = null;
  return {
    /** The visitor tapped to trade. */
    tap(w: TapWallet, io: { refresh: () => Promise<unknown>; fund: () => Promise<unknown> }): void {
      const a = tapAction(w);
      if (a === "fund") {
        waiting = null;
        void io.fund();
      } else if (a === "read") {
        waiting = w.key;
        void io.refresh().catch(() => undefined);
      }
    },
    /** The wallet's status changed: act on a tap that waits for this wallet. */
    settle(w: TapWallet, io: { fund: () => Promise<unknown> }): void {
      if (waiting == null || waiting !== w.key) return;
      const a = settledAction(w);
      if (a === "wait") return;
      waiting = null;
      if (a === "fund") void io.fund();
    },
    /** A tap waits on a balance read for this wallet. */
    waits(key: string | null): boolean {
      return key != null && waiting === key;
    },
  };
}

export interface FundingNotice {
  kind: "faucet-limited" | "faucet-failed" | "fallback-sending" | "fallback-sent" | "fallback-refused";
  title: string;
  detail: string;
  /** Show the "Get test funds from Liqback" button. */
  offerFallback: boolean;
}

export interface FundingInput {
  rawStatus: WalletStatus;
  balances: Balances | null;
  rawError: string | null;
  /** Predict's faucet's last answer for this wallet. */
  lastFund: FaucetAnswer | null;
  /** The visitor has asked to trade (a tap), so funding may run. */
  wanted: boolean;
  /** Unix seconds when Predict's faucet is asked again, or null when no retry is due. */
  faucetRetryAt: number | null;
  fallback: FallbackState;
  /** Why the keeper's fee grant failed for a wallet with mUSDC but no SOL, if it did. */
  gasError: string | null;
  /** The keeper that sends fee grants and test funds is known to be offline. */
  keeperOffline: boolean;
  /** `fmtCst`-style clock for "asked again at …". */
  clock: (tsSecs: number) => string;
}

export interface FundingView {
  status: FundingStatus;
  /** One short line for the wallet pill, or null. */
  error: string | null;
  notice: FundingNotice | null;
}

export function fundingView(i: FundingInput): FundingView {
  const b = i.balances;
  const hasUsdc = Boolean(b && b.usdc > 0);
  const needsGas = Boolean(b && b.sol < GAS_LOW_SOL);
  const funded = hasUsdc && !needsGas;
  const settled = i.rawStatus === "ready" || i.rawStatus === "error" || i.rawStatus === "unfunded";

  if (i.rawStatus === "loading") return { status: "loading", error: null, notice: null };
  if (settled && funded) return { status: "ready", error: null, notice: null };
  if (i.rawStatus === "funding") return { status: "funding", error: null, notice: null };

  const faucetRefused = Boolean(i.lastFund && !i.lastFund.funded);
  // Liqback's own test funds are on the way, or have landed and the balance read has not caught up.
  if (i.fallback.phase === "sending") {
    return {
      status: "funding",
      error: null,
      notice: faucetRefused
        ? { kind: "fallback-sending", title: FAUCET_LIMITED_TITLE, detail: BACKUP_SENDING, offerFallback: false }
        : { kind: "fallback-sending", title: "Getting test funds from Liqback.", detail: `${TEST_FUNDS_USDC} test mUSDC and ${TEST_FUNDS_SOL} SOL for fees — one moment.`, offerFallback: false },
    };
  }
  if (i.fallback.phase === "sent" && !hasUsdc) {
    return {
      status: "funding",
      error: null,
      notice: { kind: "fallback-sent", title: "Test funds sent from Liqback.", detail: "Waiting for devnet to show them in the wallet…", offerFallback: false },
    };
  }

  // No balance read has succeeded (the devnet RPC refused them): the balance is unknown, not empty.
  if (i.rawStatus === "error" && !b && !faucetRefused) return { status: "unavailable", error: BALANCE_UNAVAILABLE_LINE, notice: null };

  // mUSDC but no SOL for fees: the keeper's fee grant (POST /api/cover/gas), once the visitor wants to trade.
  if (settled && hasUsdc && needsGas) {
    if (!i.wanted) return { status: "unfunded", error: null, notice: null };
    const stuck = i.gasError ?? (i.keeperOffline ? "It holds mUSDC but no devnet SOL for fees, and the keeper that sponsors fees is offline" : null);
    return { status: stuck ? "error" : "funding", error: stuck, notice: null };
  }

  if (i.rawStatus === "unfunded") return { status: "unfunded", error: null, notice: null };

  // rawStatus "error" (or "ready" with an empty wallet, which the kit never reports): why, and what to do.
  // A failed read on a wallet whose balances were read before, nobody has asked to fund yet: the next tap
  // reads and funds it.
  if (!faucetRefused && !i.wanted) return { status: "unfunded", error: null, notice: null };
  if (!faucetRefused || hasUsdc) {
    return { status: "error", error: i.rawError ? i.rawError.replace(/[.\s]+$/, "") : "Funding did not complete", notice: null };
  }
  const limited = faucetRateLimited(i.lastFund);
  const title = limited ? FAUCET_LIMITED_TITLE : `${faucetErrorCopy(i.lastFund && !i.lastFund.funded ? i.lastFund.reason : null)}.`;
  const retry = i.faucetRetryAt != null ? ` Predict's faucet is asked again at ${i.clock(i.faucetRetryAt)}.` : "";
  const canFallback = !i.keeperOffline && (i.fallback.phase === "idle" || (i.fallback.phase === "refused" && i.fallback.retryable));
  if (i.fallback.phase === "refused") {
    return {
      status: i.faucetRetryAt != null || canFallback ? "waiting" : "error",
      error: title.replace(/\.$/, ""),
      notice: { kind: "fallback-refused", title, detail: `${i.fallback.error ?? "Liqback could not send test funds."}${retry}`, offerFallback: canFallback },
    };
  }
  const offer = i.keeperOffline
    ? `Liqback's own test funds are sent by its keeper, which is offline right now.${retry}`
    : `Liqback can send ${TEST_FUNDS_USDC} test mUSDC and ${TEST_FUNDS_SOL} SOL for fees instead, one claim per wallet per 24 hours.${retry}`;
  return {
    status: i.faucetRetryAt != null || canFallback ? "waiting" : "error",
    error: title.replace(/\.$/, ""),
    notice: { kind: limited ? "faucet-limited" : "faucet-failed", title, detail: offer, offerFallback: canFallback },
  };
}

/** Finding 6: the cover card's one key while the wallet holds less than the cover costs. */
export const FUND_FIRST_LABEL = "Get test funds to activate";

/**
 * Finding 6: whether the cover card's key gets test funds first. Yes while the wallet holds less than the
 * cover costs (or is known to hold none), unless something is already under way or the card is held for
 * another reason (a position too small to cover, a circuit breaker, no keeper): those keys say their own thing.
 */
export function fundsFirst(s: { lowFunds: boolean; unfunded: boolean; busy: boolean; held: boolean }): boolean {
  return !s.busy && !s.held && (s.lowFunds || s.unfunded);
}

/**
 * Finding 6: why, said before any tap. "This wallet holds 0.00 mUSDC and this cover costs 19.03 mUSDC. Test
 * funds are free on devnet." With the balance not read yet: "This wallet has no test funds yet …".
 */
export function fundsFirstLine(heldUsdc: number | null | undefined, premiumUsdc: number): string {
  const held = typeof heldUsdc === "number" && Number.isFinite(heldUsdc) ? `This wallet holds ${Math.max(0, heldUsdc).toFixed(2)} mUSDC` : "This wallet has no test funds yet";
  return `${held} and this cover costs ${premiumUsdc.toFixed(2)} mUSDC. Test funds are free on devnet.`;
}
