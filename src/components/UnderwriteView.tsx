"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { AccountLayout, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { LpPositionAccount, MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, simulateLpDeposit } from "@pm-amm/sdk/math";
import { useApp } from "@/lib/app-context";
import { DEVNET_USDC_MINT, EARN_YIELD_SUBTITLE, poolBackingOn, solscanTx } from "@/lib/config";
import { NO_DEMO_POOL, keeperCannotOpenPool } from "@/lib/engine/keeper-status";
import { DEMO_PRESET, liqPriceIsolated } from "@/lib/engine/liq";
import { lpClaimState, type LpClaimState } from "@/lib/engine/lp-claim";
import { poolClosedText } from "@/lib/engine/model-floor";
import { LP_OWNER_OFFSET, MAX_SCAN, listSettled, poolsToRead, returnedUsd, settledPools, unlistedPools, withUnlisted } from "@/lib/engine/lp-list";
import { fmtCountdown, fmtNum, fmtPct, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { fetchMarkets, marketState } from "@/lib/pmamm-kit/pm-amm-helpers";
import type { CoverMarketResponse, KeeperMarket, KeeperState } from "@/lib/types";
import { friendlyError } from "@/lib/use-cover";
import { fetchPool } from "@/lib/use-market";
import { AMOUNT_CHIPS, checkPoolAmount, directPoolMax, fmtAmountUsd, fmtSharePct, shownMessage } from "@/lib/yield/deposit-amount";
import { LP_FEE_SHARE } from "@/lib/yield/params";
import { depositRecheck, shouldFollowOut } from "@/lib/yield/pool-backing";
import type { SafetyReport } from "@/lib/safety/report";
import type { LedgerPool } from "@/lib/safety/ledger";
import { SAFETY_CACHE_SECS } from "@/config/safety";
import { AmountInput, AmountLine, EarnYieldPanel, useAmountField } from "./EarnYieldPanel";
import { FundingNotice } from "./FundingNotice";
import { BACKING_TITLE, BackingIntro, BackingView, FOLLOWED, backingFor, lpSharesIn, type BackingCard } from "./PoolBacking";
import { PolicyFeed } from "./PolicyFeed";
import { Card, Pills, TxLink } from "./ui";

/** /api/safety, as /safety reads it: the same figures on both pages (EARN_POOL_BACKING only). */
const safetyFetcher = async (url: string): Promise<SafetyReport> => {
  const r = await fetch(url, { cache: "no-store" });
  const body = (await r.json()) as SafetyReport | { ok: false };
  if (!r.ok || !body || body.ok !== true) throw new Error(`safety ${r.status}`);
  return body;
};

/** A quick amount under the pool deposit field; "none" when the field holds something else. */
type PoolChip = number | "max" | "none";
/** Max's rule, said on the chip: the balance less $1, in whole dollars (DECLUTTER_SPEC §8.5 keeps it). */
/** The page's headline, and its last words said in orange: the same treatment as the hero's "pays you." on Get Covered. */
export const EARN_HEADLINE = "Earn estimated yield covering degens.";
export const EARN_HEADLINE_ACCENT = "covering degens.";

const POOL_MAX_TITLE = "Your balance less $1, in whole dollars";
/**
 * Older pools are read again every 15 seconds while one of them is still open. Declared here, once:
 * SWR restarts its timer whenever this function changes identity, and an inline one never got there.
 */
const refreshWhileAnyOpen = (latest: (KeeperMarket | null)[] | undefined): number =>
  // Not answered yet counts as open: SWR asks for the interval before the first answer is in.
  latest === undefined || latest.some((m) => m && !m.resolved) ? 15_000 : 0;

const CLAIMED = "Residuals claimed";
const WITHDRAWN = "Withdrawn to wallet";

/** The receipt line under a pool: what happened, its transaction, and what came back to the wallet when that was read. */
interface Note {
  pda: string;
  kind: "ok" | "err";
  text: string;
  sig?: string;
  backUsd?: number | null;
}

type LpNs = {
  lpPosition: {
    fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]>;
    all(filters: { memcmp: { offset: number; bytes: string } }[]): Promise<{ publicKey: PublicKey; account: LpPositionAccount }[]>;
  };
};

interface PoolRow {
  market: KeeperMarket;
  account: MarketAccount | null;
  lp: LpPositionAccount | null;
  /** Winning-side tokens the wallet still holds from this pool (raw); null when not read. */
  winningRaw: bigint | null;
}

