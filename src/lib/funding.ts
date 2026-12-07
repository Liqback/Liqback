/**
 * What the wallet's funding state means to a visitor (pure, no I/O). FINAL_SWEEP B6 / handoff D1.
 *
 * The burner is funded lazily: a page view that never trades never asks Predict's faucet (P2-3).
 * When the faucet refuses a new wallet (it rate-limits per wallet and per IP), the page says so in
 * plain words and offers Airbag's own test funds (POST /api/cover/faucet, keeper/faucet.ts). A
 * wallet that is only waiting for the faucet's next try is "waiting", never a red error, and Activate
 * is never disabled for a funding reason without this notice and its button beside it.
 */
import type { Balances } from "./pmamm-kit/burner";
import type { FaucetAnswer, WalletStatus } from "./burner-wallet";
import { faucetErrorCopy } from "./engine/guards";

/**
 * "waiting": the faucet said not now and asks again later; Airbag's test funds are on offer meanwhile.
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
/** Test mUSDC Airbag's fallback sends (keeper/faucet.ts FAUCET_USDC). */
export const FALLBACK_USDC = 250;
export const FALLBACK_LABEL = "Get test funds from Airbag";
export const FAUCET_LIMITED_TITLE = "Test funds are rate-limited by Predict's faucet.";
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
  /** False when asking again cannot help (this wallet already had its grant, or the route is off). */
  retryable: boolean;
}
export const FALLBACK_IDLE: FallbackState = { phase: "idle", error: null, retryable: true };

/** The keeper route's answer as a fallback state. */
export function fallbackAnswer(httpStatus: number, body: unknown): FallbackState {
  const b = (body ?? {}) as { ok?: unknown; error?: unknown; retryAfter?: unknown };
  if (b.ok === true) return { phase: "sent", error: null, retryable: false };
  const error = typeof b.error === "string" && b.error.trim() ? b.error.trim() : `Airbag's test funds answered ${httpStatus}.`;
  // A refusal that names a wait, or a fault on the way (RPC, keeper restart), may work later; "already had
  // its grant" (429 with no wait), "already holds mUSDC" (409) and "off here" (403) will not.
  const retryable = typeof b.retryAfter === "number" || httpStatus >= 500;
  return { phase: "refused", error, retryable };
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

export interface FundingNotice {
  kind: "faucet-limited" | "faucet-failed" | "fallback-sending" | "fallback-sent" | "fallback-refused";
  title: string;
  detail: string;
  /** Show the "Get test funds from Airbag" button. */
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

  // Airbag's own test funds are on the way, or have landed and the balance read has not caught up.
  if (i.fallback.phase === "sending") {
    return {
      status: "funding",
      error: null,
      notice: { kind: "fallback-sending", title: "Sending test funds from Airbag…", detail: `${FALLBACK_USDC} test mUSDC and fee SOL from the keeper.`, offerFallback: false },
    };
  }
  if (i.fallback.phase === "sent" && !hasUsdc) {
    return {
      status: "funding",
      error: null,
      notice: { kind: "fallback-sent", title: "Test funds sent from Airbag.", detail: "Waiting for devnet to show them in the wallet…", offerFallback: false },
    };
  }

  const faucetRefused = Boolean(i.lastFund && !i.lastFund.funded);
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
      notice: { kind: "fallback-refused", title, detail: `${i.fallback.error ?? "Airbag could not send test funds."}${retry}`, offerFallback: canFallback },
    };
  }
  const offer = i.keeperOffline
    ? `Airbag's own test funds come from its keeper, which is offline right now.${retry}`
    : `Airbag can send ${FALLBACK_USDC} test mUSDC and fee SOL from its keeper instead, once per wallet.${retry}`;
  return {
    status: i.faucetRetryAt != null || canFallback ? "waiting" : "error",
    error: title.replace(/\.$/, ""),
    notice: { kind: limited ? "faucet-limited" : "faucet-failed", title, detail: offer, offerFallback: canFallback },
  };
}
