/**
 * `/proof`: the numbers a judge can check, in two blocks that never mix: LIVE (read from the keeper
 * and from devnet right now) and SIMULATED (a backtest on recorded prices). Every figure names the
 * field it is read from, and every block says when its answer was read. Zero is 0; a read that failed
 * says "unavailable"; a first read in flight is a grey bar.
 *
 * Takes its three answers as props and holds no state (./ProofLive feeds it), so the unit tests can
 * render every state.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import type { PublicStats } from "@keeper/stats";
import { DemoTag, fmtLag, poolLabel, ProofLinks } from "@/components/ProofStrip";
import { ScrollArea } from "@/components/ScrollArea";
import { Skeleton } from "@/components/Skeleton";
import { fmtBases, SIM_DATA, SIM_DOC, SIM_GRID, SIM_LABEL, SIM_RULE_SETS, SIM_RUNS_PER_RULE_SET, simHeadline, simLiveToday, simScopeNote } from "@/config/proof";
import { solscanAccount, solscanTx } from "@/lib/config";
import { fmtAgo, fmtCstDateTime, fmtNum, fmtUsd, shortAddr } from "@/lib/format";
import { keeperFigures, marketFigures, payoutFigures, pickLivePool, solvencyNow, underfundedText, type EventLinks } from "@/lib/proof/figures";
import { fmtGap } from "@/lib/safety/ledger";
import type { SafetyReport } from "@/lib/safety/report";
import { activitySplit, outsideBreakdown, OUTSIDE_WALLETS_RULE } from "@/lib/stats/split";
import type { KeeperState } from "@/lib/types";
import { runwayLine } from "../safety/SafetyView";
import { HlCrossCheck } from "./HlCrossCheck";

export interface ProofProps {
  /** /api/stats, and whether its read failed with nothing to show. */
  stats: PublicStats | null;
  statsFailed: boolean;
  /** /api/safety. */
  report: SafetyReport | null;
  reportFailed: boolean;
  /** /api/keeper/state: only its recent pools and trades are used, for the explorer links. */
  state: Pick<KeeperState, "markets" | "events" | "now"> | null;
  stateFailed: boolean;
  /** Unix seconds, for "12s ago". */
  now: number;
  /** The public source repository, when it is set (src/lib/config.ts). */
  sourceUrl: string | null;
}

const LINK = "mono text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange";
const PAGE_LINK = "font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange";

/** A figure: text when read, "unavailable" when its source failed or lacks it, a grey bar while the first read is in flight. */
function show(text: string | null | undefined, src: { loaded: boolean; failed: boolean }, w?: string): ReactNode {
  if (text != null) return text;
  return src.loaded || src.failed ? "unavailable" : <Skeleton w={w} />;
}

const int = (n: number | null | undefined) => (n == null ? null : fmtNum(n, 0));
const usd = (n: number | null | undefined) => (n == null ? null : fmtUsd(n, 2));

function Fig({ id, label, value, sub, field, alert = false }: { id: string; label: string; value: ReactNode; sub?: ReactNode; field: string; alert?: boolean }) {
  return (
    <div className="min-w-0" data-part="proof-fig" data-fig={id}>
      <dt className="label text-[10.5px]">{label}</dt>
      <dd className={`mono mt-1 text-[20px] font-semibold leading-tight [overflow-wrap:anywhere] ${alert ? "text-red" : "text-ink"}`} data-part="proof-value">
        {value}
      </dd>
      {sub && <dd className="mono mt-0.5 text-[11px] leading-snug text-ink-3">{sub}</dd>}
      <dd className="mono mt-0.5 text-[10.5px] leading-snug text-ink-3 [overflow-wrap:anywhere]" data-part="proof-field">
        {field}
      </dd>
    </div>
  );
}

