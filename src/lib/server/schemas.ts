import { z } from "zod";

export const coverMarketSchema = z
  .object({
    symbol: z.enum(["SOL", "BTC", "ETH"]),
    side: z.enum(["long", "short"]),
    /** Omitted for accounts with no liquidation price (price-move cover only). */
    liqPrice: z.number().positive().finite().nullable().optional(),
    /** Price-move cover: barrier this many % from the live price. */
    movePct: z.number().min(0.25).max(20).optional(),
    duration: z.enum(["5m", "15m", "1h", "24h"]),
    demo: z.boolean().default(false),
    findOnly: z.boolean().optional(),
  })
  .refine((v) => v.liqPrice != null || v.movePct != null, { message: "liqPrice or movePct is required" });

export const simWickSchema = z.object({
  market: z.string().min(32).max(44),
});

export const gasSchema = z.object({
  wallet: z.string().min(32).max(44),
});
