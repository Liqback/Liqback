"use client";

import { useCallback, useState } from "react";
import useSWR from "swr";
import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CU, mapAnchorError, type MarketAccount, type PmAmmClient } from "@pm-amm/sdk";
import { LP_LEVERS } from "../config/lp-levers";
import { exitTerms, holdLine } from "./engine/exit-fee";
import { useApp } from "./app-context";
import { sellBackErrorCopy } from "./engine/cover-value";
import { policyStatus } from "./engine/policy";
import { quoteExit } from "./engine/quote";
import { soldFor } from "./engine/sold-back";
import type { KeeperMarket, PolicyReceipt, PolicyStatus, TouchProof } from "./types";
import { singleFlight } from "./in-flight";
import { friendlyError } from "./use-cover";
import { reportTouch } from "./trigger/store";
import { useMarket } from "./use-market";

export type PolicyBusy = "claim" | "exit" | "sim" | null;

export interface PolicyView {
  status: PolicyStatus;
  market: KeeperMarket | null;
  touch: TouchProof | null;
  /** Seconds until endTs (0 once passed). */
  secondsLeft: number;
  payoutUsdc: number;
  premiumUsdc: number;
  /** True when this browser's burner is the wallet that bought the policy. */
  ownsWallet: boolean;
  busy: PolicyBusy;
  error: string | null;
  claim: () => Promise<boolean>;
  exit: () => Promise<boolean>;
  simulateWick: () => Promise<TouchProof | null>;
}

/**
 * LP lever 4 (EXIT_FEE): the sale back and its fee in one transaction, so neither lands without the other. The fee
 * goes to the pool's authority (the keeper's book, the LPs' side) and is taken from the guaranteed minimum the sale
 * pays, so the transfer never outruns what lands. The holder's YES, NO and mUSDC accounts are created if missing,
 * as the SDK's own swap does.
 */
async function sellWithFee(
  client: PmAmmClient,
  a: { market: PublicKey; account: MarketAccount; yesRaw: number; minOutRaw: number; feeRaw: number },
): Promise<string> {
  const owner = client.walletPubkey();
  const mint = a.account.collateralMint;
  const usdc = getAssociatedTokenAddressSync(mint, owner);
  const ataIxs = [a.account.yesMint, a.account.noMint, mint].map((m) =>
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(m, owner), owner, m),
  );
  const swap = await client.ix.swap({ signer: owner, market: a.market, direction: "yesToUsdc", amountIn: a.yesRaw, minOutput: a.minOutRaw, creatorAuthority: a.account.authority, collateralMint: mint });
  const book = getAssociatedTokenAddressSync(mint, a.account.authority, true);
  const fee = createTransferCheckedInstruction(usdc, mint, book, owner, a.feeRaw, 6);
  return client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ...ataIxs, swap, fee]);
}

