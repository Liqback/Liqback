/**
 * Indexer: turns the transaction history of keeper-owned ABG: markets into a
 * policy feed and traction counts. Everything shown in the UI comes from here,
 * i.e. from chain. If nothing has happened, the counts are zero.
 */
import { PublicKey, type ParsedTransactionWithMeta, type TokenBalance } from "@solana/web3.js";
import type { PolicyEvent, Traction } from "../src/lib/types";
import { chain, keeperPubkey, withRpc } from "./chain";
import { keeperEnv } from "./env";
import { addEvents, loadStore, markDirty, type StoredMarket } from "./store";

const INDEX_EVERY_MS = 12_000;
const SIG_PAGE = 40;

function tokenDelta(tx: ParsedTransactionWithMeta, owner: string, mint: string): number {
  const sum = (rows: TokenBalance[] | null | undefined) => {
    let t = 0;
    for (const r of rows ?? []) {
      if (r.owner === owner && r.mint === mint) t += Number(r.uiTokenAmount.uiAmountString ?? r.uiTokenAmount.uiAmount ?? 0);
    }
    return t;
  };
  return sum(tx.meta?.postTokenBalances) - sum(tx.meta?.preTokenBalances);
}

export function classify(
  tx: ParsedTransactionWithMeta,
  sig: string,
  m: Pick<StoredMarket, "pda" | "endTs">,
  yesMint: string,
  usdcMint: string,
): PolicyEvent | null {
  if (!tx.meta || tx.meta.err) return null;
  const payer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
  if (!payer) return null;
  const ts = tx.blockTime ?? Math.floor(Date.now() / 1000);
  const dYes = tokenDelta(tx, payer, yesMint);
  const dUsdc = tokenDelta(tx, payer, usdcMint);
  const base = { sig, market: m.pda, wallet: payer, ts };
  const EPS = 1e-6;

  if (dYes > EPS && dUsdc < -EPS) return { ...base, kind: "buy", yes: dYes, usdc: -dUsdc };
  if (dYes < -EPS && dUsdc > EPS) {
    return { ...base, kind: ts >= m.endTs ? "claim" : "sell", yes: -dYes, usdc: dUsdc };
  }
  if (Math.abs(dYes) <= EPS && dUsdc < -EPS) return { ...base, kind: "lp-deposit", yes: 0, usdc: -dUsdc };
  if (Math.abs(dYes) <= EPS && dUsdc > EPS && ts < m.endTs) {
    return { ...base, kind: "lp-withdraw", yes: 0, usdc: dUsdc };
  }
  return null;
}

/** Index new transactions for one market (newest page only; cheap and incremental). */
export async function indexMarket(m: StoredMarket): Promise<number> {
  if (m.lastIndexMs && Date.now() - m.lastIndexMs < INDEX_EVERY_MS) return 0;
  m.lastIndexMs = Date.now();
  const pda = new PublicKey(m.pda);
  const { client } = chain();
  const yesMint = client.yesMint(pda).toBase58();
  const usdcMint = keeperEnv().usdcMint;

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
      const ev = classify(tx, s.signature, m, yesMint, usdcMint);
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