/** "Source … · as of 9:13 PM CST, Dec 6 (12s ago)", or what is known instead. */
function AsOf({ id, source, asOf, now, src }: { id: string; source: string; asOf: number | null | undefined; now: number; src: { loaded: boolean; failed: boolean } }) {
  return (
    <p className="mono mt-1 text-[11.5px] leading-relaxed text-ink-3" data-part="proof-asof" data-asof={id}>
      Source: {source} ·{" "}
      {asOf != null ? (
        <>
          as of <time dateTime={new Date(asOf * 1000).toISOString()}>{fmtCstDateTime(asOf)}</time> ({fmtAgo(asOf, now).toLowerCase()})
        </>
      ) : src.failed ? (
        "unavailable right now; this page retries by itself"
      ) : src.loaded ? (
        "read, but its time was not given"
      ) : (
        <Skeleton w="12em" />
      )}
    </p>
  );
}

function Block({ id, title, children, note }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="card mt-4 px-4 py-5 sm:px-7" aria-labelledby={`proof-${id}`} data-part={`proof-${id}`}>
      <h3 id={`proof-${id}`} className="font-display text-[20px] font-semibold tracking-[-0.01em] text-ink">
        {title}
      </h3>
      {note}
      {children}
    </section>
  );
}

const GRID = "mt-4 grid grid-cols-1 gap-x-6 gap-y-5 min-[420px]:grid-cols-2 lg:grid-cols-4";

const EVENT_STEPS: { key: "open" | "touch" | "settle" | "payout"; label: string }[] = [
  { key: "open", label: "pool open" },
  { key: "touch", label: "touch receipt" },
  { key: "settle", label: "settlement" },
  { key: "payout", label: "payout claim" },
];

/** The four explorer links of one live pool; a step it does not have says so. */
function EventRow({ pool }: { pool: EventLinks }) {
  return (
    <>
      <Link href={`/cover/${pool.pda}`} className={`${LINK} text-[11.5px]`}>
        {poolLabel(pool)}
      </Link>
      {EVENT_STEPS.map(({ key, label }) => {
        const sig = pool[key];
        return sig ? (
          <a key={key} href={solscanTx(sig)} target="_blank" rel="noreferrer" className={`${LINK} whitespace-nowrap text-[11.5px]`} data-part="proof-event-link" data-step={key}>
            {label}
            {key === "payout" && pool.payoutByOurs != null ? (pool.payoutByOurs ? " (one of our test wallets)" : " (an outside wallet)") : ""} ↗
          </a>
        ) : (
          <span key={key} className="mono whitespace-nowrap text-[11.5px] text-ink-3" data-part="proof-event-missing" data-step={key}>
            {label}: none on this pool
          </span>
        );
      })}
    </>
  );
}

