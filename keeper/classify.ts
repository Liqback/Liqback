/**
 * Turning one parsed transaction on a cover pool into a feed event (pure).
 *
 * Classification reads only what the transaction did to its signer's token
 * balances, so it cannot be fooled by logs or memos:
 *
 *   buy          USDC out, YES in                    (swap usdcToYes: cover bought)
 *   sell         YES out, USDC in, before endTs      (swap yesToUsdc: cover sold back)
 *   claim        YES out, USDC in, at or after endTs (claimWinnings)
 *   lp-deposit   USDC out, nothing else              (depositLiquidity)
 *   lp-withdraw  YES and NO out together, USDC in    (redeemPair: an underwriter cashing out
 *                the YES+NO pairs that withdrawLiquidity handed back), or USDC in alone before endTs
 *
 * A pair redemption used to be read as "sell" because YES went down and USDC
 * came in. That put underwriter withdrawals in the feed as "sold cover",
 * counted them as trading volume, and drove a pool's "sold" figure negative.
 */
import type { ParsedTransactionWithMeta, TokenBalance } from "@solana/web3.js";
import type { PolicyEvent } from "../src/lib/types";

const EPS = 1e-6;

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
  m: { pda: string; endTs: number },
  mints: { yes: string; no: string; usdc: string },
): PolicyEvent | null {
  if (!tx.meta || tx.meta.err) return null;
  const payer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58();
  if (!payer) return null;
  const ts = tx.blockTime ?? Math.floor(Date.now() / 1000);
  const dYes = tokenDelta(tx, payer, mints.yes);
  const dNo = tokenDelta(tx, payer, mints.no);
  const dUsdc = tokenDelta(tx, payer, mints.usdc);
  const base = { sig, market: m.pda, wallet: payer, ts };
  const flat = (d: number) => Math.abs(d) <= EPS;

  // YES and NO burned together for USDC: an underwriter redeeming pairs, never a sale of cover.
  if (dYes < -EPS && dNo < -EPS && dUsdc > EPS) return { ...base, kind: "lp-withdraw", yes: 0, usdc: dUsdc };
  if (dYes > EPS && dUsdc < -EPS) return { ...base, kind: "buy", yes: dYes, usdc: -dUsdc };
  if (dYes < -EPS && flat(dNo) && dUsdc > EPS) {
    return { ...base, kind: ts >= m.endTs ? "claim" : "sell", yes: -dYes, usdc: dUsdc };
  }
  if (flat(dYes) && flat(dNo) && dUsdc < -EPS) return { ...base, kind: "lp-deposit", yes: 0, usdc: -dUsdc };
  if (flat(dYes) && flat(dNo) && dUsdc > EPS && ts < m.endTs) return { ...base, kind: "lp-withdraw", yes: 0, usdc: dUsdc };
  // Anything else (a NO-side trade, a withdrawal that only hands back tokens, a post-expiry residual claim)
  // is not cover activity and is left out, which can only under-count.
  return null;
}

/**
 * Events stored by a keeper from before the fix: a pre-expiry "sell" that paid
 * exactly $1.00 per YES was a pair redemption (the AMM never pays $1.00 less
 * no fee before expiry). Relabel in place; returns how many were changed.
 */
export function repairEvents(events: PolicyEvent[]): number {
  let fixed = 0;
  for (const e of events) {
    if (e.kind === "sell" && e.yes > 0 && Math.abs(e.yes - e.usdc) <= 1e-4) {
      e.kind = "lp-withdraw";
      e.yes = 0;
      fixed++;
    }
  }
  return fixed;
}
