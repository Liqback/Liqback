/**
 * Wick Tape (F3): real Phoenix liquidations over the last 24 hours, from the
 * keeper's job (keeper/tape.ts) via `/api/keeper/state`.
 *
 * Honest states: no snapshot (the job has not run, or the keeper is older) is
 * "unavailable"; a snapshot older than 30 minutes is "stale" with no number;
 * an asset the pass could not finish within its request budget shows "≥ n".
 * Zero is shown as zero.
 *
 * This view takes the snapshot as a prop and uses no hooks, so it renders in a
 * server or a client component. `WickTape` (./WickTape) feeds it the keeper
 * state the app already polls.
 */
import { TAPE_LIST_ROWS } from "@/config/tape";
import { fmtAgo, fmtPrice, fmtUsd } from "@/lib/format";
import { fmtCompactUsd, isTapeSnapshot, solscanMainnetTx, tapeStatus, type TapeRow, type TapeSnapshot } from "@/lib/tape/tape";
import { SYMBOLS } from "@/lib/types";

export const TAPE_LABEL = "PHOENIX MAINNET DATA · liquidation fills";

/** 12:41 PM CST */
export function fmtCst(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleTimeString("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

const count = (n: number) => n.toLocaleString("en-US");
const fmtBase = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 1 : 4 });

function Row({ r, now }: { r: TapeRow; now: number }) {
  return (
    <li
      className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-ink/12 py-2 last:border-0"
      data-part="wick-tape-row"
    >
      <span className="mono w-[86px] shrink-0 text-[11px] text-ink-3" title={fmtAgo(r.ts, now)}>
        {fmtCst(r.ts)}
      </span>
      <span className="text-[13px] text-ink">
        <span className="mono font-medium">{r.asset}</span>{" "}
        <span className="text-red">{r.liquidated} liquidated</span>{" "}
        <span className="mono text-ink-2">
          {fmtBase(r.baseQty)} {r.asset} @ {fmtPrice(r.asset, r.price)} · {fmtUsd(r.notionalUsd, 0)}
        </span>
      </span>
      <a
        className="mono ml-auto text-[11px] text-ink-3 underline underline-offset-2 hover:text-orange"
        href={solscanMainnetTx(r.sig)}
        target="_blank"
        rel="noreferrer"
        data-part="wick-tape-tx"
      >
        mainnet tx ↗
      </a>
    </li>
  );
}

export function WickTapeView({
  tape,
  now,
  loading = false,
  list = true,
  rows = TAPE_LIST_ROWS,
}: {
  tape: TapeSnapshot | null | undefined;
  /** Unix seconds. */
  now: number;
  /** The keeper state has not answered yet (not the same as "the job has not run"). */
  loading?: boolean;
  /** Show the "Latest liquidations" list under the stat line. */
  list?: boolean;
  rows?: number;
}) {
  const t = isTapeSnapshot(tape) ? tape : null;
  const status = loading && !t ? "loading" : tapeStatus(t, now);
  const ge = (complete: boolean) => (complete ? "" : "≥ ");

  return (
    <div data-part="wick-tape" data-state={status} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label">Wick tape</span>
        <span className="badge badge-muted" data-part="wick-tape-label">
          {TAPE_LABEL}
        </span>
      </div>

      <p className="mt-2 text-[14px] leading-snug text-ink" data-part="wick-tape-stat" aria-live="polite">
        <span className="text-ink-2">Phoenix liquidations, last 24h: </span>
        {status === "loading" && <span className="mono text-ink-3">reading…</span>}
        {status === "unavailable" && <span className="mono font-medium">unavailable</span>}
        {status === "stale" && t && (
          <>
            <span className="mono font-medium text-orange">stale</span>
            <span className="mono text-[12px] text-ink-3"> · last read {fmtCst(t.asOf)} ({fmtAgo(t.asOf, now)})</span>
          </>
        )}
        {status === "fresh" && t && (
          <>
            <span className="mono font-semibold">
              {ge(t.total.complete)}
              {count(t.total.fills)} fills
            </span>
            <span className="mono"> · {ge(t.total.complete)}{fmtCompactUsd(t.total.notionalUsd)}</span>
            {SYMBOLS.map((s) => (
              <span key={s} className="mono text-ink-2">
                {" "}
                · {s} {ge(t.byAsset[s].complete)}
                {count(t.byAsset[s].fills)}
              </span>
            ))}
          </>
        )}
      </p>
      {status === "fresh" && t && (
        <p className="mono mt-1 text-[11px] text-ink-3" data-part="wick-tape-asof">
          as of {fmtCst(t.asOf)} · {count(t.total.txs)} liquidation txs · fill rows, not unique traders
          {!t.total.complete && " · partial: request budget reached, counts are lower bounds"}
        </p>
      )}

      {list && t && status !== "loading" && (
        <div className="mt-3" data-part="wick-tape-latest">
          <div className="flex items-baseline justify-between gap-2">
            <span className="label">Latest liquidations</span>
            <span className="mono text-[10.5px] text-ink-3">as of {fmtCst(t.asOf)} · Solscan mainnet</span>
          </div>
          {t.latest.length === 0 ? (
            <p className="mono mt-2 text-[12.5px] text-ink-3">No SOL, BTC or ETH liquidations in the window.</p>
          ) : (
            <ul className="mt-1 flex flex-col">
              {t.latest.slice(0, rows).map((r) => (
                <Row key={`${r.sig}:${r.asset}:${r.liquidated}`} r={r} now={now} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
