"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { ProofPool, PublicStats } from "@keeper/stats";
import { solscanTx } from "@/lib/config";
import { fmtNum, fmtPrice } from "@/lib/format";
import { useStats } from "@/lib/use-stats";
import { Skeleton } from "./Skeleton";
import { TractionBar } from "./TractionBar";

/** Seconds as the strip says them: "3.4 s", "2 min". */
export function fmtLag(secs: number): string {
  if (secs < 90) return `${Number.isInteger(secs) ? secs : secs.toFixed(1)} s`;
  if (secs < 5400) return `${Math.round(secs / 60)} min`;
  return `${(secs / 3600).toFixed(1)} h`;
}

/** The figures, as text, for a loaded answer: what the strip and /stats print. */
export function proofFigures(s: PublicStats) {
  return {
    created: fmtNum(s.pools.created, 0),
    settled: fmtNum(s.pools.settled, 0),
    lag: s.pools.avgSettleLagSecs == null ? "none yet" : fmtLag(s.pools.avgSettleLagSecs),
    keeperSol: s.keeperSol == null ? "unavailable" : fmtNum(s.keeperSol, 2),
  };
}

export const PROOF_STEPS: { key: keyof Pick<ProofPool, "create" | "touch" | "resolve" | "claim">; label: string }[] = [
  { key: "create", label: "create tx" },
  { key: "touch", label: "touch memo" },
  { key: "resolve", label: "resolve tx" },
  { key: "claim", label: "claim tx" },
];

/** What the home page's "Check one" line says of a sandbox pool, in plain words. */
export const PROOF_SANDBOX = "sandbox pool";

export const poolLabel = (p: Pick<ProofPool, "symbol" | "dir" | "strike">) => `${p.symbol} ${p.dir === "DN" ? "↓" : "↑"} ${fmtPrice(p.symbol, p.strike)} pool`;

/** The demo label on the pages that name one pool in full (/stats; the pool's own page has its header chip). */
export function DemoTag() {
  return (
    <span className="mono whitespace-nowrap rounded-full border border-ink/25 px-1.5 py-px text-[10px] uppercase tracking-wide text-ink-2" data-part="demo-tag">
      SIMULATED · DEMO
    </span>
  );
}

/** The four Solscan links of one pool; a step the pool does not have yet says so. */
export function ProofLinks({ proof }: { proof: ProofPool }) {
  return (
    <>
      {PROOF_STEPS.map(({ key, label }) => {
        const sig = proof[key];
        return sig ? (
          <a
            key={key}
            href={solscanTx(sig)}
            target="_blank"
            rel="noreferrer"
            data-part="proof-link"
            data-step={key}
            // 44px tall to tap below 1024px, the way the footer's links are; their own line above.
            className="hit mono whitespace-nowrap text-[11.5px] text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange inline-flex min-h-[44px] items-center lg:min-h-0"
          >
            {label} ↗
          </a>
        ) : (
          <span key={key} className="mono whitespace-nowrap text-[11.5px] text-ink-3" data-part="proof-missing" data-step={key}>
            {label}: none yet
          </span>
        );
      })}
    </>
  );
}

/** The strip's two page links. A finger gets a 44px row to hit on a narrow or touch screen. */
const TOP_LINK =
  "mono inline-flex items-center text-[11px] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange max-lg:min-h-[44px]";

/** One tile: a label and its live figure. A word ("unavailable") is smaller than a number, so it fits a phone's half row. */
function Figure({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card min-w-0 px-4 py-4 sm:px-[22px] sm:py-[18px]" data-part="proof-tile">
      <dt className="mono text-[11px] font-medium uppercase tracking-[0.06em] text-ink-2">{label}</dt>
      <dd className="mono mt-2 text-[clamp(18px,5.4vw,30px)] font-bold leading-tight text-ink [overflow-wrap:anywhere]" data-part="proof-figure">
        {value}
      </dd>
      {sub && <dd className="mono mt-0.5 text-[10.5px] text-ink-3">{sub}</dd>}
    </div>
  );
}

/**
 * Devnet proof, as four tiles (two per row on a phone): what the keeper has done on-chain, read live
 * (never hard-coded), and under them four Solscan links from one real recent pool so anyone can check
 * it in one click. Under the tiles, labelled and separate, the user-traction counts (DECLUTTER_SPEC H8): what
 * outside wallets did, which our own tests are left out of, beside what the system did.
 */
export function ProofStrip({ children, className = "" }: { children?: ReactNode; className?: string }) {
  const { stats, unavailable } = useStats();
  const f = stats ? proofFigures(stats) : null;
  const show = (v: string | undefined, w?: string): ReactNode => (f ? v : unavailable ? "unavailable" : <Skeleton w={w} />);
  const proof = stats?.proof ?? null;

  return (
    <section className={className} aria-label="Devnet proof" aria-busy={!stats && !unavailable} data-part="proof-strip" data-tour="proof">
      <div className="flex items-center justify-between gap-3 px-1">
        <span className="label">Devnet proof · live</span>
        <span className="flex flex-wrap items-center justify-end gap-x-4 gap-y-0.5">
          <Link href="/safety" className={TOP_LINK} data-part="safety-strip-link">
            Solvency ledger →
          </Link>
          <Link href="/stats" className={TOP_LINK} data-part="stats-link">
            All stats →
          </Link>
        </span>
      </div>
      <dl className="mt-1.5 grid grid-cols-2 gap-3 sm:gap-4 lg:mt-2.5 lg:grid-cols-4">
        <Figure label="Pools created" value={show(f?.created)} />
        <Figure
          label="Settled on-chain"
          value={show(f?.settled)}
          sub={stats?.scope === "recent" ? `of the last ${fmtNum(stats.pools.counted, 0)}` : undefined}
        />
        <Figure label="Avg settle lag" value={show(f?.lag)} />
        <Figure label="Keeper SOL" value={show(f?.keeperSol)} />
      </dl>
      <TractionBar className="mt-2.5 px-1" />
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1" data-part="proof-pool">
        {proof ? (
          <>
            <span className="mono text-[11px] text-ink-3">
              Check one:{" "}
              <Link href={`/cover/${proof.pda}`} className="text-ink-2 underline decoration-ink/30 underline-offset-2 hover:text-orange">
                {poolLabel(proof)}
              </Link>
            </span>
            {/* DECLUTTER_SPEC §5.3: plain words here, not another chip. */}
            {proof.demo && (
              <span className="mono text-[11px] text-ink-3" data-part="proof-sandbox">
                {PROOF_SANDBOX}
              </span>
            )}
            <ProofLinks proof={proof} />
          </>
        ) : (
          <span className="mono text-[11px] text-ink-3">{stats ? "No settled pool on record yet." : unavailable ? "Proof links unavailable." : <Skeleton w="16em" />}</span>
        )}
      </div>
      {children}
    </section>
  );
}
