/**
 * POST /api/cover/quote, minus the HTTP: read the position from Phoenix on the server, run the margin
 * check (src/lib/risk/margin.ts) and sign a quote bound to the buyer, the pool and the payout
 * (./quote-token.ts). The keeper verifies it at POST /market before it hands out or opens a pool
 * for the sale (keeper/quote-check.ts).
 *
 * Only selectors and the payout asked for come from the page. The simulated preset (demo) has no
 * Phoenix account: it is exempt from the margin check, held to the per-cover cap, and its quote says
 * so (`exempt: "demo"`), which the page shows as a badge.
 *
 * A refusal that answers the question (no position, wrong side, too close to liquidation, over the
 * margin) is a 200 with `ok: false`, so the browser logs no failed request; Phoenix being busy is a
 * 429 with `retryAfter`, a missing secret a 503.
 */
import type { z } from "zod";
import { ANY_POSITION } from "@/config/any-position";
import { verifyDemoPayout, verifyMargin } from "../risk/margin";
import type { PositionsRead } from "./phoenix-positions";
import { quoteClaims, signQuote } from "./quote-token";
import type { coverQuoteSchema } from "./schemas";
import type { SignedQuoteResponse } from "../types";

export type CoverQuoteInput = z.infer<typeof coverQuoteSchema>;

export interface IssueDeps {
  readPositions: (authority: string) => Promise<PositionsRead>;
  /** KEEPER_PROXY_SECRET (the quote key is derived from it). */
  secret: string;
  /** Unix seconds. */
  now: number;
  /** The deployment's per-cover cap, when it is lower than the rule's $500. */
  maxPayoutUsdc?: number;
  /** The venue the position is read from, for the refusal words (default "Phoenix"). */
  venueName?: string;
}

export async function issueQuote(input: CoverQuoteInput, deps: IssueDeps): Promise<{ status: number; body: SignedQuoteResponse }> {
  if (!deps.secret) {
    return { status: 503, body: { ok: false, code: "unconfigured", error: "Signed quotes are not configured on this deployment, so cover cannot be sold here." } };
  }
  const refuse = (error: string) => ({ status: 200, body: { ok: false as const, code: "refused" as const, error } });
  const sign = (c: { payoutUsdc: number; capUsdc: number; collateralUsd: number | null; exempt: "demo" | "declared" | null }) => {
    const claims = quoteClaims(
      {
        buyer: input.buyer,
        authority: input.demo || input.declared ? null : (input.authority ?? null),
        venue: input.demo ? "phoenix" : (input.venue ?? "phoenix"),
        symbol: input.symbol,
        side: input.side,
        duration: input.duration,
        trigger: input.movePct ?? "liq",
        demo: input.demo,
        pool: input.pool ?? null,
        strike: input.strike,
        payoutRaw: Math.floor(c.payoutUsdc * 1_000_000),
        collateralUsd: c.collateralUsd,
        exempt: c.exempt,
      },
      deps.now,
    );
    return {
      status: 200,
      body: {
        ok: true as const,
        quote: signQuote(claims, deps.secret),
        payoutUsdc: claims.payoutRaw / 1_000_000,
        capUsdc: c.capUsdc,
        collateralUsd: c.collateralUsd,
        exempt: c.exempt,
        exp: claims.exp,
      },
    };
  };

  if (input.demo) {
    const d = verifyDemoPayout(input.payoutUsdc, deps.maxPayoutUsdc);
    if (!d.ok) return refuse(d.error);
    return sign({ payoutUsdc: d.payoutUsdc, capUsdc: d.capUsdc, collateralUsd: null, exempt: "demo" });
  }

  // Any position mode (src/config/any-position.ts): a position typed in, with no account to read. No margin
  // stands behind it, so the payout is held to the mode's own cap, below the per-cover one. The schema already
  // refuses `declared` while the mode is off; this is the second lock.
  if (input.declared) {
    if (!ANY_POSITION.ENABLED || input.authority != null || input.movePct != null) {
      return refuse("Cover for a typed-in position is not sold here.");
    }
    const d = verifyDemoPayout(input.payoutUsdc, Math.min(ANY_POSITION.MAX_PAYOUT_USDC, deps.maxPayoutUsdc ?? Infinity));
    if (!d.ok) return refuse(d.error);
    return sign({ payoutUsdc: d.payoutUsdc, capUsdc: d.capUsdc, collateralUsd: null, exempt: "declared" });
  }

  const read = await deps.readPositions(input.authority!);
  const venueName = deps.venueName ?? "Phoenix";
  if (!read.ok) {
    return read.busy
      ? { status: 429, body: { ok: false, code: "busy", error: `${venueName} is busy. Try again in a few seconds.`, retryAfter: read.retryAfterSecs ?? 5 } }
      : { status: 502, body: { ok: false, code: "error", error: `Could not read the position from ${venueName} right now.` } };
  }
  // R-GAME-1: the margin is checked against a fresh read (at most 5 s old), never a fallback copy.
  if (read.stale) {
    return { status: 429, body: { ok: false, code: "busy", error: `${venueName} did not answer just now, so the position cannot be checked. Try again in a few seconds.`, retryAfter: 5 } };
  }
  const m = verifyMargin({ positions: read.positions, symbol: input.symbol, side: input.side, payoutUsdc: input.payoutUsdc, maxPayoutUsdc: deps.maxPayoutUsdc, venueName });
  if (!m.ok) return refuse(m.error);
  return sign({ payoutUsdc: m.payoutUsdc, capUsdc: m.capUsdc, collateralUsd: m.collateralUsd, exempt: null });
}
