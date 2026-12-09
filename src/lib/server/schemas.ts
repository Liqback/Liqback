import { z } from "zod";
import { isSolanaAddress } from "../engine/guards";
import { MOVE_OPTIONS } from "../engine/strikes";

/** Largest request body the API reads (bytes). Anything larger is refused with 413. */
export const MAX_BODY_BYTES = 4096;

/** A Solana address: 32 to 44 base58 characters. */
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

export const coverMarketSchema = z
  .object({
    symbol: z.enum(["SOL", "BTC", "ETH"]),
    side: z.enum(["long", "short"]),
    /**
     * The liquidation price the page shows. Used only to look up an existing pool: before the keeper
     * opens a pool for a live position it reads the position from Phoenix itself and uses Phoenix's
     * figure (see keeper/core.ts). Omitted for accounts with no liquidation price.
     */
    liqPrice: z.number().positive().finite().nullable().optional(),
    /** Price-move cover: barrier this many % from the live price, one of the offered triggers. */
    movePct: z
      .number()
      .refine((v) => (MOVE_OPTIONS as readonly number[]).includes(v), { message: "unsupported trigger" })
      .optional(),
    duration: z.enum(["5m", "15m", "1h", "24h"]),
    demo: z.boolean().default(false),
    findOnly: z.boolean().optional(),
    /** The Phoenix trader account of a live position: the keeper reads the position from Phoenix itself. */
    authority: address.optional(),
    /** A sale: the wallet about to buy (bound into the signed quote, and checked against the keeper's per-wallet sale caps). */
    buyer: address.optional(),
    /** A sale: the signed quote from /api/cover/quote (src/lib/server/quote-token.ts). */
    quote: z.string().max(2048).optional(),
  })
  .refine((v) => v.liqPrice != null || v.movePct != null, { message: "liqPrice or movePct is required" });

/**
 * POST /api/cover/quote: the server reads the position from Phoenix itself and signs a quote bound
 * to the buyer, the pool and the payout (SOLVENCY_ANTIGAMING_SPEC R-GAME-1/2, R-API-3). Only the
 * selectors and the payout asked for come from the page; no margin, liquidation price or size is read.
 */
export const coverQuoteSchema = z
  .object({
    buyer: address,
    symbol: z.enum(["SOL", "BTC", "ETH"]),
    side: z.enum(["long", "short"]),
    movePct: z
      .number()
      .refine((v) => (MOVE_OPTIONS as readonly number[]).includes(v), { message: "unsupported trigger" })
      .optional(),
    duration: z.enum(["5m", "15m", "1h", "24h"]),
    demo: z.boolean().default(false),
    authority: address.optional(),
    /** The pool the page found (null: the keeper opens one at `strike`). */
    pool: address.nullable().optional(),
    strike: z.number().positive().finite(),
    payoutUsdc: z.number().positive().finite().max(1_000_000),
  })
  .refine((v) => v.demo || v.authority != null, { message: "authority is required for a live position" });

export const simWickSchema = z.object({
  market: address,
  /** The burner asking: the wick fires only when nobody else holds YES in the pool. */
  wallet: address.optional(),
});

/** POST /api/admin/kill (KEEPER_ADMIN_TOKEN, from an ADMIN_IP_ALLOWLIST address). */
export const adminKillSchema = z.object({
  on: z.boolean(),
  reason: z.string().max(200).optional(),
});

/** POST /api/profile: a wallet's signed display name and colour (src/lib/profile). The keeper checks the signature again. */
export const profileSchema = z.object({
  wallet: address,
  name: z.string().max(64).nullable().optional(),
  colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
  issuedAt: z.number().int().positive(),
  /** 64 bytes, base58 (or base64). */
  signature: z.string().min(80).max(120),
});

/** POST /api/admin/profile: hide (or show again) a wallet's name and colour. The kill switch's gate. */
export const adminProfileSchema = z.object({
  wallet: address,
  hidden: z.boolean(),
});

export const gasSchema = z.object({
  wallet: address,
});

/**
 * GET /api/replay: the one wallet the read is about, from the query string. Nothing else in the query
 * is read: prices always come from Phoenix on the server.
 */
export const walletQuerySchema = z.object({
  wallet: z.string().trim().pipe(address.refine(isSolanaAddress, { message: "not a Solana address" })),
});

/** The wallet from a query string, or null when it is missing or not a Solana address. */
export function walletFromQuery(params: URLSearchParams): string | null {
  const parsed = walletQuerySchema.safeParse({ wallet: params.get("wallet") ?? "" });
  return parsed.success ? parsed.data.wallet : null;
}
