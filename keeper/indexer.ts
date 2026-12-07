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
import { countedTraction, type TractionRules } from "./stats";
import { testWalletAddresses } from "./test-wallets";
import { testFundsWallet } from "./test-funds-wallet";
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

let family: { keeper: string; wallets: string[] } | null = null;

/**
 * The wallets derived from this keeper's key, computed once: the test family (see ./test-wallets) and
 * Airbag's test-funds wallet (see ./test-funds-wallet).
 */
function testFamily(): string[] {
  const kp = keeperEnv().keypair;
  if (!kp) return [];
  const id = kp.publicKey.toBase58();
  if (family?.keeper !== id) {
    family = { keeper: id, wallets: [...testWalletAddresses(kp.secretKey), testFundsWallet(kp.secretKey).publicKey.toBase58()] };
  }
  return family.wallets;
}

/**
 * Not users: the keeper itself, the wallets derived from its key (the smoke runs' test
 * wallets and the test-funds wallet), and whatever the operator lists in
 * TRACTION_EXCLUDE_WALLETS.
 */
export function notUsers(): string[] {
  const keeper = keeperPubkey()?.toBase58();
  return [...(keeper ? [keeper] : []), ...testFamily(), ...keeperEnv().tractionExclude];
}

/** What traction leaves out (R-TRACT-1, see ./stats): not-users, demo and unknown pools, over-insured wallets. */
export function tractionRules(): TractionRules {
  return { exclude: notUsers(), markets: loadStore().markets, maxPayoutUsdc: keeperEnv().maxPayoutUsdc };
}

export function traction(): Traction {
  const d = loadStore();
  return countedTraction(d.events, Object.keys(d.markets).length, tractionRules());
}
