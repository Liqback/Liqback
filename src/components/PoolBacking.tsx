"use client";

/**
 * Backing a cover pool with test money (EARN_POOL_BACKING, off): the intro above Earn's pool cards and the risk
 * view on each card. Every figure is the pool's real state from /api/safety, the same read as /safety; the one
 * estimate (your part, split by dollars deposited) says so. Rules: src/lib/yield/pool-backing.ts.
 */
import type { LpPositionAccount } from "@pm-amm/sdk";
import type { LedgerPool } from "@/lib/safety/ledger";
import { fmtUsd } from "@/lib/format";
import type { KeeperMarket, Regime } from "@/lib/types";
import {
  BACKING_BLOCK_TEXT,
  BACKING_MAX_PER_WALLET_POOL_USDC,
  backingBlock,
  backingRoom,
  outsideBacking,
  poolOutcomes,
  yourOutcome,
  type BackingBlock,
  type YourOutcome,
} from "@/lib/yield/pool-backing";

export const BACKING_TITLE = "Back a cover pool with test money";
export const BACKING_LOSE_LINE = "You can lose your deposit.";
export const FOLLOWED = "Followed the keeper out: withdrawn to wallet";

/** The wallet holds LP shares in the pool (a full withdraw leaves the account with none). */
export function lpSharesIn(lp: LpPositionAccount | null): boolean {
  if (!lp) return false;
  try {
    return BigInt(lp.shares.toString()) > 0n;
  } catch {
    return false;
  }
}

export interface BackingCard {
  block: BackingBlock | null;
  /** How much more this wallet may put in; null when the pool's deposits are unknown. */
  room: number | null;
  ledger: LedgerPool | null;
  /** What this wallet has in (0 when nothing). */
  mineUsd: number;
  pool: { ifTouchedUsd: number; ifNotUsd: number } | null;
  /** Your part from now: with the typed amount added when the pool is open to it, else what you have in. */
  you: YourOutcome | null;
  /** `you` includes the typed amount. */
  withDeposit: boolean;
}

export function backingFor(a: {
  market: KeeperMarket;
  regime: Regime | null | undefined;
  ledger: LedgerPool | null;
  lp: LpPositionAccount | null;
  amountUsd: number;
  /** The pool's YES price now, from its account on chain; null when not read. */
  price: number | null;
  now: number;
}): BackingCard {
  const mineUsd = lpSharesIn(a.lp) ? Number(a.lp!.collateralDeposited.toString()) / 1_000_000 : 0;
  const block = backingBlock({ market: a.market, regime: a.regime, ledger: a.ledger, mineUsd, now: a.now });
  const room = a.ledger ? backingRoom({ seedUsd: a.ledger.seedUsd, keeperSeedUsd: a.ledger.keeperSeedUsd, mineUsd }) : null;
  const withDeposit = block == null && a.amountUsd > 0;
  return {
    block,
    room,
    ledger: a.ledger,
    mineUsd,
    pool: poolOutcomes(a.ledger),
    you: yourOutcome({ ledger: a.ledger, price: a.price, mineUsd, depositUsd: withDeposit ? a.amountUsd : 0 }),
    withDeposit,
  };
}

/** A signed dollar figure: "+$6.68", "−$13.32", "$0.00". Losses read as clearly as gains. */
export function signedUsd(x: number): string {
  const r = Math.round(x * 100) / 100;
  if (r === 0) return fmtUsd(0);
  return `${r > 0 ? "+" : "−"}${fmtUsd(Math.abs(r))}`;
}

const tone = (x: number) => (Math.round(x * 100) === 0 ? "text-ink" : x > 0 ? "text-green" : "text-red");

/** Above the pool cards: what this is, in plain words, and how much outside money backs pools right now. */
export function BackingIntro({ ledger, read }: { ledger: LedgerPool[] | null; read: boolean }) {
  const outside = ledger ? outsideBacking(ledger.filter((p) => !p.demo)) : null;
  return (
    <div className="mb-5 rounded-[10px] border-[1.5px] border-ink bg-bone px-4 py-4 sm:px-5" data-part="backing-intro">
      <div className="flex flex-wrap items-center gap-2">
        <span className="badge badge-strong" data-part="backing-test-money">
          Test money · devnet mUSDC
        </span>
        <span className="badge badge-red badge-strong" data-part="backing-lose">
          {BACKING_LOSE_LINE}
        </span>
      </div>
      <p className="mt-3 max-w-[72ch] text-[14px] leading-relaxed text-ink-2">
        Your deposit sits in one pm-AMM cover pool next to the keeper&apos;s own. If the price touches the pool&apos;s trigger before it
        ends, the pool pays the cover it sold, and you pay your share. If it doesn&apos;t, you keep your share of the premiums. Live pools
        only, while the keeper is still in them, up to ${BACKING_MAX_PER_WALLET_POOL_USDC} per pool, and outside money in a pool never more
        than the keeper&apos;s own. You get no share of the 2% swap fee: it goes to the pm-AMM DAO and the pool&apos;s creator.
      </p>
      <p className="mt-2 max-w-[72ch] text-[14px] leading-relaxed text-ink-2" data-part="backing-follow">
        When the keeper takes its liquidity out (near the trigger, on a touch, in a safety pause), this page takes yours out too, but only
        while it is open. Closed, your deposit stays in and keeps selling cover at the pool&apos;s last price until you withdraw it.
      </p>
      <p className="mono mt-3 text-[12px] text-ink-2" data-part="backing-outside">
        {!read
          ? "Outside money in open live pools: reading…"
          : outside == null
            ? "Outside money in open live pools: unknown (a pool's deposits could not be read)"
            : `Outside money in open live pools: ${fmtUsd(outside.usd)} in ${outside.pools} ${outside.pools === 1 ? "pool" : "pools"}`}
      </p>
    </div>
  );
}