/** A repo path: a link when the source repository is public on GitHub, plain text otherwise. */
function RepoPath({ path, sourceUrl, part }: { path: string; sourceUrl: string | null; part: string }) {
  let href: string | null = null;
  try {
    if (sourceUrl && new URL(sourceUrl).hostname === "github.com") href = `${sourceUrl.replace(/\/+$/, "")}/blob/main/${path}`;
  } catch {
    href = null;
  }
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${LINK} [overflow-wrap:anywhere]`} data-part={part}>
      {path} ↗
    </a>
  ) : (
    <span className="mono text-ink [overflow-wrap:anywhere]" data-part={part}>
      {path}
    </span>
  );
}

export function ProofView({ stats, statsFailed, report, reportFailed, state, stateFailed, now, sourceUrl }: ProofProps) {
  const sSrc = { loaded: stats != null, failed: statsFailed && stats == null };
  const rSrc = { loaded: report != null, failed: reportFailed && report == null };
  const kSrc = { loaded: state != null, failed: stateFailed && state == null };

  const m = marketFigures(stats);
  const split = activitySplit(stats);
  const pay = payoutFigures(stats);
  const solv = solvencyNow(report);
  const keeper = keeperFigures(report);
  const livePool = state ? pickLivePool(state.markets, state.events) : null;
  const endToEnd = stats?.proof ?? null;
  const short = solv?.underfunded != null && solv.underfunded > 0;

  return (
    <div className="pb-4" data-part="proof-page">
      <section className="pb-2 pt-10 sm:pt-14">
        <span className="label">Proof · Solana devnet</span>
        <h1 className="font-display mt-3 text-[36px] font-bold leading-[1.02] tracking-[-0.03em] text-ink sm:text-[52px]">Check it yourself.</h1>
        <p className="mt-4 max-w-[70ch] text-[16px] leading-relaxed text-ink-2">
          Two kinds of numbers, kept apart. <b className="font-semibold text-ink">Live</b> figures are read right now from the Liqback keeper and from
          Solana devnet, and each names the field it comes from. <b className="font-semibold text-ink">Simulated</b> figures come from a backtest on
          recorded prices and are labelled so. A zero is a real 0. A figure that could not be read says unavailable.
        </p>
        <p className="mt-3 text-[13px] text-ink-2">
          More detail:{" "}
          <Link href="/stats" className={PAGE_LINK} data-part="proof-stats-link">
            On-chain stats →
          </Link>{" "}
          <Link href="/safety" className={`${PAGE_LINK} ml-3`} data-part="proof-safety-link">
            Solvency ledger →
          </Link>
        </p>
      </section>

      {/* ---------------------------------------------------------------- LIVE */}
      <section className="mt-6" aria-labelledby="proof-live-title" data-part="proof-live">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
          <span className="badge" data-part="proof-live-label">
            Live
          </span>
          <h2 id="proof-live-title" className="font-display text-[24px] font-semibold tracking-[-0.01em] text-ink">
            Read from the keeper and from devnet
          </h2>
        </div>

        <Block
          id="markets"
          title="Markets created and settled"
          note={<AsOf id="stats" source="the keeper's on-chain index, GET /stats, through /api/stats" asOf={m?.asOf} now={now} src={sSrc} />}
        >
          {m?.scope === "recent" && (
            // A small warning is ink with an orange underline: orange text is kept for the big headlines.
            <p className="mono mt-2 max-w-[80ch] text-[11.5px] text-ink underline decoration-orange decoration-2 underline-offset-[3px]" data-part="proof-scope">
              This keeper build only shares its recent window: settlement and swaps below are over its last {int(m.counted) ?? "few"} pools, not all
              time. Markets created is all time.
            </p>
          )}
          <dl className={GRID}>
            <Fig
              id="created"
              label="pm-AMM markets created"
              value={show(int(m?.created), sSrc)}
              sub="every Liqback cover pool is its own pm-AMM market; demo pools included"
              field="stats.pools.created"
            />
            <Fig
              id="settled"
              label="Settled on-chain"
              value={show(int(m?.settled), sSrc)}
              sub={m && m.settledYes != null && m.settledNo != null && m.open != null ? `YES ${int(m.settledYes)} · NO ${int(m.settledNo)} · ${int(m.open)} still open` : undefined}
              field="stats.pools.settled · settledYes · settledNo · open"
            />
            <Fig
              id="lag"
              label="Average settle lag"
              value={show(m ? (m.lagSecs == null ? (m.lagSamples === 0 ? "none yet" : null) : fmtLag(m.lagSecs)) : null, sSrc)}
              sub={m?.lagSamples != null ? `a pool's end to its resolve transaction, over ${int(m.lagSamples)} pools` : undefined}
              field="stats.pools.avgSettleLagSecs · lagSamples"
            />
          </dl>
        </Block>

        <Block
          id="activity"
          title="Swaps and payouts"
          note={<AsOf id="activity" source="the same GET /stats answer" asOf={m?.asOf} now={now} src={sSrc} />}
        >
          <dl className={GRID}>
            <Fig
              id="swaps-all"
              label="Swaps, all wallets"
              value={show(int(split?.all.swaps), sSrc)}
              sub="every swap in these markets: our own tests and demo pools included"
              field="stats.pmAmm.allSwaps"
            />
            <Fig
              id="swaps-outside"
              label="Swaps by outside wallets"
              value={show(int(split?.outside.swaps), sSrc)}
              sub={split ? outsideBreakdown(split.outside) : undefined}
              field="stats.pmAmm.allSwaps − stats.excluded.byReason.not-user"
            />
            <Fig
              id="pools-paid"
              label="Pools that settled YES"
              value={show(int(pay?.poolsPaid), sSrc)}
              sub="the price touched the strike, so each cover token in them pays 1 mUSDC; demo pools included"
              field="stats.pools.settledYes"
            />
            <Fig
              id="claimed-outside"
              label="Payouts claimed by outside wallets"
              value={show(usd(pay?.outsideClaimedUsd), sSrc, "4em")}
              sub={pay?.outsideClaims != null ? `${int(pay.outsideClaims)} claims on live pools` : undefined}
              field="stats.traction.payoutsClaimedUsd · stats.lists.claims.total"
            />
          </dl>
          <p className="mt-4 max-w-[92ch] text-[13px] leading-relaxed text-ink-2" data-part="proof-outside-rule">
            {OUTSIDE_WALLETS_RULE} The keeper does not total the claims of our own test wallets or claims on demo pools, so no figure is shown for
            them.
          </p>
        </Block>

        <Block
          id="keeper"
          title="Keeper balance and SOL runway"
          note={<AsOf id="safety" source="the keeper's health and state, through /api/safety" asOf={keeper?.asOf} now={now} src={rSrc} />}
        >
          <dl className={GRID}>
            <Fig
              id="keeper-sol"
              label="Keeper SOL"
              value={show(keeper?.sol == null ? null : fmtNum(keeper.sol, 2), rSrc)}
              sub="devnet SOL: pays rent and fees for every pool"
              field="safety.keeper.sol"
            />
            <Fig
              id="keeper-usdc"
              label="Keeper mUSDC"
              value={show(usd(keeper?.usdc), rSrc, "4em")}
              sub="devnet test mUSDC not in a pool: what it can seed pools with"
              field="safety.keeper.usdc"
            />
            <div className="min-w-0 min-[420px]:col-span-2" data-part="proof-fig" data-fig="runway">
              <dt className="label text-[10.5px]">SOL runway</dt>
              <dd className="mono mt-1 text-[15px] font-semibold leading-snug text-ink [overflow-wrap:anywhere]" data-part="proof-value">
                {show(report ? runwayLine(report.keeper) : null, rSrc, "14em")}
              </dd>
              <dd className="mono mt-0.5 text-[10.5px] leading-snug text-ink-3 [overflow-wrap:anywhere]" data-part="proof-field">
                safety.keeper.runwayDays · burnPerDay · burnHours
              </dd>
            </div>
          </dl>
          {keeper?.address && (
            <p className="mt-3 text-[11.5px]">
              <a href={solscanAccount(keeper.address)} target="_blank" rel="noreferrer" className={LINK} data-part="proof-keeper-link">
                keeper {shortAddr(keeper.address, 4)} on Solscan ↗
              </a>
            </p>
          )}
        </Block>

        <Block
          id="solvency-live"
          title="Solvency right now"
          note={<AsOf id="solvency" source="each open pool's vault and token supplies, read from devnet by /api/safety" asOf={solv?.asOf} now={now} src={rSrc} />}
        >
          <dl className={GRID}>
            <Fig id="open-pools" label="Open pools checked" value={show(solv?.counted ? int(solv.open) : null, rSrc)} field="safety.pools (count)" />
            <Fig
              id="underfunded-live"
              label="Underfunded pools"
              value={show(solv ? underfundedText(solv) : null, rSrc)}
              alert={short}
              sub={
                solv?.counted
                  ? short
                    ? `short by ${solv.shortUsd == null ? "an unread amount" : `${fmtGap(solv.shortUsd)} mUSDC`} in total: a vault holds less than the tokens it could owe`
                    : "a pool whose vault holds 0.01 mUSDC or more less than the tokens it could owe"
                  : undefined
              }
              field={'safety.pools where status = "underfunded"'}
            />
            <Fig
              id="dust-live"
              label="Rounding dust"
              value={show(solv?.counted ? int(solv.dust) : null, rSrc)}
              sub={solv?.counted ? (solv.dust ? `short by ${solv.dustUsd == null ? "under 0.01" : fmtGap(solv.dustUsd)} mUSDC in total, each under 0.01` : "pools short by under 0.01 mUSDC") : undefined}
              field={'safety.pools where status = "dust"'}
            />
            <Fig
              id="unread-live"
              label="Pools not read"
              value={show(solv?.counted ? int(solv.unread) : null, rSrc)}
              sub="listed by the keeper, but the chain read failed: in no other count"
              field={'safety.pools where status = "unknown"'}
            />
          </dl>
          <p className="mt-4 max-w-[92ch] text-[13px] leading-relaxed text-ink-2" data-part="proof-solvency-reason">
            {solv?.reason ? <>{solv.reason} </> : null}
            <Link href="/safety" className={PAGE_LINK}>
              Every pool, with its vault on Solscan →
            </Link>
          </p>
        </Block>

        <Block
          id="links"
          title="Real events on the explorer"
          note={
            <p className="mt-1 max-w-[80ch] text-[13.5px] leading-relaxed text-ink-2">
              Devnet transactions on Solscan: a pool open, a touch receipt, a settlement and a payout claim.
            </p>
          }
        >
          <dl className="mt-4 flex flex-col gap-4">
            <div className="min-w-0" data-part="proof-live-pool">
              <dt className="label text-[10.5px]">A live pool, real prices only</dt>
              <dd className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                {livePool ? (
                  <EventRow pool={livePool} />
                ) : (
                  <span className="mono text-[11.5px] text-ink-3">
                    {state ? "No live pool with a transaction in the keeper's recent window." : kSrc.failed ? "unavailable" : <Skeleton w="20em" />}
                  </span>
                )}
              </dd>
              <dd className="mono mt-1 text-[10.5px] leading-snug text-ink-3" data-part="proof-field">
                keeper state: markets[].createSig · touch.memoSig · resolved.sig · events[kind = claim].sig
                {state?.now ? ` · as of ${fmtCstDateTime(state.now)}` : ""}. A live pool has a payout claim only when a wallet held cover in it at
                the touch.
              </dd>
            </div>
            <div className="min-w-0" data-part="proof-end-to-end">
              <dt className="label text-[10.5px]">One pool end to end</dt>
              <dd className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                {endToEnd ? (
                  <>
                    <Link href={`/cover/${endToEnd.pda}`} className={`${LINK} text-[11.5px]`}>
                      {poolLabel(endToEnd)}
                    </Link>
                    {endToEnd.demo && <DemoTag />}
                    <ProofLinks proof={endToEnd} />
                  </>
                ) : (
                  <span className="mono text-[11.5px] text-ink-3">{stats ? "No settled pool on record yet." : sSrc.failed ? "unavailable" : <Skeleton w="20em" />}</span>
                )}
              </dd>
              <dd className="mono mt-1 text-[10.5px] leading-snug text-ink-3" data-part="proof-field">
                stats.proof: the pool with the most of its four transactions on record
                {endToEnd?.touchSimulated ? ". Its price touch came from the demo wick tool, not a real price: the transactions are real, the wick is simulated." : "."}
              </dd>
            </div>
          </dl>
        </Block>

        {state ? <HlCrossCheck markets={state.markets} /> : null}
        {state ? <HlCrossCheck markets={state.markets} venue="jupiter" /> : null}
      </section>

      {/* ---------------------------------------------------------------- SIMULATED */}
      <section className="mt-10" aria-labelledby="proof-sim-title" data-part="proof-simulated">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
          <span className="badge badge-orange" data-part="proof-sim-label">
            {SIM_LABEL}
          </span>
          <h2 id="proof-sim-title" className="font-display text-[24px] font-semibold tracking-[-0.01em] text-ink">
            A backtest, not live state
          </h2>
        </div>

        <Block
          id="sim-solvency"
          title={`${SIM_LABEL}: solvency under stress`}
          note={
            <p className="mono mt-1 text-[11.5px] leading-relaxed text-ink-3" data-part="proof-asof" data-asof="sim">
              Source: <RepoPath path={SIM_DATA} sourceUrl={sourceUrl} part="proof-sim-data" /> · run on Dec 6 2026 on recorded Binance 1-minute prices.
              Nothing in this block is read live.
            </p>
          }
        >
          <p className="mono mt-4 text-[20px] font-semibold leading-snug text-ink" data-part="proof-sim-headline">
            {simHeadline()}
          </p>
          {/* Which rules the figure is for: said right under it, never left to the table. */}
          <p
            className="mt-2 max-w-[92ch] text-[14px] font-semibold leading-relaxed text-ink underline decoration-orange decoration-2 underline-offset-[3px]"
            data-part="proof-sim-scope"
          >
            {simScopeNote()}
          </p>
          <p className="mt-2 max-w-[92ch] text-[13.5px] leading-relaxed text-ink-2" data-part="proof-sim-grid">
            {SIM_RUNS_PER_RULE_SET} runs = {SIM_GRID.periods.length} price periods × {SIM_GRID.assets.length} assets ({SIM_GRID.assets.join(", ")}) ×{" "}
            {SIM_GRID.tiers.length} LP book sizes ({SIM_GRID.tiers.map((t) => fmtUsd(t.capitalUsd, 0)).join(" and ")}) × {SIM_GRID.flows.length} buyer
            flows × {SIM_GRID.seeds} random seeds. Periods: {SIM_GRID.periods.join("; ")}. Flows: {SIM_GRID.flows.join(", ")}.
          </p>
          <ScrollArea label="Simulated results by rule set" className="mt-4">
            <table className="mono w-full min-w-[760px] border-collapse text-left text-[12px]" data-part="proof-sim-table">
              <thead>
                <tr className="border-b border-ink/25 text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
                  <th className="py-1.5 pr-3 font-medium">Rule set ({SIM_LABEL.toLowerCase()})</th>
                  <th className="py-1.5 pr-3 font-medium">Base volatility in the runs</th>
                  <th className="py-1.5 pr-3 font-medium">The keeper&apos;s rules today?</th>
                  <th className="py-1.5 pr-3 font-medium">Runs</th>
                  <th className="py-1.5 pr-3 font-medium">Underfunded pools</th>
                  <th className="py-1.5 pr-3 font-medium">Losses beyond seed</th>
                  <th className="py-1.5 pr-3 font-medium">Worst LP book, any flow</th>
                  <th className="py-1.5 pr-3 font-medium">Worst LP book, honest flows</th>
                  <th className="py-1.5 font-medium">Worst pool loss ÷ seed</th>
                </tr>
              </thead>
              <tbody>
                {SIM_RULE_SETS.map((r) => (
                  <tr key={r.id} className="border-b border-ink/10 text-ink" data-part="proof-sim-row" data-rules={r.id}>
                    <td className="py-1.5 pr-3">
                      {r.label}
                      <span className="block text-[10.5px] text-ink-3">{r.note}</span>
                    </td>
                    <td className="py-1.5 pr-3" data-part="proof-sim-bases">
                      {fmtBases(r.bases)}
                    </td>
                    <td className="py-1.5 pr-3" data-part="proof-sim-live-today">
                      {simLiveToday(r)}
                    </td>
                    <td className="py-1.5 pr-3">{fmtNum(r.runs, 0)}</td>
                    <td className="py-1.5 pr-3 font-semibold">{r.underfunded}</td>
                    <td className="py-1.5 pr-3 font-semibold">{r.lossBeyondSeed}</td>
                    <td className="py-1.5 pr-3">{r.worstAnyPct.toFixed(1)}%</td>
                    <td className="py-1.5 pr-3">{r.worstHonestPct.toFixed(1)}%</td>
                    <td className="py-1.5">{r.worstPoolLossOverSeed.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
          <p className="mt-3 max-w-[92ch] text-[13.5px] leading-relaxed text-ink-2" data-part="proof-sim-caveat">
            {SIM_LABEL}, not a promise: demand was assumed, and LP books did lose money in the worst runs. &quot;Underfunded&quot; here is a simulated
            pool whose claims were larger than its own vault; &quot;loss beyond seed&quot; is an LP losing more than it put in. Neither happened in any
            run of either rule set. The live count above is a different thing, read from devnet.
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
            Where it comes from: <RepoPath path={SIM_DOC} sourceUrl={sourceUrl} part="proof-sim-doc" />
          </p>
        </Block>
      </section>
    </div>
  );
}
