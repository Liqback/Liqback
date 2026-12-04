import { NextResponse } from "next/server";
import { getTicksTogether } from "@/lib/adapters/price";
import {
  fetchMarketsMeta,
  fetchTraderState,
  parseTraderState,
  PhoenixHttpError,
  type PhoenixMarketMeta,
} from "@/lib/adapters/phoenix";
import { isSolanaAddress } from "@/lib/engine/guards";
import { SYMBOLS, type PerpPosition } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

let metaCache: { at: number; data: PhoenixMarketMeta[] } | null = null;
const stateCache = new Map<string, { at: number; positions: PerpPosition[] }>();
const STALE_OK_MS = 120_000;
/** A first read that Phoenix asks to wait this long or less for is waited for, once, before answering. */
const RETRY_WAIT_MAX_SECS = 2;

async function marketsMeta(): Promise<PhoenixMarketMeta[]> {
  if (metaCache && Date.now() - metaCache.at < 10 * 60_000) return metaCache.data;
  try {
    const all = await fetchMarketsMeta(PHOENIX_URL);
    const data = all
      .filter((m) => (SYMBOLS as string[]).includes(m.symbol))
      .map((m) => ({ symbol: m.symbol, baseLotsDecimals: m.baseLotsDecimals, tickSize: m.tickSize }));
    metaCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    // Lot sizes do not change from one ten minutes to the next: a failed refresh must not fail the
    // read while the last answer is in hand.
    if (metaCache) return metaCache.data;
    throw e;
  }
}

/**
 * The trader's state. When there is nothing older to show and Phoenix says "slow down, a second or
 * two", wait that long and ask once more: the visitor waits a moment longer for their positions,
 * where they used to get a refusal to read.
 */
async function traderState(authority: string, haveOlder: boolean) {
  try {
    return await fetchTraderState(PHOENIX_URL, authority);
  } catch (e) {
    if (haveOlder || !(e instanceof PhoenixHttpError) || e.status !== 429) throw e;
    const wait = e.retryAfterSecs ?? 1;
    if (wait > RETRY_WAIT_MAX_SECS) throw e;
    await new Promise((r) => setTimeout(r, wait * 1000));
    return fetchTraderState(PHOENIX_URL, authority);
  }
}

/** GET /api/phoenix/position?authority=<mainnet pubkey> — public, read-only. */
export async function GET(req: Request) {
  const authority = new URL(req.url).searchParams.get("authority")?.trim() ?? "";
  if (!isSolanaAddress(authority)) {
    return NextResponse.json({ ok: false, error: "Enter a valid Solana wallet address." }, { status: 400 });
  }

  const hit = stateCache.get(authority);
  if (hit && Date.now() - hit.at < 5000) {
    return NextResponse.json({ ok: true, authority, positions: hit.positions, cached: true });
  }
  const usable = hit && Date.now() - hit.at < STALE_OK_MS ? hit : null;

  try {
    const [state, meta, ticks] = await Promise.all([
      traderState(authority, Boolean(usable)),
      marketsMeta(),
      // All three prices in one upstream request: Phoenix allows two to three a second in all.
      getTicksTogether(SYMBOLS),
    ]);
    const positions = parseTraderState(authority, state, meta, ticks);
    stateCache.set(authority, { at: Date.now(), positions });
    if (stateCache.size > 200) stateCache.delete(stateCache.keys().next().value as string);
    return NextResponse.json({ ok: true, authority, positions });
  } catch (e) {
    // A transient upstream failure must not blank a list the trader is looking at:
    // serve the last good read (at most two minutes old), marked stale.
    if (usable && !(e instanceof PhoenixHttpError && e.status === 404)) {
      return NextResponse.json({ ok: true, authority, positions: usable.positions, cached: true, stale: true });
    }
    if (e instanceof PhoenixHttpError) {
      if (e.status === 404) {
        return NextResponse.json({ ok: true, authority, positions: [], note: "No Phoenix trader account for this wallet." });
      }
      if (e.status === 429) {
        // `retrying`: the page asks again by itself; this is a wait, not a failure to act on.
        return NextResponse.json(
          {
            ok: false,
            authority,
            error: "Phoenix is busy. Reading again in a few seconds.",
            retrying: true,
            ...(e.retryAfterSecs ? { retryInSecs: e.retryAfterSecs } : {}),
          },
          { status: 429, headers: e.retryAfterSecs ? { "retry-after": String(e.retryAfterSecs) } : {} },
        );
      }
    }
    return NextResponse.json(
      { ok: false, authority, error: "Could not read Phoenix right now. Trying again in a few seconds.", retrying: true },
      { status: 502 },
    );
  }
}