/** On one pool card: the pool's real result each way, your part of it, and why the pool is closed to you if it is. */
export function BackingView({ card, amountUsd }: { card: BackingCard; amountUsd: number }) {
  const l = card.ledger;
  // The worst case is all you have in; with nothing in, all a deposit you could still make here. A closed pool shows none.
  const worst = card.you ? card.you.worstUsd : !card.block && amountUsd > 0 ? -amountUsd : null;
  return (
    <div className="mt-4 rounded-[8px] border-[1.5px] border-ink px-3 py-3" data-part="backing-view">
      <div className="label">Pool now · read from devnet</div>
      {l && l.seedUsd != null && l.keeperSeedUsd != null ? (
        <p className="mono mt-1.5 text-[11.5px] leading-relaxed text-ink-2" data-part="backing-pool-now">
          LP deposits {fmtUsd(l.seedUsd)} (keeper {fmtUsd(l.keeperSeedUsd)}, others {fmtUsd(Math.max(0, l.seedUsd - l.keeperSeedUsd))}) · cover sold{" "}
          {l.owedUsd != null ? fmtUsd(l.owedUsd) : "—"} · in vault {l.backingUsd != null ? fmtUsd(l.backingUsd) : "—"}
        </p>
      ) : (
        <p className="mono mt-1.5 text-[11.5px] text-ink-3">not read yet</p>
      )}

      <table className="mono mt-3 w-full text-[12px]" data-part="backing-outcomes">
        <thead>
          <tr className="text-left text-ink-3">
            <th className="pb-1 font-normal">Settles</th>
            <th className="pb-1 pl-3 text-right font-normal">Pool</th>
            <th className="whitespace-nowrap pb-1 pl-3 text-right font-normal">
              You{" "}
              <span className="badge badge-muted !px-1.5 !py-0.5 !text-[9px]" data-part="backing-estimate">
                Estimate
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr data-part="backing-if-touched">
            <td className="py-0.5">Touched</td>
            <td className={`py-0.5 text-right font-bold ${card.pool ? tone(card.pool.ifTouchedUsd) : "text-ink-3"}`}>
              {card.pool ? signedUsd(card.pool.ifTouchedUsd) : "—"}
            </td>
            <td className={`py-0.5 text-right font-bold ${card.you ? tone(card.you.ifTouchedUsd) : "text-ink-3"}`}>
              {card.you ? signedUsd(card.you.ifTouchedUsd) : "—"}
            </td>
          </tr>
          <tr data-part="backing-if-not">
            <td className="py-0.5">Not touched</td>
            <td className={`py-0.5 text-right font-bold ${card.pool ? tone(card.pool.ifNotUsd) : "text-ink-3"}`}>
              {card.pool ? signedUsd(card.pool.ifNotUsd) : "—"}
            </td>
            <td className={`py-0.5 text-right font-bold ${card.you ? tone(card.you.ifNotUsd) : "text-ink-3"}`}>
              {card.you ? signedUsd(card.you.ifNotUsd) : "—"}
            </td>
          </tr>
          <tr data-part="backing-worst">
            <td className="py-0.5">Worst case</td>
            <td className="py-0.5 pl-3 text-right text-ink-3">all deposits</td>
            <td className={`py-0.5 text-right font-bold ${worst == null ? "text-ink-3" : "text-red"}`}>{worst == null ? "—" : signedUsd(worst)}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-3" data-part="backing-basis">
        {card.you
          ? `${card.withDeposit ? `With ${fmtUsd(card.you.inUsd - card.mineUsd)} added, you` : "You"} would hold ${(card.you.share * 100).toFixed(1)}% of the pool's value now. Your part is how that changes from now to settlement, at the pool's price: premiums taken in before you join are not yours. Cover sold after you join, or after the keeper leaves, can take your whole deposit.`
          : card.pool && (card.withDeposit || card.mineUsd > 0)
            ? "Your part shows once the pool's price is read from devnet. Cover sold after you join, or after the keeper leaves, can take your whole deposit."
            : "Type a deposit size to see your part. Cover sold after you join, or after the keeper leaves, can take your whole deposit."}
      </p>

      {card.block ? (
        <p className="mt-2 text-[12.5px] font-medium leading-snug text-ink" data-part="backing-block" data-block={card.block}>
          {BACKING_BLOCK_TEXT[card.block]}
        </p>
      ) : (
        card.room != null && (
          <p className={`mono mt-2 text-[11.5px] ${amountUsd > card.room ? "font-bold text-red" : "text-ink-2"}`} data-part="backing-room">
            {amountUsd > card.room ? "Over the cap: you" : "You"} can add up to {fmtUsd(card.room)} here (test-phase cap).
          </p>
        )
      )}
    </div>
  );
}
