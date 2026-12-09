"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { PublicStats, StatList } from "@keeper/stats";
import { useApp } from "@/lib/app-context";
import { config, solscanAccount, solscanTx } from "@/lib/config";
import { fmtAgo, fmtNum, fmtUsd, shortAddr } from "@/lib/format";
import { useStats } from "@/lib/use-stats";
import { ActivitySplit } from "./ActivitySplit";
import { DemoTag, poolLabel, ProofLinks, proofFigures } from "./ProofStrip";
import { Skeleton } from "./Skeleton";

const fmtDate = (ts: number) =>
  `${new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" })} UTC`;

const linkClass = "mono text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange";

/** The Solscan links behind one number: newest first, the total always given. Zero is zero. */
function LinkList({ list, now }: { list?: StatList; now: number }) {
  // Until the stats arrive, the toggle's height is held, so its arrival moves nothing under it.
  if (!list) return <div aria-hidden className="mt-1 h-11 lg:h-6" data-part="stat-list-space" />;
  if (list.total === 0) return <p className="mono mt-1 text-[11px] text-ink-3">Nothing on record yet.</p>;
  const shown = list.items.length;
  return (
    <details className="mt-1" data-part="stat-list">
      {/* 44px tall to tap below 1024px, 24px from there (the list's links sit right under it). */}
      <summary className="mono cursor-pointer py-3.5 text-[11px] text-ink-2 lg:py-1 underline decoration-ink/30 underline-offset-2 hover:text-orange">
        {shown < list.total ? `newest ${shown} of ${fmtNum(list.total, 0)} on Solscan` : `${fmtNum(list.total, 0)} on Solscan`}
      </summary>
      <ul className="mt-1.5 flex flex-col gap-1">
        {list.items.map((it, i) => {
          const href = it.sig ? solscanTx(it.sig) : solscanAccount(it.account ?? "");
          return (
            <li key={`${it.sig ?? it.account}:${i}`} className="mono flex flex-wrap items-baseline gap-x-2 text-[11px] text-ink-3">
              <a href={href} target="_blank" rel="noreferrer" className={linkClass} data-part="stat-link">
                {shortAddr(it.sig ?? it.account, 6)} ↗
              </a>
              {it.note && <span className="text-ink-2">{it.note}</span>}
              {it.demo && <span className="text-[10px] uppercase tracking-wide">demo</span>}
              <span>{fmtAgo(it.ts, now)}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Stat({ id, label, value, sub, children }: { id: string; label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0" data-part="stat" data-stat={id}>
      <dt className="label text-[10.5px]">{label}</dt>
      <dd className="mono mt-1 text-[20px] font-semibold leading-tight text-ink" data-part="stat-value">
        {value}
      </dd>
      {sub && <dd className="mono mt-0.5 text-[11px] leading-snug text-ink-3">{sub}</dd>}
      {children && <dd>{children}</dd>}
    </div>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="card mt-5 px-4 py-5 sm:px-7" aria-labelledby={`stats-${id}`} data-part={`stats-${id}`}>
      <h2 id={`stats-${id}`} className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">
        {title}
      </h2>
      {note && <p className="mt-1 max-w-[80ch] text-[14px] leading-relaxed text-ink-2">{note}</p>}
      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 min-[420px]:grid-cols-2 lg:grid-cols-4">{children}</dl>
    </section>
  );
}

/** /stats: every number from the keeper's on-chain index of its ABG: pools, each with its Solscan links. */
export function StatsView() {
  const { now } = useApp();
  const { stats, unavailable } = useStats();
  const s: PublicStats | null = stats;
  const v = (text: string | undefined, w?: string): ReactNode => (s ? text : unavailable ? "unavailable" : <Skeleton w={w} />);
  const f = s ? proofFigures(s) : null;
  const usd = (n: number | undefined) => (n == null ? undefined : fmtUsd(n, 2));
  const count = (n: number | undefined) => (n == null ? undefined : fmtNum(n, 0));
  const t = s?.traction;
  const ex = s?.excluded.byReason;

  return (
    <div className="pb-4" aria-busy={!s && !unavailable} data-part="stats-page">
      <section className="pb-2 pt-10 sm:pt-14">
        <span className="label">Public stats · Solana devnet</span>
        <h1 className="font-display mt-3 text-[36px] font-bold leading-[1.02] tracking-[-0.03em] text-ink sm:text-[52px]">Counted from chain.</h1>
        <p className="mt-4 max-w-[70ch] text-[16px] leading-relaxed text-ink-2">
          Every number here is counted by the Liqback keeper from its own cover pools on Solana devnet and the
          transactions on them. Nothing is typed in by hand. Open any number for its transactions on Solscan.
        </p>
        <p className="mono mt-3 text-[11.5px] text-ink-3" data-part="stats-freshness">
          {s ? (
            <>
              Read from the keeper {fmtAgo(s.now, now).toLowerCase()}
              {s.since != null && <> · pools since {fmtDate(s.since)}</>}
            </>
          ) : unavailable ? (
            "The keeper's numbers are unavailable right now. This page retries every 30 seconds."
          ) : (
            <Skeleton w="18em" />
          )}
        </p>
        <p className="mt-3 text-[13px] text-ink-2" data-part="stats-safety">
          Every open pool&apos;s vault against what it owes, read from chain:{" "}
          <Link
            href="/safety"
            className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange"
            data-part="safety-stats-link"
          >
            Solvency ledger →
          </Link>
          <Link
            href="/proof"
            className="ml-3 font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange"
            data-part="proof-stats-link"
          >
            Proof →
          </Link>
        </p>
        {s?.scope === "recent" && (
          <p className="mono mt-2 max-w-[80ch] text-[11.5px] font-medium text-ink" data-part="stats-scope">
            This keeper build only shares its recent window: settlement and traction below are over its last {fmtNum(s.pools.counted, 0)} pools
            and newest trades, not all time. Pools created is all time.
          </p>
        )}
      </section>

      <Section
        id="pools"
        title="The keeper at work"
        note="Pools are on-chain facts whoever traded in them, so these count every pool, demo pools included."
      >
        <Stat id="pools-created" label="Pools created" value={v(f?.created)} sub={s && (s.scope === "recent" ? `${fmtNum(s.pools.demo, 0)} demo pools in the last ${fmtNum(s.pools.counted, 0)}` : `${fmtNum(s.pools.demo, 0)} of them demo pools`)}>
          <LinkList list={s?.lists.pools} now={now} />
        </Stat>
        <Stat
          id="settled"
          label="Settled on-chain"
          value={v(f?.settled)}
          sub={s && `YES ${fmtNum(s.pools.settledYes, 0)} · NO ${fmtNum(s.pools.settledNo, 0)} · ${fmtNum(s.pools.open, 0)} open`}
        >
          <LinkList list={s?.lists.settled} now={now} />
        </Stat>
        <Stat
          id="settle-lag"
          label="Average settle lag"
          value={v(f?.lag)}
          sub={s && `expiry to resolve transaction, over ${fmtNum(s.pools.lagSamples, 0)} pools`}
        />
        <Stat id="keeper-sol" label="Keeper SOL" value={v(f?.keeperSol)} sub="pays rent and fees for every pool">
          {s?.keeper && (
            <a href={solscanAccount(s.keeper)} target="_blank" rel="noreferrer" className={`${linkClass} text-[11px]`} data-part="stat-link">
              keeper {shortAddr(s.keeper, 4)} ↗
            </a>
          )}
        </Stat>
        <div className="min-w-0 min-[420px]:col-span-2 lg:col-span-4" data-part="stats-proof">
          <dt className="label text-[10.5px]">Check one pool end to end</dt>
          <dd className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {s?.proof ? (
              <>
                <Link href={`/cover/${s.proof.pda}`} className={`${linkClass} text-[11.5px]`}>
                  {poolLabel(s.proof)}
                </Link>
                {s.proof.demo && <DemoTag />}
                <ProofLinks proof={s.proof} />
              </>
            ) : (
              <span className="mono text-[11.5px] text-ink-3">{s ? "No settled pool on record yet." : unavailable ? "unavailable" : <Skeleton w="20em" />}</span>
            )}
          </dd>
        </div>
      </Section>

      <Section
        id="traction"
        title="User traction"
        note={
          <>
            Only real use counts here: test runs, demo pools and wallets over the cap are left out (the rule is below). If nobody has used
            it, it says 0.
          </>
        }
      >
        {/* D8: two counts of two different things. "Underwriters 1" beside "Unique wallets 0" read as a contradiction. */}
        <Stat
          id="wallets"
          label="Unique cover buyers"
          value={v(count(t?.wallets))}
          sub="devnet wallets that bought cover; identity not verified: one person can hold many wallets"
        >
          <LinkList list={s?.lists.wallets} now={now} />
        </Stat>
        <Stat id="covers" label="Covers bought" value={v(count(t?.policies))}>
          <LinkList list={s?.lists.covers} now={now} />
        </Stat>
        <Stat id="cover-volume" label="Cover volume" value={v(usd(t?.coverUsd))} sub="payout bought, in mUSDC">
          <LinkList list={s?.lists.covers} now={now} />
        </Stat>
        <Stat id="premiums" label="Premiums paid" value={v(usd(t?.premiumsUsd))}>
          <LinkList list={s?.lists.covers} now={now} />
        </Stat>
        <Stat id="fees" label="Fees paid" value={v(usd(t?.feesUsd))} sub="pm-AMM's 2% swap fee">
          <LinkList list={s?.lists.swaps} now={now} />
        </Stat>
        <Stat id="locked" label="Payouts locked" value={v(usd(t?.payoutsLockedUsd))} sub="cover held when the price touched">
          <LinkList list={s?.lists.locked} now={now} />
        </Stat>
        <Stat id="claimed" label="Payouts claimed" value={v(usd(t?.payoutsClaimedUsd))}>
          <LinkList list={s?.lists.claims} now={now} />
        </Stat>
        <Stat id="underwriters" label="Underwriter wallets" value={v(count(t?.underwriters))} sub="wallets that funded a live pool" />
        <div className="min-w-0 min-[420px]:col-span-2 lg:col-span-4" data-part="stats-rule">
          <dt className="label text-[10.5px]">How traction is counted</dt>
          <dd className="mt-1.5 max-w-[92ch] text-[13.5px] leading-relaxed text-ink-2">
            A trade counts only if all of these hold:
            <ol className="mt-1 list-decimal pl-5">
              <li>
                The wallet is a user: not the keeper, not one of the test wallets derived from the keeper&apos;s key (the automated tests buy
                with those), and not a wallet the operator lists as a test wallet.
              </li>
              <li>The pool is a live pool the keeper opened. Demo pools are left out: their wick comes from the demo tool.</li>
              <li>
                The wallet never held more than {s ? fmtUsd(s.rules.overInsuredAboveUsdc, 0) : "the cap"} of cover in that pool: the{" "}
                {s ? fmtUsd(s.rules.maxPayoutUsdc, 0) : ""} per-policy cap the site sells, plus 1% for fills. A bigger position was bought
                straight on-chain, past the site, and is left out as over the cap.
              </li>
            </ol>
            <span className="mono mt-2 block text-[11.5px] text-ink-3" data-part="stats-excluded">
              {s && ex
                ? `Left out so far: ${fmtNum(s.excluded.trades, 0)} trades (not users ${fmtNum(ex["not-user"], 0)} · demo pools ${fmtNum(ex.demo, 0)} · over the cap ${fmtNum(ex["over-insured"], 0)} · unknown pools ${fmtNum(ex["unknown-pool"], 0)}).`
                : unavailable
                  ? "Left out so far: unavailable."
                  : <Skeleton w="22em" />}
            </span>
          </dd>
        </div>
      </Section>

      <Section
        id="pm-amm"
        title="Predict pm-AMM"
        note="Every Liqback cover is its own pm-AMM market: the premium is a swap into YES, and the payout is the market settling YES."
      >
        <Stat id="pm-markets" label="pm-AMM markets created" value={v(count(s?.pmAmm.markets))}>
          <LinkList list={s?.lists.pools} now={now} />
          <a href={solscanAccount(config.programId)} target="_blank" rel="noreferrer" className={`${linkClass} mt-1 flex min-h-[44px] w-fit items-center text-[11px] lg:min-h-6`} data-part="stat-link">
            pm-AMM program ↗
          </a>
        </Stat>
        <Stat id="pm-swaps" label="Swaps" value={v(count(s?.pmAmm.swaps))} sub="by outside wallets on live pools: the swaps traction counts">
          <LinkList list={s?.lists.swaps} now={now} />
        </Stat>
        <Stat id="pm-volume" label="Swap volume" value={v(usd(s?.pmAmm.volumeUsd))}>
          <LinkList list={s?.lists.swaps} now={now} />
        </Stat>
        <Stat
          id="pm-fees"
          label="Fees routed"
          value={v(usd(s?.pmAmm.feesUsd))}
          sub={s && `${fmtUsd(s.pmAmm.feesToDaoUsd, 2)} to Predict's protocol DAO, the same to the market creator`}
        >
          {s && (
            <a href={solscanAccount(s.pmAmm.dao)} target="_blank" rel="noreferrer" className={`${linkClass} text-[11px]`} data-part="stat-link">
              Predict DAO ↗
            </a>
          )}
        </Stat>
        {/* Total activity beside what outside wallets did, each figure saying what it counts (src/lib/stats/split.ts). */}
        <ActivitySplit stats={s} unavailable={unavailable} />
      </Section>
    </div>
  );
}