export function UnderwriteView() {
  const { keeper, burner, now, prices, refreshKeeper, funding } = useApp();
  // The deposit size as typed (DECLUTTER_SPEC §8.5): empty, nothing picked, until the visitor types or taps a quick amount.
  const field = useAmountField();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [opening, setOpening] = useState(false);
  const [allClaimed, setAllClaimed] = useState(false);
  const client = burner.client;
  const owner = burner.publicKey;
  const wallet = owner?.toBase58() ?? null;
  // EARN_POOL_BACKING (off): the pool section opens as its own step, with each pool's real state from /api/safety.
  const backing = poolBackingOn();
  const { data: safety, error: safetyError } = useSWR<SafetyReport>(backing ? "/api/safety" : null, safetyFetcher, {
    refreshInterval: SAFETY_CACHE_SECS * 1000,
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  const ledgerByPda = useMemo(() => new Map<string, LedgerPool>((safety?.pools ?? []).map((p) => [p.pda, p])), [safety]);

  // Pools this wallet has a position in. Found two ways: once per visit the chain is asked for every
  // LP position the wallet owns (one call, whatever the number of pools, however old), and every
  // position the regular read below comes across is remembered. Without it a pool left the screen
  // once eight newer ones existed, with the wallet's money still in it.
  const { data: scanned, mutate: mutateScanned } = useSWR(
    client && owner && keeper?.markets?.length ? ["lp-scan", wallet] : null,
    async () => {
      const ns = client!.program.account as unknown as LpNs;
      try {
        const all = await ns.lpPosition.all([{ memcmp: { offset: LP_OWNER_OFFSET, bytes: owner!.toBase58() } }]);
        return all.map((a) => a.account.market.toBase58());
      } catch {
        // An RPC that refuses program-wide searches: look through the settled pools the keeper lists instead.
        const pdas = settledPools(keeper?.markets ?? [], Math.floor(Date.now() / 1000), MAX_SCAN).map((m) => new PublicKey(m.pda));
        if (pdas.length === 0) return [];
        const lps = await ns.lpPosition.fetchMultiple(pdas.map((p) => client!.lpPosition(p, owner!)));
        return pdas.filter((_, i) => lps[i]).map((p) => p.toBase58());
      }
    },
    // Each visit to the page scans again (a cached answer from an earlier visit can predate a deposit).
    { revalidateOnFocus: false, revalidateIfStale: false, revalidateOnMount: true, dedupingInterval: 60_000 },
  );
  const [met, setMet] = useState<{ wallet: string | null; pdas: string[] }>({ wallet: null, pdas: [] });
  const mineSet = useMemo(
    () => new Set([...(scanned ?? []), ...(met.wallet === wallet ? met.pdas : [])]),
    [scanned, met, wallet],
  );

  // The keeper lists its newest 80 pools. One of the wallet's that is older than that is asked for
  // by address; a settled pool never changes, so once is enough.
  const unlisted = useMemo(
    () => unlistedPools(mineSet, new Set((keeper?.markets ?? []).map((m) => m.pda))),
    [mineSet, keeper?.markets],
  );
  const { data: older } = useSWR(
    unlisted.length > 0 ? ["lp-older", unlisted.join(",")] : null,
    () => Promise.all(unlisted.map((pda) => fetchPool(pda).catch(() => null))),
    {
      revalidateOnFocus: false,
      dedupingInterval: 60_000,
      keepPreviousData: true,
      refreshInterval: refreshWhileAnyOpen,
    },
  );
  const known = useMemo(() => withUnlisted(keeper?.markets ?? [], older ?? []), [keeper?.markets, older]);

  const pools = useMemo(
    () => poolsToRead(known, now, mineSet),
    // bucket `now` so the list (and the RPC key below) is stable between ticks
    [known, mineSet, Math.floor(now / 5)], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const key = pools.map((m) => m.pda).join(",");
  const { data, mutate } = useSWR(
    client && owner && key ? ["underwrite", key, owner.toBase58()] : null,
    async () => {
      const pdas = pools.map((m) => new PublicKey(m.pda));
      // Two batched RPC calls for the whole screen (public devnet RPC rate-limits hard).
      const accounts = await fetchMarkets(client!, pdas);
      const lps = await (client!.program.account as unknown as LpNs).lpPosition.fetchMultiple(
        pdas.map((p) => client!.lpPosition(p, owner!)),
      );
      // Settled pools the wallet underwrote: does it still hold winning tokens? One more batched call,
      // made only when there is such a pool. A failed read leaves "unknown", which keeps the claim key.
      const winning: (bigint | null)[] = pdas.map(() => null);
      const idx = pdas.map((_, i) => i).filter((i) => lps[i] && accounts[i]?.resolved);
      if (idx.length > 0) {
        try {
          const atas = idx.map((i) =>
            getAssociatedTokenAddressSync(accounts[i]!.winningSide === 1 ? client!.yesMint(pdas[i]) : client!.noMint(pdas[i]), owner!),
          );
          const infos = await burner.connection.getMultipleAccountsInfo(atas);
          idx.forEach((i, n) => {
            const info = infos[n];
            winning[i] = info ? AccountLayout.decode(info.data).amount : 0n;
          });
        } catch {
          // unknown stays unknown
        }
      }
      // Keyed by pool, not by position in the list: while a longer or reordered list is being read,
      // the previous answer stays on screen, and each pool must keep its own figures.
      const byPda: Record<string, Omit<PoolRow, "market">> = {};
      pdas.forEach((p, i) => {
        byPda[p.toBase58()] = { account: accounts[i] ?? null, lp: lps[i] ?? null, winningRaw: winning[i] };
      });
      return byPda;
    },
    { refreshInterval: 15_000, dedupingInterval: 5000, keepPreviousData: true },
  );

  // Remember every pool this wallet turns out to have a position in, so it is still read once it
  // has settled and newer pools have pushed it out of the first eight.
  useEffect(() => {
    if (!data || !wallet) return;
    const found = Object.keys(data).filter((pda) => data[pda].lp);
    setMet((prev) => {
      const base = prev.wallet === wallet ? prev.pdas : [];
      const next = found.filter((pda) => !base.includes(pda));
      return next.length === 0 && prev.wallet === wallet ? prev : { wallet, pdas: [...base, ...next] };
    });
  }, [data, wallet]);

  const rows: PoolRow[] = pools.map((market) => ({
    market,
    account: data?.[market.pda]?.account ?? null,
    lp: data?.[market.pda]?.lp ?? null,
    winningRaw: data?.[market.pda]?.winningRaw ?? null,
  }));
  const openRows = rows.filter((r) => !r.market.resolved && r.market.endTs > now);
  const mine = rows
    .filter((r) => r.lp && (r.market.resolved || r.market.endTs <= now))
    .sort((a, b) => b.market.endTs - a.market.endTs)
    .map((r) => {
      const claim = lpClaimState({ resolved: Boolean(r.market.resolved), pool: r.account, lp: r.lp, winningTokensRaw: r.winningRaw });
      // A row with a receipt on it stays where it is: the receipt is read before the row is filed away.
      return { ...r, claim, claimed: claim === "claimed" && note?.pda !== r.market.pda };
    });
  const settledList = listSettled(mine, allClaimed);
  // Pools this wallet backs directly with something still in them: counted on the Advanced summary.
  const yours = openRows.filter((r) => r.lp).length + mine.filter((r) => r.claim !== "claimed").length;

  // null until a balance read has succeeded: unknown, never shown as 0.
  const balance = burner.balances?.usdc ?? null;
  const { typed } = field;
  const amount = typed.kind === "number" ? typed.value : 0;
  // Max leaves $1 in the wallet, in whole dollars, as it has since v0.1. Deposit fees are paid in SOL and the SDK
  // moves exactly the amount, so the client needs no mUSDC reserve; the program's own floor is not in this repo.
  const max = directPoolMax(balance);
  const check = checkPoolAmount({ parsed: field.parsed, balanceUsdc: balance });
  const shown = shownMessage(check, field.touched);
  // A wallet waiting for its first funding is offered it on the line above the field: the field's line does not say it twice.
  const message = shown?.issue === "no-funds" && burner.status === "unfunded" ? null : shown;
  const chipOptions: { value: PoolChip; label: string; disabled?: boolean; title?: string }[] = [
    ...AMOUNT_CHIPS.map((c) => {
      const over = balance != null && c > balance;
      return { value: c as PoolChip, label: `$${c}`, disabled: over, title: over ? "More than your balance" : undefined };
    }),
    { value: "max", label: "Max", disabled: max == null || max <= 0, title: POOL_MAX_TITLE },
  ];
  const chipValue: PoolChip =
    typed.kind !== "number"
      ? "none"
      : max != null && max > 0 && typed.value === max
        ? "max"
        : (AMOUNT_CHIPS as readonly number[]).includes(typed.value)
          ? typed.value
          : "none";
  const onChip = (v: PoolChip) => {
    if (v === "max") {
      if (max != null && max > 0) field.fill(max);
    } else if (typeof v === "number") field.fill(v);
  };

  const run = useCallback(
    async (pda: string, label: string, fn: () => Promise<string>, opts: { measure?: boolean } = {}) => {
      setBusy(`${pda}:${label}`);
      setNote(null);
      // What the wallet holds, read straight from chain; null (not zero) when the read fails.
      const usdc = async (): Promise<number | null> =>
        owner
          ? burner.connection
              .getTokenAccountBalance(getAssociatedTokenAddressSync(new PublicKey(DEVNET_USDC_MINT), owner), "confirmed")
              .then((b) => Number(b.value.amount) / 1_000_000)
              .catch(() => null)
          : null;
      try {
        const before = opts.measure ? await usdc() : null;
        const sig = await fn();
        const backUsd = opts.measure ? returnedUsd(before, await usdc()) : null;
        setNote({ pda, kind: "ok", text: label, sig, backUsd });
        void burner.refresh();
        void mutate();
        refreshKeeper();
      } catch (e) {
        setNote({ pda, kind: "err", text: friendlyError(e) });
      } finally {
        setBusy(null);
      }
    },
    [burner, owner, mutate, refreshKeeper],
  );

  /**
   * EARN_POOL_BACKING: the deposit's own check, on state read now. The card's figures can be 15 s old, and a touch or
   * a keeper pull may land between them and the tap: the keeper's view (no CDN copy), the ledger, the wallet's LP
   * position and the pool account are read again and the rules and caps run on them (depositRecheck). A refusal
   * throws before anything is signed, and its words land on the card.
   */
  const recheckBacking = async (pda: string, amountUsd: number) => {
    const k = new PublicKey(pda);
    const [state, report, lp, accounts] = await Promise.all([
      fetch(`/api/keeper/state?deposit=${Date.now()}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<KeeperState>) : null))
        .catch(() => null),
      safetyFetcher("/api/safety").catch(() => null),
      client!.fetchLpPosition(k, owner!).then(
        (p) => p,
        () => undefined,
      ),
      fetchMarkets(client!, [k]).catch(() => null),
    ]);
    const market = state?.markets?.find((m) => m.pda === pda) ?? null;
    const account = accounts?.[0] ?? null;
    const refusal = depositRecheck({
      market,
      regime: market ? state?.risk?.[market.symbol]?.regime : null,
      ledger: report?.pools.find((p) => p.pda === pda) ?? null,
      mineUsd: lp === undefined ? null : lpSharesIn(lp) ? Number(lp!.collateralDeposited.toString()) / 1_000_000 : 0,
      chain: account ? { resolved: Boolean(account.resolved), endTs: account.endTs.toNumber() } : null,
      amountUsd,
      now: Math.floor(Date.now() / 1000),
    });
    if (refusal) throw new Error(refusal);
  };

  const deposit = (pda: string) =>
    run(pda, "Deposit confirmed", async () => {
      if (backing) await recheckBacking(pda, amount);
      const sig = await client!.send.depositLiquidity(new PublicKey(pda), amount);
      // The scan learns of the new position at once: once the pool settles and newer ones push it out of
      // the first eight, it is still read, on this visit and the next.
      void mutateScanned((prev) => (prev?.includes(pda) ? prev : [...(prev ?? []), pda]), { revalidate: false });
      return sig;
    });

  const withdraw = (pda: string, label: string = WITHDRAWN) =>
    run(pda, label, async () => {
      const k = new PublicKey(pda);
      const lp = await client!.fetchLpPosition(k, owner!);
      if (!lp) throw new Error("No liquidity position in this pool.");
      const sig = await client!.send.withdrawLiquidity(k, lp.shares);
      // Withdrawal returns YES + NO tokens; redeem complete pairs back to mUSDC.
      const bal = async (mint: PublicKey) =>
        burner.connection
          .getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner!))
          .then((b) => Number(b.value.amount))
          .catch(() => 0);
      const [yes, no] = await Promise.all([bal(client!.yesMint(k)), bal(client!.noMint(k))]);
      const pairs = Math.min(yes, no);
      if (pairs > 0) return client!.send.redeemPair(k, pairs);
      return sig;
    }, { measure: true });

  const settle = (pda: string) =>
    run(
      pda,
      CLAIMED,
      async () => {
        const k = new PublicKey(pda);
        let sig = "";
        try {
          sig = await client!.send.claimLpResiduals(k);
        } catch {
          // nothing left to release is fine; the winnings claim below still applies
        }
        return client!.send.claimWinnings(k).catch((e) => {
          if (sig) return sig;
          throw e;
        });
      },
      { measure: true },
    );

  // With backing on the section is a step of its own, not an Advanced fold: it starts open (the visitor can still fold it).
  useEffect(() => {
    if (!backing) return;
    const el = document.querySelector<HTMLDetailsElement>("details[data-part='direct-pools']");
    if (el) {
      el.open = true;
      el.dataset.backing = "on";
    }
  }, [backing]);
  // EARN_POOL_BACKING: follow the keeper out. When the keeper pulls its own liquidity from a pool this wallet backs
  // (or records a touch), the page withdraws the wallet's too, once per pool per visit. Only while the page is open:
  // the copy says so. A failed try leaves its error and the Withdraw key on the card.
  const followed = useRef(new Set<string>());
  useEffect(() => {
    if (!backing || busy !== null || burner.status !== "ready") return;
    const r = rows.find((x) => !followed.current.has(x.market.pda) && shouldFollowOut(x.market, lpSharesIn(x.lp), now));
    if (!r) return;
    followed.current.add(r.market.pda);
    void withdraw(r.market.pda, FOLLOWED);
  });

  const openDemoPool = async () => {
    const sol = prices.SOL;
    if (!sol) return;
    setOpening(true);
    setNote(null);
    try {
      const res = await fetch("/api/cover/market", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          symbol: "SOL",
          side: "long",
          liqPrice: Number(liqPriceIsolated("long", sol.mark, DEMO_PRESET.leverage).toFixed(4)),
          duration: "5m",
          demo: true,
        }),
      });
      const body = (await res.json()) as CoverMarketResponse;
      if (!body.ok) setNote({ pda: "", kind: "err", text: body.code === "underfunded" ? NO_DEMO_POOL : body.error });
      refreshKeeper();
    } catch (e) {
      setNote({ pda: "", kind: "err", text: friendlyError(e) });
    } finally {
      setOpening(false);
    }
  };

  const eventsByMarket = useMemo(() => {
    const map = new Map<string, { policies: number; outstanding: number }>();
    for (const e of keeper?.events ?? []) {
      if (e.wallet === keeper?.keeper) continue;
      const cur = map.get(e.market) ?? { policies: 0, outstanding: 0 };
      if (e.kind === "buy") {
        cur.policies += 1;
        cur.outstanding += e.yes;
      } else if (e.kind === "sell") cur.outstanding -= e.yes;
      map.set(e.market, cur);
    }
    // The feed is the newest events only, so a sale can appear without its purchase: never below zero.
    for (const v of map.values()) v.outstanding = Math.max(0, v.outstanding);
    return map;
  }, [keeper?.events, keeper?.keeper]);

  return (
    <div className="pb-4 pt-10 sm:pt-14">
      {/* No "Earn Yield" eyebrow: the header's nav already says where this is (DECLUTTER_SPEC §2.4 E1). */}
      <h1 className="font-display max-w-[18ch] text-[40px] font-bold leading-[1.02] tracking-[-0.02em] sm:text-[56px]">
        {EARN_HEADLINE.slice(0, -EARN_HEADLINE_ACCENT.length)}
        <span className="text-orange">{EARN_HEADLINE_ACCENT}</span>
      </h1>
      <p className="mt-5 max-w-[70ch] text-[19px] font-medium leading-snug text-ink sm:text-[21px]" data-part="page-subtitle">
        {EARN_YIELD_SUBTITLE}
      </p>

      <EarnYieldPanel />

      {/* YIELD_SPEC §2.6: the direct per-pool deposit bypasses the tranches and has the run problem, so it
          sits under a collapsed Advanced section. Its reads still run, so a wallet's positions are counted
          on the summary line and nothing it holds is out of sight. */}
      <details className="group mt-12 rounded-[12px] border-[1.5px] border-ink" data-part="direct-pools">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[10px] bg-card px-5 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
          <h2 className="font-display min-w-0 text-[17px] font-bold leading-snug sm:text-[20px]">
            {backing ? BACKING_TITLE : "Advanced: back one pool directly (no tranche, pro-rata)"}
          </h2>
          <span className="flex shrink-0 items-center gap-2">
            {yours > 0 && (
              <span className="badge badge-orange" data-part="direct-positions">
                {yours} yours
              </span>
            )}
            <ChevronDown size={20} className="transition-transform group-open:rotate-180" aria-hidden />
          </span>
        </summary>
        <div className="border-t-[1.5px] border-ink px-4 pb-6 pt-5 sm:px-6">
          {backing && <BackingIntro ledger={safety ? safety.pools : null} read={Boolean(safety) || Boolean(safetyError)} />}
          {!backing && (
          <p className="max-w-[72ch] text-[15px] leading-relaxed text-ink-2" data-part="direct-pool-copy">
            Fund one Predict pm-AMM cover pool yourself, pro-rata with everyone else in it: no Safe or Boost, no seniority and no
            withdrawal queue. Liquidity-release yield is an estimate — not swap-fee APR. Direct pool LPs get no creator-fee
            share: the pm-AMM swap fee goes to the protocol and the market creator, and the {Math.round(LP_FEE_SHARE * 100)}% of
            the creator fee set aside for LPs reaches only Safe and Boost, through the book. LP return here comes from pm-AMM
            liquidity release (dC<sub>t</sub>) and from premiums on pools that expire untouched. If a pool is touched, its
            collateral pays the policyholders.
          </p>
          )}

          <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <div className="mb-4" data-part="pool-amount-form">
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                  <div className="min-w-0 flex-1 basis-[13rem]">
                    <label htmlFor="pool-amount" className="label block">
                      Deposit size
                    </label>
                    <AmountInput id="pool-amount" part="pool" describedBy="pool-amount-hint" placeholder="e.g. 100" field={field} error={message?.tone === "error"} />
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="mono text-[12px] text-ink-2">
                      {balance != null
                        ? `wallet ${fmtNum(balance, 2)} mUSDC`
                        : burner.status === "unavailable"
                          ? "wallet balance unavailable"
                          : "wallet — mUSDC"}
                    </span>
                    <Pills label="Deposit size" options={chipOptions} value={chipValue} onChange={onChip} />
                  </div>
                </div>
                <AmountLine
                  id="pool-amount-hint"
                  message={message}
                  hint="Any amount above $0. Max keeps $1 in the wallet."
                  alert={field.submitted}
                  onUseMax={max != null && max > 0 ? () => field.fill(max) : undefined}
                />
              </div>
              {/* Funding is lazy (FINAL_SWEEP P2-3): a deposit needs test mUSDC, so the way to it sits here. */}
              {burner.status === "unfunded" && (
                <p className="mb-4 text-[13px] leading-snug text-ink-2" data-part="earn-unfunded">
                  This devnet wallet has no test mUSDC yet.{" "}
                  <button type="button" className="hit font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px]" onClick={funding.request}>
                    Get free test funds
                  </button>
                </p>
              )}
              <FundingNotice part="earn-funding" className="mb-4" />

              {openRows.length === 0 && backing ? (
                <Card className="p-6 sm:p-8">
                  <div className="px-3" data-part="backing-empty">
                    <h2 className="font-display text-[22px] font-bold">No open pools right now.</h2>
                    <p className="mt-2 max-w-[56ch] text-[14px] leading-relaxed text-ink-2">
                      Live cover pools open when a trader arms a position, and the keeper keeps 24-hour pools open when it can. Sandbox pools
                      are not offered here: their wick can be simulated. Check back in a few minutes.
                    </p>
                  </div>
                </Card>
              ) : openRows.length === 0 ? (
                <Card className="p-6 sm:p-8">
                  <div className="px-3">
                    <h2 className="font-display text-[22px] font-bold">No open pools right now.</h2>
                    <p className="mt-2 max-w-[56ch] text-[14px] leading-relaxed text-ink-2">
                      Cover pools open when a trader arms a position and close at expiry. Open the SOL sandbox pool to see both
                      sides of the market.
                    </p>
                    <button
                      type="button"
                      className="key key-primary mt-5 px-5 py-3 text-[14px]"
                      onClick={() => void openDemoPool()}
                      disabled={opening || !keeper?.configured || !prices.SOL || keeperCannotOpenPool(keeper)}
                    >
                      {opening ? "Opening pool…" : "Open the SOL sandbox pool"}
                    </button>
                    {!keeper?.configured && keeper && (
                      <p className="mt-3 text-[12.5px] text-ink-2">The keeper wallet is not configured on this deployment.</p>
                    )}
                    {keeper?.configured && keeperCannotOpenPool(keeper) && (
                      <p className="mt-3 text-[12.5px] text-ink-2" data-part="no-demo-pool">
                        {NO_DEMO_POOL}
                      </p>
                    )}
                    {note && note.pda === "" && <p className="mt-3 text-[13px] text-red">{note.text}</p>}
                  </div>
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {(backing ? [...openRows].sort((a, b) => Number(a.market.demo) - Number(b.market.demo)) : openRows).map((r) => {
                    const card = backing
                      ? backingFor({
                          market: r.market,
                          regime: keeper?.risk?.[r.market.symbol]?.regime,
                          ledger: ledgerByPda.get(r.market.pda) ?? null,
                          lp: r.lp,
                          amountUsd: amount,
                          price: r.account ? marketState(r.account, now).price : null,
                          now,
                        })
                      : null;
                    // With backing on, a deposit must also fit the pool's rules and caps (src/lib/yield/pool-backing.ts).
                    const fits = card == null || (card.block == null && card.room != null && amount <= card.room);
                    return (
                      <PoolCard
                        key={r.market.pda}
                        row={r}
                        now={now}
                        amount={amount}
                        amountTyped={typed.kind === "number"}
                        amountOk={check.ok && fits}
                        stats={eventsByMarket.get(r.market.pda) ?? { policies: 0, outstanding: 0 }}
                        busy={busy}
                        note={note?.pda === r.market.pda ? note : null}
                        ready={burner.status === "ready"}
                        backing={card}
                        onDeposit={() => void deposit(r.market.pda)}
                        onWithdraw={() => void withdraw(r.market.pda)}
                      />
                    );
                  })}
                </div>
              )}

              {mine.length > 0 && (
                <div className="mt-6">
                  <span className="label">Your settled pools</span>
                  <ul className="mt-3 flex flex-col gap-2">
                    {settledList.shown.map((r) => (
                      <SettledRow
                        key={r.market.pda}
                        row={r}
                        claim={r.claim}
                        note={note?.pda === r.market.pda ? note : null}
                        busy={busy}
                        onClaim={() => void settle(r.market.pda)}
                      />
                    ))}
                  </ul>
                  {(settledList.hidden > 0 || allClaimed) && (
                    <button
                      type="button"
                      className="mono mt-2 text-[11.5px] text-ink-2 underline underline-offset-2"
                      onClick={() => setAllClaimed((x) => !x)}
                    >
                      {allClaimed ? "Show fewer claimed pools" : `Show ${settledList.hidden} more claimed ${settledList.hidden === 1 ? "pool" : "pools"}`}
                    </button>
                  )}
                </div>
              )}
            </div>

            <aside className="lg:col-span-4">
              <Card className="p-5" crosshairs={false}>
                <PolicyFeed limit={3} />
              </Card>
              <Card className="mt-4 p-5" crosshairs={false}>
                <span className="label">Read before you underwrite</span>
                <ul className="mt-3 flex flex-col gap-2 text-[13px] leading-relaxed text-ink-2">
                  <li>· You are selling crash cover. A touched pool pays policyholders $1 per YES from pool collateral.</li>
                  <li data-part="pro-rata-risk">
                    · Near its trigger, or once touched, the keeper pulls its own liquidity from a pool. Yours stays in until you withdraw
                    it, so it keeps selling cover at the pool&apos;s last price and pays touched cover pro rata with the underwriters still
                    in. Leaving first moves that loss onto whoever stays.
                  </li>
                  <li>· Yield figures are model estimates from the pm-AMM curve, not a promise and not fee APR.</li>
                  <li>· Sandbox pools can be triggered by the labelled wick simulator. Expect them to pay out.</li>
                  <li>· Everything here is Solana devnet with test mUSDC.</li>
                </ul>
              </Card>
            </aside>
          </div>
        </div>
      </details>
    </div>
  );
}

/** What came back to the wallet, as measured on chain around the transaction. Nothing when it was not read. */
function Back({ note }: { note: Note }) {
  if (note.kind !== "ok" || note.backUsd == null) return null;
  return (
    <>
      {" · "}
      <span className="mono font-bold" data-part="returned">
        +{fmtUsd(note.backUsd)}
      </span>{" "}
      back
    </>
  );
}

/** One settled pool the wallet underwrote. Once nothing is left to take, the claim key goes: the row is a record, not a to-do. */
function SettledRow({
  row: r,
  claim,
  note,
  busy,
  onClaim,
}: {
  row: PoolRow;
  claim: LpClaimState;
  note: Note | null;
  busy: string | null;
  onClaim: () => void;
}) {
  // Right after a claim the chain read is a moment behind: the receipt stands in for it, unless the
  // wallet is seen to still hold winning tokens (the second half of the claim did not land).
  const justClaimed = note?.kind === "ok" && note.text === CLAIMED && !(r.winningRaw != null && r.winningRaw > 0n);
  const done = claim === "claimed" || justClaimed;
  return (
    <li className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        <div className="font-display text-[15px] font-bold">
          {r.market.symbol} {r.market.dir === "DN" ? "↓" : "↑"} {fmtPrice(r.market.symbol, r.market.strike)}
        </div>
        <div className="mono mt-0.5 text-[11.5px] text-ink-2">
          {r.market.resolved
            ? r.market.resolved.side === "yes"
              ? "resolved YES · touched · collateral paid policyholders"
              : "resolved NO · untouched · underwriters keep the premium"
            : "keeper is resolving…"}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {note && (
          <span className={`text-[12px] ${note.kind === "ok" ? "text-green" : "text-red"}`}>
            {note.text}
            <Back note={note} /> {note.sig && <TxLink href={solscanTx(note.sig)}>tx ↗</TxLink>}
          </span>
        )}
        {done ? (
          !note && <span className="badge badge-muted">Claimed</span>
        ) : (
          <button
            type="button"
            className="key key-outline px-4 py-2 text-[13px]"
            disabled={!r.market.resolved || busy !== null}
            onClick={onClaim}
          >
            {busy === `${r.market.pda}:${CLAIMED}` ? "Claiming…" : "Claim residuals"}
          </button>
        )}
      </div>
    </li>
  );
}

function PoolCard({
  row,
  now,
  amount,
  amountTyped,
  amountOk,
  stats,
  busy,
  note,
  ready,
  backing,
  onDeposit,
  onWithdraw,
}: {
  row: PoolRow;
  now: number;
  /** The deposit size as typed; 0 while the field is empty or not a number. */
  amount: number;
  /** The field holds a number. */
  amountTyped: boolean;
  /** The field's checks pass (more than $0, no more than a balance that has been read). */
  amountOk: boolean;
  stats: { policies: number; outstanding: number };
  busy: string | null;
  note: Note | null;
  ready: boolean;
  /** EARN_POOL_BACKING on: the pool's rules and risk view; null with it off (the card as it was). */
  backing: BackingCard | null;
  onDeposit: () => void;
  onWithdraw: () => void;
}) {
  const { market: m, account, lp } = row;
  const left = Math.max(0, m.endTs - now);
  const s = account ? marketState(account, now) : null;

  const est = useMemo(() => {
    // With backing on there is no modelled yield on the card: the pool's real premiums and results stand instead.
    if (backing || !account || !s || s.lEff <= 0 || amount <= 0) return null;
    const sim = simulateLpDeposit(
      amount * 1_000_000,
      Math.min(0.9999, Math.max(0.0001, s.price)),
      s.lEff,
      Math.max(1, i80f48ToNumber(account.totalLpShares)),
      s.secondsLeft,
      i80f48ToNumber(account.lZero),
    );
    // estDailyYield is a per-day rate; for a pool shorter than a day, show what
    // the remaining window can actually release.
    const days = Math.min(1, s.secondsLeft / 86_400);
    return { usd: (sim.estDailyYield * days) / 1_000_000, sharePct: sim.poolSharePct, daily: s.secondsLeft >= 86_400 };
    // re-estimate every ~5 s, not every render
  }, [account, amount, Math.floor(now / 5)]); // eslint-disable-line react-hooks/exhaustive-deps

  const depth = s ? s.x / 1_000_000 : null;
  const util = depth != null && stats.outstanding + depth > 0 ? stats.outstanding / (stats.outstanding + depth) : 0;
  const deposited = lp ? Number(lp.collateralDeposited.toString()) / 1_000_000 : 0;
  const tooLate = left < 45;
  // The keeper has recorded a touch: the pool resolves YES at expiry whatever the AMM still quotes.
  const touched = Boolean(m.touch);
  // The keeper pulled its liquidity before any touch (halt zone, crisis): the pool sells only from other underwriters' liquidity.
  const closed = Boolean(m.pull) && !touched;
  const isBusy = (label: string) => busy === `${m.pda}:${label}`;

  return (
    <Card className="flex flex-col p-5" crosshairs={false}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-[19px] font-bold leading-none">
              {m.symbol} {m.dir === "DN" ? "crash" : "squeeze"} cover
            </h3>
            {m.demo ? <span className="badge">Sandbox pool</span> : <span className="badge badge-green">Live prices</span>}
            {touched && <span className="badge badge-orange">Touched</span>}
            {closed && <span className="badge badge-orange">Closed</span>}
          </div>
          <p className="mono mt-1.5 text-[11.5px] text-ink-2">
            {touched
              ? `barrier ${fmtPrice(m.symbol, m.strike)} touched · pays out in ${fmtCountdown(left)}`
              : `touches ${fmtPrice(m.symbol, m.strike)} · closes in ${fmtCountdown(left)}`}
          </p>
        </div>
        <Link href={`/cover/${m.pda}`} className="mono shrink-0 whitespace-nowrap text-[11px] text-ink-3 underline underline-offset-2">
          {shortAddr(m.pda)}
        </Link>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3">
        {backing ? (
          // No modelled yield with backing on: the premiums the pool has really taken in, from its vault.
          <div>
            <dt className="label">Premiums in</dt>
            <dd className="mono mt-1 text-[20px] font-bold leading-none text-ink" data-part="backing-premiums">
              {backing.ledger?.premiumsUsd != null ? fmtUsd(backing.ledger.premiumsUsd) : "—"}
            </dd>
            <dd className="mono mt-1 text-[10.5px] text-ink-3">vault less LP deposits</dd>
          </div>
        ) : (
        <div>
          <dt className="label flex items-center gap-1.5">
            Est. yield <span className="badge badge-muted !px-1.5 !py-0.5 !text-[9px]">Estimate</span>
          </dt>
          {touched || closed ? (
            <>
              <dd className="mono mt-1 text-[20px] font-bold leading-none text-ink-3">—</dd>
              <dd className="mono mt-1 text-[10.5px] text-ink-3">{touched ? "touched · no estimate" : "closed · no estimate"}</dd>
            </>
          ) : (
            <>
              <dd className="mono mt-1 text-[20px] font-bold leading-none text-green">{est ? fmtUsd(est.usd) : "—"}</dd>
              <dd className="mono mt-1 text-[10.5px] text-ink-3">
                {est ? `on ${fmtAmountUsd(amount)} · ${est.daily ? "next 24h" : "this window"}` : "enter a deposit size"}
              </dd>
            </>
          )}
        </div>
        )}
        <div>
          <dt className="label">Touch price</dt>
          <dd className="mono mt-1 text-[20px] font-bold leading-none text-ink">{s ? fmtPct(s.price * 100, 1) : "—"}</dd>
          <dd className="mono mt-1 text-[10.5px] text-ink-3">{touched ? "pool quote · already touched" : "market-implied odds"}</dd>
        </div>
        <div>
          <dt className="label">Active policies</dt>
          <dd className="mono mt-1 text-[15px] font-medium">{stats.policies}</dd>
        </div>
        <div>
          <dt className="label">Your deposit</dt>
          <dd className="mono mt-1 text-[15px] font-medium">{lp ? fmtUsd(deposited) : "—"}</dd>
        </div>
      </dl>

      <div className="mt-4">
        <div className="flex items-center justify-between">
          <span className="label">Utilization</span>
          <span className="mono text-[11px] text-ink-2">
            {fmtUsd(stats.outstanding, 0)} sold · {depth != null ? fmtUsd(depth, 0) : "—"} depth
          </span>
        </div>
        <div className="mt-1.5 h-3 overflow-hidden rounded-full border-[1.5px] border-ink bg-bone" role="img" aria-label={`Utilization ${Math.round(util * 100)} percent`}>
          <div className="h-full bg-orange" style={{ width: `${Math.min(100, Math.max(0, util * 100))}%` }} />
        </div>
      </div>

      {backing && <BackingView card={backing} amountUsd={amount} />}

      <div className="mt-auto pt-5">
        {est && !touched && !closed && (
          <p className="mono mb-2 text-[11.5px] text-ink-2" data-part="pool-share">
            Your share of this pool: {fmtSharePct(est.sharePct)}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className="key key-primary flex-1 py-3 text-[14px]"
            onClick={onDeposit}
            disabled={!ready || busy !== null || tooLate || !amountOk || amount <= 0}
          >
            {isBusy("Deposit confirmed") ? "Depositing…" : amountTyped ? `Deposit ${fmtAmountUsd(amount)} USDC` : "Enter an amount"}
          </button>
          <button type="button" className="key key-outline px-4 py-3 text-[14px]" onClick={onWithdraw} disabled={!lp || busy !== null || left <= 0}>
            {isBusy("Withdrawn to wallet") || isBusy(FOLLOWED) ? "…" : "Withdraw"}
          </button>
        </div>
      </div>
      {touched && (
        <p className="mt-2 text-[12.5px] leading-snug text-ink-2">
          This pool&apos;s barrier has been touched{m.touch?.simulated ? " (simulated wick)" : ""}. It resolves YES at expiry and its collateral pays the
          policyholders, so the yield estimate no longer applies to a deposit made now.
        </p>
      )}
      {closed && (
        <p className="mt-2 text-[12.5px] leading-snug text-ink-2" data-part="pool-closed">
          {poolClosedText(m)}
        </p>
      )}
      {tooLate && <p className="mono mt-2 text-[10.5px] text-ink-3">Closing — too late to deposit.</p>}
      {note && (
        <p className={`mt-2 text-[12.5px] ${note.kind === "ok" ? "text-green" : "text-red"}`}>
          {note.text}
          <Back note={note} /> {note.sig && <TxLink href={solscanTx(note.sig)}>tx ↗</TxLink>}
        </p>
      )}
    </Card>
  );
}
