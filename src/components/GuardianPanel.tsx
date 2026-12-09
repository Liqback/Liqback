"use client";

/**
 * F5 Guardian on Get Covered: a switch, what it will do and its caps, then (while on) the
 * "GUARDIAN ARMED · watching N positions · tab must stay open" strip, the watched positions, a
 * "Cover all" button, the action log and Stop. With the sample position loaded, a DEMO TOOL opens
 * simulated 25x SOL longs for Guardian to arm. Logic: src/lib/guardian/*; numbers: src/config/guardian.ts.
 */
import { GUARDIAN } from "@/config/guardian";
import { DECLUTTER_N2, solscanTx } from "@/lib/config";
import { fmtClock, fmtCountdown, fmtUsd } from "@/lib/format";
import { useApp } from "@/lib/app-context";
import { GUARDIAN_ROW_LABEL, guardianRowNote } from "@/lib/folds";
import { positionLabel, useGuardian } from "@/lib/guardian/use-guardian";
import { isAssetCapRefusal, poolFullText, roomWait, waitingForRoomLabel } from "@/lib/engine/pool-full";
import { GUARDIAN_DEMO_KEY } from "@/lib/policy-face";
import { Fold } from "./Fold";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function GuardianPanel({ mode, authority, venue = "phoenix" }: { mode: "demo" | "live"; authority: string | null; venue?: "phoenix" | "hyperliquid" | "jupiter" }) {
  const { now, keeper } = useApp();
  const g = useGuardian({ mode, authority, venue });
  // Finding 9: rows a per-asset cap holds back, with when room comes back.
  const waits = new Map(
    g.watched.map((w) => [w.key, roomWait(g.log, { key: w.key, symbol: w.position.symbol, simulated: w.simulated, covered: w.covered }, keeper?.markets, now)]),
  );
  const coverable = g.watched.filter((w) => !w.covered && w.position.liqPrice != null);
  const allWaiting = coverable.length > 0 && coverable.every((w) => waits.get(w.key) != null);
  // The alert says the same thing as the row: full until a time, not the keeper's cap arithmetic.
  const latestWait = g.latest && isAssetCapRefusal(g.latest.reason) ? waits.get(g.latest.positionKey) : null;
  const latestReason =
    g.latest && latestWait ? poolFullText(g.watched.find((w) => w.key === g.latest!.positionKey)?.position.symbol ?? "This", latestWait.closesAt, now) : g.latest?.reason;
  if (mode === "live" && !authority) return null;

  const caps = [
    `≤ ${GUARDIAN.MAX_PER_HOUR} covers an hour`,
    `≤ ${GUARDIAN.MAX_PER_DAY} a day`,
    `≤ $${g.maxPremiumUsdDay} of premium a day`,
    `≤ ${GUARDIAN.MAX_PREMIUM_MULTIPLE}× a position's first premium`,
    `holds under $${GUARDIAN.MIN_BALANCE_USD} mUSDC or while new cover is paused`,
  ];

  const body = (
    <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="label">Guardian</span>
            <h3 className="font-display mt-1 text-[20px] font-bold leading-tight tracking-tight">Automatic cover for every position</h3>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={g.on}
            aria-label="Guardian"
            data-part="guardian-switch"
            className={`key ${g.on ? "key-primary" : "key-outline"} shrink-0 px-4 py-2.5 text-[14px]`}
            onClick={g.on ? g.turnOff : g.turnOn}
          >
            {g.on ? "On" : "Off"}
          </button>
        </div>

        <p className="mt-3 max-w-[760px] text-[13.5px] leading-snug text-ink-2">
          Turn it on and Liqback buys cover for you: on each new position, and on any position without cover that comes within{" "}
          {GUARDIAN.RISKY_LIQ_DISTANCE * 100}% of its liquidation price. Each cover is a {GUARDIAN.DURATION} window on {GUARDIAN.COVER_PCT}% of the
          margin, paid from this browser&apos;s wallet, at the same quote as the Activate button. It works only while this tab stays open.
        </p>
        <p data-part="guardian-caps" className="mono mt-2 text-[11px] leading-snug text-ink-3">
          Caps: {caps.join(" · ")}. On for 24 hours at most.
        </p>

        {g.on && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border-[1.5px] border-ink bg-orange px-3 py-2.5 text-ink">
            <span data-part="guardian-strip" className="mono text-[12px] font-bold uppercase tracking-wider">
              GUARDIAN ARMED · watching {plural(g.watched.length, "position")} · tab must stay open
            </span>
            <button type="button" className="key key-on-orange px-3 py-1.5 text-[12.5px]" data-part="guardian-stop" onClick={g.turnOff}>
              Stop Guardian
            </button>
          </div>
        )}
        {g.on && (g.busy || g.hold || g.otherTab) && (
          <p data-part="guardian-status" className="mono mt-2 text-[11px] leading-snug text-ink-2">
            {g.busy ? `Covering ${g.busy}…` : g.otherTab ? "Running in another tab: this tab only watches." : `Holding: ${g.hold}`}
          </p>
        )}

        {g.latest && (
          <p role="alert" data-part="guardian-alert" className={`mt-3 rounded-lg border-[1.5px] px-3 py-2 text-[13px] leading-snug ${g.latest.kind === "armed" ? "border-green text-ink" : "border-ink/40 text-ink-2"}`}>
            {g.latest.kind === "armed"
              ? `Guardian armed cover on ${g.latest.label}${g.latest.simulated ? " (simulated)" : ""}: ${fmtUsd(g.latest.premiumUsd)} premium.`
              : `Guardian skipped ${g.latest.label}${g.latest.simulated ? " (simulated)" : ""}: ${latestReason}`}
          </p>
        )}

        {g.on && g.watched.length === 0 && (
          <p data-part="guardian-empty" className="mono mt-3 text-[11px] leading-snug text-ink-3">
            {mode === "demo" ? "No simulated positions yet: open one with the demo tool below." : `No open positions on this ${venue === "hyperliquid" ? "Hyperliquid" : venue === "jupiter" ? "Jupiter" : "Phoenix"} account right now.`}
          </p>
        )}

        {g.watched.length > 0 && (
          <ul className="mt-4 divide-y divide-ink/15 border-y border-ink/15" aria-label="Watched positions">
            {g.watched.map((w) => (
              <li key={w.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="text-[13.5px] font-medium text-ink">{positionLabel(w.position)}</span>
                  {w.simulated && <span className="badge badge-muted px-1.5 py-[2px] text-[9.5px]">SIMULATED · DEMO</span>}
                  <span className="mono text-[11px] text-ink-3">
                    {w.distance != null ? `liq ${(w.distance * 100).toFixed(1)}% away` : "no liquidation price"}
                  </span>
                </span>
                <span className={`mono text-[11px] ${w.covered ? "text-green" : "text-ink-2"}`}>
                  {w.covered
                    ? "covered"
                    : !g.on
                      ? "not covered"
                      : waits.get(w.key)
                        ? waitingForRoomLabel(waits.get(w.key)!.closesAt)
                        : w.isNew || w.risky
                          ? "Guardian will arm it"
                          : "watching"}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex flex-wrap gap-3">
          {g.on && g.uncovered > 0 && !allWaiting && (
            <button type="button" className="key key-outline px-4 py-2.5 text-[13.5px]" disabled={g.busy !== null} onClick={() => void g.coverAll()}>
              Cover all {plural(Math.min(g.uncovered, GUARDIAN.COVER_ALL_MAX), "position")}
            </button>
          )}
        </div>

        {g.canSimulate && (
          <div className="mt-4 rounded-xl border-[1.5px] border-dashed border-ink/50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="badge">Demo tool</span>
              <span className="mono text-[10.5px] text-ink-3">simulated position · sandbox pools only</span>
            </div>
            <button type="button" className="key key-ink w-full py-3 text-[14px]" onClick={g.simulate}>
              {GUARDIAN_DEMO_KEY}
            </button>
          </div>
        )}

        {g.log.length > 0 && (
          <ol className="mt-4 space-y-1.5" aria-label="Guardian log">
            {g.log.slice(0, 8).map((a) => (
              <li key={a.id} data-part="guardian-log-entry" className="mono text-[11.5px] leading-snug text-ink-2">
                <span className="text-ink-3">{fmtClock(Math.floor(a.ts / 1000))}</span> · {a.label}
                {a.simulated ? " (simulated)" : ""} ·{" "}
                {a.kind === "armed" ? (
                  <>
                    <span className="font-bold text-ink">Guardian armed it: {fmtUsd(a.premiumUsd)} premium</span>
                    {a.endTs != null && a.endTs > now && <span className="text-ink-3"> · window ends in {fmtCountdown(a.endTs - now)}</span>}
                    {a.sig && (
                      <>
                        {" · "}
                        <a href={solscanTx(a.sig)} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                          guardian tx {a.sig.slice(0, 6)}…
                        </a>
                      </>
                    )}
                  </>
                ) : (
                  <span>Skipped: {a.reason}</span>
                )}
              </li>
            ))}
          </ol>
        )}
    </>
  );

  return (
    // DECLUTTER_SPEC G1: below the cards Guardian is one row, "Guardian — automatic cover · Off", that opens on
    // a tap; everything it had is inside, the switch included. It starts open while Guardian is on.
    <section aria-label="Guardian" data-part="guardian" data-tour="guardian" className={`card mt-5 ${DECLUTTER_N2 ? "px-5 py-2 sm:px-7" : "p-5 sm:p-7"}`}>
      <span className="crosshair tl" aria-hidden />
      <span className="crosshair tr" aria-hidden />
      <span className="crosshair bl" aria-hidden />
      <span className="crosshair br" aria-hidden />
      <div className="sm:px-3">
        {DECLUTTER_N2 ? (
          <Fold part="guardian-fold" label={GUARDIAN_ROW_LABEL} note={guardianRowNote(g.on)} defaultOpen={g.on}>
            {body}
          </Fold>
        ) : (
          body
        )}
      </div>
    </section>
  );
}
