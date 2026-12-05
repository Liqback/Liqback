/**
 * The book-wallet scan (./ledger): every transaction that touches the keeper's mUSDC token account is
 * read once, oldest first, and filed. Incremental like the indexer: a cursor (the newest signature
 * filed) lives in the ledger file, written atomically together with what was filed, so a restart can
 * neither skip nor double-count a transaction.
 *
 * Reading the token account (not the keeper's wallet address) keeps this cheap: resolves, touch memos
 * and fee grants never touch it. What does: seeds, pulls, residual and winnings claims, the creator
 * fee in every swap on a keeper pool, faucet top-ups, returned test funds, and the epoch memos (which
 * reference it, so a memo whose confirmation was lost is found again here).
 */
import type { ConfirmedSignatureInfo, ParsedTransactionWithMeta, PublicKey, TokenBalance } from "@solana/web3.js";
import type { TxFacts } from "./ledger";

const EPS = 1e-9;

/** The keeper's mUSDC change in `tx` (token balances of owner + mint, as ./classify reads them). */
function usdcDelta(tx: ParsedTransactionWithMeta, owner: string, mint: string): number {
  const total = (rows: TokenBalance[] | null | undefined) => {
    let t = 0;
    for (const r of rows ?? []) {
      if (r.owner === owner && r.mint === mint) t += Number(r.uiTokenAmount.uiAmountString ?? r.uiTokenAmount.uiAmount ?? 0);
    }
    return t;
  };
  return total(tx.meta?.postTokenBalances) - total(tx.meta?.preTokenBalances);
}

const keyOf = (k: PublicKey | string): string => (typeof k === "string" ? k : k.toBase58());

/** What one book-wallet transaction did, as the ledger files it (pure). */
export function txFacts(
  tx: ParsedTransactionWithMeta,
  sig: string,
  ctx: { keeper: string; usdcMint: string; programId: string; memo?: string | null },
): TxFacts {
  const keys = tx.transaction.message.accountKeys;
  const accountKeys = keys.map((k) => keyOf(k.pubkey));
  const keeperIdx = accountKeys.indexOf(ctx.keeper);
  const keeperSigned = keeperIdx >= 0 && Boolean(keys[keeperIdx]?.signer);
  const programs = new Set<string>();
  for (const ix of tx.transaction.message.instructions) programs.add(keyOf(ix.programId));
  for (const inner of tx.meta?.innerInstructions ?? []) for (const ix of inner.instructions) programs.add(keyOf(ix.programId));
  const logs = tx.meta?.logMessages ?? [];
  const pmAmm = programs.has(ctx.programId);
  const create = pmAmm && logs.some((l) => /Instruction: InitializeMarket\b/.test(l));
  // Rent: what the keeper (fee payer) spent beyond the fee. Only a transaction it paid for counts.
  let rentLamports = 0;
  if (keeperIdx === 0 && tx.meta) {
    const spent = (tx.meta.preBalances[0] ?? 0) - (tx.meta.postBalances[0] ?? 0) - (tx.meta.fee ?? 0);
    if (spent > 0) rentLamports = spent;
  }
  const d = usdcDelta(tx, ctx.keeper, ctx.usdcMint);
  return {
    sig,
    ts: tx.blockTime ?? 0,
    usdcDelta: Math.abs(d) < EPS ? 0 : d,
    keeperSigned,
    pmAmm,
    create,
    accountKeys,
    rentLamports,
    memo: ctx.memo ?? null,
  };
}

/**
 * New signatures on an address after `until`, oldest first. Pages back with `before` until it reaches
 * `until`. Signatures can only be paged backwards, so a backlog longer than `maxPages` pages is not
 * returned at all (filing past a gap would skip transactions): `complete: false` and nothing to file.
 */
export async function newSignatures(
  read: (opts: { until?: string; before?: string; limit: number }) => Promise<ConfirmedSignatureInfo[]>,
  until: string | null,
  opts: { pageSize?: number; maxPages?: number } = {},
): Promise<{ sigs: ConfirmedSignatureInfo[]; complete: boolean }> {
  const pageSize = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 100;
  const pages: ConfirmedSignatureInfo[][] = [];
  let before: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const page = await read({ until: until ?? undefined, before, limit: pageSize });
    pages.push(page);
    if (page.length < pageSize) return { sigs: pages.flat().reverse(), complete: true };
    before = page[page.length - 1].signature;
  }
  return { sigs: [], complete: false };
}
