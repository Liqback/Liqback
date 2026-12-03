/**
 * Indexer: turns the transaction history of keeper-owned ABG: markets into a
 * policy feed and traction counts. Everything shown in the UI comes from here,
 * i.e. from chain. If nothing has happened, the counts are zero.
 */
import { PublicKey } from "@solana/web3.js";
import type { PolicyEvent, Traction } from "../src/lib/types";
import { chain, keeperPubkey, withRpc } from "./chain";
import { classify } from "./classify";
import { keeperEnv } from "./env";
import { addEvents, loadStore, markDirty, type StoredMarket } from "./store";

const INDEX_EVERY_MS = 12_000;
const SIG_PAGE = 40;

/** Index new transactions for one market (newest page only; cheap and incremental). */
export async function indexMarket(m: StoredMarket): Promise<number> {
  if (m.lastIndexMs && Date.now() - m.lastIndexMs < INDEX_EVERY_MS) return 0;
  m.lastIndexMs = Date.now();
  const pda = new PublicKey(m.pda);
  const { client } = chain();
  const mints = { yes: client.yesMint(pda).toBase58(), no: client.noMint(pda).toBase58(), usdc: keeperEnv().usdcMint };

  const sigs = await withRpc(({ connection }) =>
    connection.getSignaturesForAddress(pda, { limit: SIG_PAGE, until: m.indexedSig }),
  );
  const fresh = sigs.filter((s) => !s.err);
  if (sigs.length > 0) {
    m.indexedSig = sigs[0].signature;
    markDirty();
  }
  if (fresh.length === 0) return 0;

  const events: PolicyEvent[] = [];
  // Sequential on purpose: public devnet RPC rejects bursts.
  for (const s of fresh.reverse()) {
    try {
      const tx = await withRpc(({ connection }) =>
        connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 }),
      );
      if (!tx) continue;
      const ev = classify(tx, s.signature, m, mints);
      if (ev) events.push(ev);
    } catch {
      // skip; it will not be retried, which only under-counts
    }
  }
  addEvents(events);
  return events.length;
}

export function traction(): Traction {
  const d = loadStore();
  const keeper = keeperPubkey()?.toBase58();
  const buys = d.events.filter((e) => e.kind === "buy" && e.wallet !== keeper);
  const trades = d.events.filter((e) => (e.kind === "buy" || e.kind === "sell") && e.wallet !== keeper);
  return {
    wallets: new Set(buys.map((e) => e.wallet)).size,
    policies: buys.length,
    coverUsd: buys.reduce((t, e) => t + e.yes, 0),
    volumeUsd: trades.reduce((t, e) => t + e.usdc, 0),
    pools: Object.keys(d.markets).length,
  };
}