export function usePolicy(policy: PolicyReceipt | null): PolicyView {
  const { burner, now, updatePolicy, refreshKeeper } = useApp();
  const [busy, setBusy] = useState<PolicyBusy>(null);
  const [error, setError] = useState<string | null>(null);
  // The keeper's own answer to a demo wick carries the touch it recorded. It is used at once, so the
  // payout locks on screen the moment the keeper has it, not at the next poll of its state.
  const [answered, setAnswered] = useState<{ market: string; touch: TouchProof } | null>(null);

  // The live list first; a policy on a pool too old for it asks the keeper for that pool by address,
  // so its touch proof and resolution signature do not vanish.
  const { market } = useMarket(policy?.market);
  const endTs = market?.endTs ?? policy?.endTs ?? 0;
  const touch = market?.touch ?? (policy && answered?.market === policy.market ? answered.touch : null);
  const client = burner.client;

  // Chain is the source of truth for resolution: if the keeper API is slow or
  // has forgotten an old pool, read the market account directly.
  const needChain = Boolean(policy && !policy.claimSig && !policy.exitSig && now > endTs + 6 && !market?.resolved);
  const { data: onChain } = useSWR(
    needChain && client && policy ? ["policy-chain", policy.market] : null,
    async () => {
      const m = await client!.fetchMarket(new PublicKey(policy!.market));
      return m ? { resolved: m.resolved, winningSide: m.winningSide } : null;
    },
    { refreshInterval: 8000, dedupingInterval: 4000 },
  );

  const effective: Pick<KeeperMarket, "touch" | "resolved" | "endTs"> | null = policy
    ? {
        endTs,
        touch,
        resolved:
          market?.resolved ??
          (onChain?.resolved ? { side: onChain.winningSide === 1 ? "yes" : "no", sig: null, ts: endTs } : null),
      }
    : null;
  const status: PolicyStatus = policy ? policyStatus(policy, effective, now) : "active";

  const pda = policy ? policy.market : null;
  const ownsWallet = Boolean(policy && burner.publicKey && burner.publicKey.toBase58() === policy.wallet);

  const claim = useCallback(async (): Promise<boolean> => {
    if (!policy || !client || !pda) return false;
    if (policy.claimSig) return true; // already claimed: never a second transaction
    setBusy("claim");
    setError(null);
    try {
      // One claim per policy, however many Claim buttons are tapped (the card and the list both have one).
      await singleFlight(`tx:claim:${policy.id}`, async () => {
        const sig = await client.send.claimWinnings(new PublicKey(pda));
        updatePolicy(policy.id, { claimSig: sig, proceedsRaw: policy.yesRaw });
      });
      void burner.refresh();
      refreshKeeper();
      return true;
    } catch (e) {
      setError(friendlyError(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [policy, client, pda, updatePolicy, burner, refreshKeeper]);

  const exit = useCallback(async (): Promise<boolean> => {
    if (!policy || !client || !pda) return false;
    if (policy.exitSig) return true;
    setBusy("exit");
    setError(null);
    try {
      await singleFlight(`tx:exit:${policy.id}`, async () => {
        const key = new PublicKey(pda);
        const account = await client.fetchMarket(key);
        if (!account) throw new Error("Cover pool not found.");
        const q = quoteExit(account, policy.yesRaw);
        // Finding 10: record what landed in the wallet, not the quote (the fill can be a few cents under it).
        const usdcAta = getAssociatedTokenAddressSync(account.collateralMint, new PublicKey(policy.wallet));
        const readUsdc = () =>
          burner.connection
            .getTokenAccountBalance(usdcAta, "confirmed")
            .then((b) => Number(b.value.amount))
            .catch(() => null);
        const beforeRaw = await readUsdc();
        // LP lever 4 (EXIT_FEE, off): the hold, and the early-exit fee to the pool's backers in the same transaction.
        const fee = LP_LEVERS.EXIT_FEE.ENABLED ? exitTerms({ boughtAt: policy.createdAt, now: Math.floor(Date.now() / 1000), valueRaw: q.minOutRaw }) : null;
        if (fee && fee.holdLeftSecs > 0) throw new Error(holdLine(fee.holdLeftSecs));
        const sig =
          fee && fee.feeRaw > 0
            ? await sellWithFee(client, { market: key, account, yesRaw: policy.yesRaw, minOutRaw: q.minOutRaw, feeRaw: fee.feeRaw })
            : await client.send.swap(key, "yesToUsdc", policy.yesRaw, q.minOutRaw);
        const afterRaw = await readUsdc();
        updatePolicy(policy.id, { exitSig: sig, proceedsRaw: soldFor({ beforeRaw, afterRaw, quoteRaw: q.outRaw, minOutRaw: q.minOutRaw }) });
      });
      void burner.refresh();
      refreshKeeper();
      return true;
    } catch (e) {
      // A pool pulled between the quote and the send refuses the sale with InsufficientLiquidity (6004).
      setError(sellBackErrorCopy(mapAnchorError(e)?.name) ?? friendlyError(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [policy, client, pda, updatePolicy, burner, refreshKeeper]);

  const simulateWick = useCallback(async (): Promise<TouchProof | null> => {
    if (!policy) return null;
    setBusy("sim");
    setError(null);
    try {
      const body = await singleFlight(`sim:${policy.market}`, async () => {
        const res = await fetch("/api/sim/wick", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // The wallet that bought: the keeper wicks only a pool nobody else holds cover in.
          body: JSON.stringify({ market: policy.market, wallet: policy.wallet }),
        });
        return (await res.json()) as { ok: boolean; proof?: TouchProof; error?: string };
      });
      if (!body.ok || !body.proof) {
        setError(body.error ?? "The wick simulator did not respond.");
        return null;
      }
      setAnswered({ market: policy.market, touch: body.proof });
      // The trigger moment hears it now too, not at the next keeper poll.
      reportTouch(policy.market, body.proof);
      updatePolicy(policy.id, { demoWickAt: Date.now() });
      refreshKeeper();
      return body.proof;
    } catch (e) {
      setError(friendlyError(e));
      return null;
    } finally {
      setBusy(null);
    }
  }, [policy, updatePolicy, refreshKeeper]);

  return {
    status,
    market,
    touch,
    secondsLeft: Math.max(0, endTs - now),
    payoutUsdc: policy ? policy.yesRaw / 1_000_000 : 0,
    premiumUsdc: policy ? policy.premiumRaw / 1_000_000 : 0,
    ownsWallet,
    busy,
    error,
    claim,
    exit,
    simulateWick,
  };
}
