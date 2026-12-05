import { z } from "zod";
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
    /** A sale: the wallet about to buy, for the keeper's per-wallet sale caps. (Its size is never read.) */
    buyer: address.optional(),
  })
  .refine((v) => v.liqPrice != null || v.movePct != null, { message: "liqPrice or movePct is required" });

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

export const gasSchema = z.object({
  wallet: address,
});
