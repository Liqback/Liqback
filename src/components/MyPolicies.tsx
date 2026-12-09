"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { alertsOn, alertsSupported, announce, setAlerts } from "@/lib/alerts";
import { useApp } from "@/lib/app-context";
import { policyTotals } from "@/lib/engine/guards";
import { fmtAgo, fmtCountdown, fmtPrice, fmtUsd } from "@/lib/format";
import { WalletReconnect } from "./WalletReconnect";
import type { PolicyReceipt, PolicyStatus } from "@/lib/types";
import { usePolicy } from "@/lib/use-policy";
import { venuesOn } from "@/lib/venues/meta";
import { policyVenue } from "@/lib/policy-face";

const SHORT_STATUS: Record<PolicyStatus, string> = {
  active: "Armed",
  triggered: "Payout locked",
  settling: "Settling",
  claimable: "Claimable",
  claimed: "Claimed",
  expired: "Not touched",
  exited: "Exited",
};

const TONE: Record<PolicyStatus, string> = {
  active: "badge-orange",
  triggered: "badge-orange",
  settling: "",
  claimable: "badge-green",
  claimed: "badge-green",
  expired: "badge-muted",
  exited: "badge-muted",
};

const COLLAPSED = 4;
/** Receipts older than this never raise an alert (a browser reopened days later stays quiet). */
const ALERT_MAX_AGE_SECS = 2 * 86_400;

export const triggerLabel = (p: Pick<PolicyReceipt, "movePct" | "side">): string =>
  p.movePct != null ? `${p.side === "short" ? "+" : "−"}${p.movePct}% move` : "liquidation";

function PolicyRow({ policy, current, onOpen }: { policy: PolicyReceipt; current: boolean; onOpen: (id: string) => void }) {
  const { now } = useApp();
  const v = usePolicy(policy);
  const payout = fmtUsd(v.payoutUsdc);

  // Alert on the transitions a trader would otherwise miss. Only changes seen
  // while this page is open count: nothing fires for history on first load.
  const seen = useRef<PolicyStatus | null>(null);
  useEffect(() => {
    const prev = seen.current;
    seen.current = v.status;
    if (prev == null || prev === v.status || now - policy.createdAt > ALERT_MAX_AGE_SECS) return;
    const name = `${policy.symbol} ${fmtPrice(policy.symbol, policy.strike)}`;
    if (v.status === "triggered") announce(`Liqback triggered: ${payout} locked`, `${name} was touched. Claimable at settlement.`, policy.id);
    else if (v.status === "claimable") announce(`Claim ${payout} now`, `${name} resolved YES on-chain.`, policy.id);
    else if (v.status === "expired") announce("Cover window closed", `${name} was not touched. Your position survived.`, policy.id);
  }, [v.status]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-ink/12 py-3 last:border-0">
      {/* Phone: status and countdown share the first row, the policy gets the full width under them,
          the actions the row after. From `sm` up it is one row in reading order. */}
      <span className={`badge ${TONE[v.status]} order-1 w-[112px] justify-center sm:order-none`}>{SHORT_STATUS[v.status]}</span>

      <div className="order-3 w-full sm:order-none sm:w-auto sm:min-w-[180px] sm:flex-1" data-part="policy-name">
        <div className="font-display text-[15px] font-bold leading-tight text-ink">
          {policy.symbol} {policy.side === "long" ? "↓" : "↑"} <span className="mono">{fmtPrice(policy.symbol, policy.strike)}</span>
          <span className="mono ml-2 text-[11px] font-medium text-ink-3">
            {triggerLabel(policy)}
            {policy.demo ? " · simulated" : ""}
            {/* With more than one venue on, each pool says whose price it follows. */}
            {venuesOn().length > 1 ? (policyVenue(policy) === "hyperliquid" ? " · Hyperliquid" : " · Phoenix") : ""}
          </span>
        </div>
        <div className="mono mt-0.5 text-[11.5px] text-ink-2">
          {v.status === "exited" ? (
            <>sold back · cost {fmtUsd(v.premiumUsdc)} · bought {fmtAgo(policy.createdAt, now)}</>
          ) : (
            <>
              pays <span className="text-green">{payout}</span> · cost {fmtUsd(v.premiumUsdc)} · bought {fmtAgo(policy.createdAt, now)}
            </>
          )}
        </div>
      </div>

      <div className="mono order-2 ml-auto text-right text-[12px] text-ink-2 sm:order-none sm:ml-0 sm:text-left">
        {v.status === "active" && <>closes in {fmtCountdown(v.secondsLeft)}</>}
        {v.status === "triggered" && <>claim opens in {fmtCountdown(v.secondsLeft)}</>}
        {v.status === "settling" && <>keeper is resolving…</>}
        {v.status === "claimed" && <span className="font-bold text-green">+{payout}</span>}
        {v.status === "expired" && <>premium went to underwriters</>}
        {v.status === "exited" && <>sold back for {fmtUsd((policy.proceedsRaw ?? 0) / 1_000_000)}</>}
        {v.status === "claimable" && !v.ownsWallet && <>another wallet holds this cover</>}
      </div>

      <div className="order-4 ml-auto flex items-center gap-2 sm:order-none">
        {/* Bought with the visitor's own wallet, and a reload put the page back on the test wallet: offer the way back. */}
        {!v.ownsWallet && v.status !== "claimed" && v.status !== "expired" && v.status !== "exited" && <WalletReconnect wallet={policy.wallet} />}
        {v.status === "claimable" && v.ownsWallet && (
          <button type="button" data-avoid-overlay="claim" className="key key-primary px-3.5 py-2 text-[12.5px]" onClick={() => void v.claim()} disabled={v.busy !== null}>
            {v.busy === "claim" ? "Claiming…" : `Claim ${payout}`}
          </button>
        )}
        {!current && (
          <button type="button" className="key key-outline px-3 py-2 text-[12px]" onClick={() => onOpen(policy.id)}>
            Open
          </button>
        )}
        <Link
          href={`/cover/${policy.market}`}
          className="mono text-[11.5px] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
        >
          page ↗
        </Link>
      </div>
      {v.error && (
        <p role="alert" className="order-5 w-full text-[12.5px] text-red sm:order-none">
          {v.error}
        </p>
      )}
    </li>
  );
}

