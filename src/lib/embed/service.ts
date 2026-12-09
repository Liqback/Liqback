/**
 * The embed card's Phoenix read: the shared position reader (`readTraderPositions`, which keeps its
 * own 5 s answer), held 30 s per wallet on top, with one read in flight per wallet. A page that
 * shows the card to many visitors costs Phoenix at most one read per wallet per 30 seconds per
 * server, and the CDN keeps the card itself as long.
 */
import { EMBED } from "../../config/embed";
import { hasFreshRead, readTraderPositions, type PositionsRead } from "../server/phoenix-positions";

type Reader = (wallet: string) => Promise<PositionsRead>;

const MAX_WALLETS = 300;
const cache = new Map<string, { at: number; read: PositionsRead }>();
const inflight = new Map<string, Promise<PositionsRead>>();

/** Whether the card's read of `wallet` would be answered without asking Phoenix (held, or in flight). */
export function embedReadHeld(wallet: string, now: () => number = Date.now): boolean {
  const hit = cache.get(wallet);
  return Boolean((hit && now() - hit.at < EMBED.cacheSecs * 1000) || inflight.has(wallet) || hasFreshRead(wallet));
}

/** The wallet's open positions, at most `EMBED.cacheSecs` old. Never throws. */
export async function readEmbedPositions(wallet: string, opts: { read?: Reader; now?: () => number } = {}): Promise<PositionsRead> {
  const now = opts.now ?? Date.now;
  const hit = cache.get(wallet);
  if (hit && now() - hit.at < EMBED.cacheSecs * 1000) return hit.read;
  const running = inflight.get(wallet);
  if (running) return running;
  const p = (opts.read ?? readTraderPositions)(wallet)
    .then((read) => {
      // Only an answer is kept: a refusal is asked again on the next load.
      if (read.ok) {
        cache.set(wallet, { at: now(), read });
        if (cache.size > MAX_WALLETS) cache.delete(cache.keys().next().value as string);
      }
      return read;
    })
    .catch((): PositionsRead => ({ ok: false, busy: false }))
    .finally(() => inflight.delete(wallet));
  inflight.set(wallet, p);
  return p;
}

/** Tests only. */
export function resetEmbedCache(): void {
  cache.clear();
  inflight.clear();
}
