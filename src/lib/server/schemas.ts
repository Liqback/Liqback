import { z } from "zod";
import { ANY_POSITION } from "@/config/any-position";
import { isSolanaAddress } from "../engine/guards";
import { MOVE_OPTIONS } from "../engine/strikes";
import { VENUES } from "../../config/venues";

/** Largest request body the API reads (bytes). Anything larger is refused with 413. */
export const MAX_BODY_BYTES = 4096;

/** A Solana address: 32 to 44 base58 characters. */
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

/** A Hyperliquid account: a 0x EVM address, read in lower case. */
const evmAddress = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((s) => s.toLowerCase());
/** A live position's account on its venue: base58 for Phoenix, 0x for Hyperliquid (matched to `venue` by `venueFits`). */
const account = z.union([address, evmAddress]);
/** The venue of a live position (absent: Phoenix). */
const venue = z.enum(["phoenix", "hyperliquid", "jupiter"]).optional();
/**
 * A Hyperliquid request only with VENUES.HYPERLIQUID_ENABLED on, and only with a 0x account; a Phoenix one only with a
 * base58 account (which can never start "0x": base58 has no 0). With the switch off this refuses every 0x account, as
 * the base58 rule did before.
 */
const venueFits = (v: { venue?: "phoenix" | "hyperliquid" | "jupiter"; authority?: string }): boolean =>
  v.venue === "hyperliquid"
    ? VENUES.HYPERLIQUID_ENABLED && (v.authority == null || v.authority.startsWith("0x"))
    : v.venue === "jupiter"
      ? // A Jupiter position's account is a Solana wallet, as Phoenix's.
        VENUES.JUPITER_ENABLED && (v.authority == null || !v.authority.startsWith("0x"))
      : v.authority == null || !v.authority.startsWith("0x");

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
    /** The Phoenix trader account of a live position: the keeper reads the position from Phoenix itself. A 0x account for Hyperliquid. */
    authority: account.optional(),
    venue,
    /**
     * A position the trader typed in (Any position mode, src/config/any-position.ts): no account to read, so the
     * keeper takes `liqPrice` as typed. Refused while the mode is off, and with `authority` or `demo`.
     */
    declared: z.literal(true).optional(),
    /** A sale: the wallet about to buy (bound into the signed quote, and checked against the keeper's per-wallet sale caps). */
    buyer: address.optional(),
    /** A sale: the signed quote from /api/cover/quote (src/lib/server/quote-token.ts). */
    quote: z.string().max(2048).optional(),
  })
  .refine((v) => v.liqPrice != null || v.movePct != null, { message: "liqPrice or movePct is required" })
  .refine(venueFits, { message: "venue and account do not match" })
  .refine((v) => !v.declared || declaredAllowed(v), { message: "a typed-in position is not covered here" });

/**
 * A typed-in position (`declared`) is taken only with Any position mode on, for liquidation cover on a live
 * pool, with no account: it is neither the simulated preset nor a Phoenix position. Its cover pays on Phoenix's
 * price, so it names no other venue (claude/multi-venue's `venue`).
 */
function declaredAllowed(v: { demo?: boolean; authority?: string; liqPrice?: number | null; movePct?: number; venue?: "phoenix" | "hyperliquid" | "jupiter" }): boolean {
  return ANY_POSITION.ENABLED && !v.demo && v.authority == null && v.liqPrice != null && v.movePct == null && (v.venue == null || v.venue === "phoenix");
}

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
    authority: account.optional(),
    venue,
    /** A position the trader typed in (Any position mode): no account, so no margin check; held to ANY_POSITION.MAX_PAYOUT_USDC. */
    declared: z.literal(true).optional(),
    /** The pool the page found (null: the keeper opens one at `strike`). */
    pool: address.nullable().optional(),
    strike: z.number().positive().finite(),
    payoutUsdc: z.number().positive().finite().max(1_000_000),
  })
  .refine((v) => v.demo || v.authority != null || v.declared === true, { message: "authority is required for a live position" })
  .refine(venueFits, { message: "venue and account do not match" })
  .refine((v) => !v.declared || (ANY_POSITION.ENABLED && !v.demo && v.authority == null && v.movePct == null && (v.venue == null || v.venue === "phoenix")), {
    message: "a typed-in position is not covered here",
  });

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
