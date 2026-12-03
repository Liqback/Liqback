import { z } from "zod";

export const coverMarketSchema = z.object({
  symbol: z.enum(["SOL", "BTC", "ETH"]),
  side: z.enum(["long", "short"]),
  liqPrice: z.number().positive().finite(),
  duration: z.enum(["5m", "15m", "1h", "24h"]),
  demo: z.boolean().default(false),
  findOnly: z.boolean().optional(),
});

export const simWickSchema = z.object({
  market: z.string().min(32).max(44),
});

export const gasSchema = z.object({
  wallet: z.string().min(32).max(44),
});
