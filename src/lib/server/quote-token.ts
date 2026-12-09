/**
 * Signed cover quotes (SOLVENCY_ANTIGAMING_SPEC R-API-3). Server-only: node:crypto.
 *
 *   token = base64url(JSON claims) + "." + base64url(HMAC-SHA256(key, base64url(JSON claims)))
 *   key   = HMAC-SHA256(KEEPER_PROXY_SECRET, QUOTE_KEY_LABEL)
 *
 * The site (`/api/cover/quote`) signs once it has read the position from Phoenix itself; the keeper
 * (POST /market) verifies before it hands out or opens a pool for a sale. Both already share
 * KEEPER_PROXY_SECRET; the label keeps the quote key apart from the raw secret the proxy header
 * carries, so neither use can stand in for the other. No new env var.
 *
 * A quote is bound to the buying wallet, the pool (its address when it exists, and its strike) and
 * the payout, and it is good for QUOTE_TTL_SECS. Comparisons are constant-time.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { RISK } from "../risk/config";
import type { DurationPreset, PoolVenueId, Side, Sym } from "../types";

/** Domain-separation label for the quote key. */
export const QUOTE_KEY_LABEL = "airbag/cover-quote/v1";

export interface QuoteClaims {
  v: 1;
  /** The wallet that buys the cover. */
  buyer: string;
  /** The trader account read for the margin check; null for the simulated preset. */
  authority: string | null;
  /**
   * The venue that account was read on, and whose price the pool settles on (security review L1). Absent in a quote
   * signed before the field existed: that is a Phoenix quote.
   */
  venue?: PoolVenueId;
  symbol: Sym;
  side: Side;
  duration: DurationPreset;
  /** "liq" for liquidation cover, else the price-move trigger in %. */
  trigger: "liq" | number;
  demo: boolean;
  /** The pool's address when it already exists, else null (the keeper opens it at `strike`). */
  pool: string | null;
  strike: number;
  /** The most YES the buyer may take, raw 6dp ($1 per YES). */
  payoutRaw: number;
  /** The verified Phoenix margin the payout was checked against (USD); null when exempt. */
  collateralUsd: number | null;
  /**
   * Why the margin check did not apply: the simulated preset and its sandbox pools ("demo"), or a position the
   * trader typed in (Any position mode, src/config/any-position.ts: "declared", with no account and a lower cap).
   */
  exempt: "demo" | "declared" | null;
  /** Unix seconds. */
  iat: number;
  exp: number;
}

const b64u = (b: Buffer): string => b.toString("base64url");

/** The quote key: never the raw shared secret. */
export function quoteKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(QUOTE_KEY_LABEL).digest();
}

const mac = (secret: string, body: string): Buffer => createHmac("sha256", quoteKey(secret)).update(body).digest();

export function signQuote(claims: QuoteClaims, secret: string): string {
  if (!secret) throw new Error("no quote secret");
  const body = b64u(Buffer.from(JSON.stringify(claims), "utf8"));
  return `${body}.${b64u(mac(secret, body))}`;
}

/** New claims good for QUOTE_TTL_SECS from `now` (unix seconds). */
export function quoteClaims(c: Omit<QuoteClaims, "v" | "iat" | "exp">, now: number): QuoteClaims {
  return { v: 1, ...c, iat: now, exp: now + RISK.QUOTE_TTL_SECS };
}

export type QuoteCheck =
  | { ok: true; claims: QuoteClaims }
  | { ok: false; code: "missing" | "malformed" | "signature" | "expired"; error: string };

const AGAIN = "Tap again for a fresh quote.";

/** Verify a token: shape, signature (constant-time), and expiry at `now` (unix seconds). */
export function verifyQuote(token: unknown, secret: string, now: number): QuoteCheck {
  if (typeof token !== "string" || token.length === 0) return { ok: false, code: "missing", error: `This sale has no signed quote. ${AGAIN}` };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1] || token.length > 2048) {
    return { ok: false, code: "malformed", error: `The quote could not be read. ${AGAIN}` };
  }
  const [body, sig] = parts;
  if (!secret) return { ok: false, code: "signature", error: `The quote could not be checked on this deployment. ${AGAIN}` };
  const want = mac(secret, body);
  let got: Buffer;
  try {
    got = Buffer.from(sig, "base64url");
  } catch {
    return { ok: false, code: "malformed", error: `The quote could not be read. ${AGAIN}` };
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return { ok: false, code: "signature", error: `The quote did not check out (it was changed or not issued here). ${AGAIN}` };
  }
  let claims: QuoteClaims;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as QuoteClaims;
  } catch {
    return { ok: false, code: "malformed", error: `The quote could not be read. ${AGAIN}` };
  }
  if (claims?.v !== 1 || !Number.isFinite(claims.exp) || !Number.isFinite(claims.payoutRaw)) {
    return { ok: false, code: "malformed", error: `The quote could not be read. ${AGAIN}` };
  }
  if (now > claims.exp) return { ok: false, code: "expired", error: `The quote expired (quotes last ${RISK.QUOTE_TTL_SECS} s). ${AGAIN}` };
  return { ok: true, claims };
}