/** Every policy this browser has bought: live status, one-tap claim, and what cover has cost versus paid. */
export function MyPolicies({ currentId, onOpen }: { currentId: string | null; onOpen: (id: string) => void }) {
  const { policies } = useApp();
  const [all, setAll] = useState(false);
  const [alerts, setAlertsState] = useState(false);
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    setSupported(alertsSupported());
    setAlertsState(alertsOn());
  }, []);

  const sorted = useMemo(() => [...policies].sort((a, b) => b.createdAt - a.createdAt), [policies]);
  const totals = useMemo(() => policyTotals(policies), [policies]);

  if (sorted.length === 0) return null;
  const shown = all ? sorted : sorted.slice(0, COLLAPSED);
  const net = totals.net;

  return (
    <section className="card mt-5 p-5" aria-label="My policies">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-baseline gap-3">
          <span className="label">My policies</span>
          <span className="mono text-[10.5px] text-ink-3">{sorted.length} on this browser</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <dl className="mono flex flex-wrap items-center gap-x-4 text-[11px] text-ink-3">
            <div className="flex gap-1.5">
              <dt>PREMIUMS</dt>
              <dd className="font-bold text-ink">{fmtUsd(totals.paid)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>PAID OUT</dt>
              <dd className="font-bold text-green">{fmtUsd(totals.received)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>NET</dt>
              <dd className={`font-bold ${net >= 0 ? "text-green" : "text-ink"}`}>
                {net >= 0 ? "+" : ""}
                {fmtUsd(net)}
              </dd>
            </div>
          </dl>
          {supported && (
            <button
              type="button"
              className="key key-outline px-3 py-1.5 text-[11.5px]"
              aria-pressed={alerts}
              onClick={() => void setAlerts(!alerts).then(setAlertsState)}
              title="Get a system notification when cover is touched or a claim opens, even with this tab in the background."
            >
              {alerts ? <Bell size={13} aria-hidden /> : <BellOff size={13} aria-hidden />} Alerts {alerts ? "on" : "off"}
            </button>
          )}
        </div>
      </div>

      <ul className="mt-2 flex flex-col">
        {shown.map((p) => (
          <PolicyRow key={p.id} policy={p} current={p.id === currentId} onOpen={onOpen} />
        ))}
      </ul>
      {sorted.length > COLLAPSED && (
        <button type="button" className="mono mt-2 text-[11.5px] text-ink-2 underline underline-offset-2" onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </section>
  );
}
