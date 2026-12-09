"use client";

/**
 * F5 Guardian, in the browser: reads the watched positions every 15 s while the tab is visible,
 * asks the engine what to cover, and buys one cover at a time with the burner. State (on/off, what it
 * did, simulated positions) lives in localStorage so every tab sees the same caps; only the tab that
 * holds the lease buys, so two open tabs never buy twice.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { GUARDIAN, guardianMaxPremiumUsdDay } from "@/config/guardian";
import { alertsOn, announce } from "@/lib/alerts";
import { useApp } from "@/lib/app-context";
import { demoPosition } from "@/lib/engine/liq";
import type { LiveRead } from "@/lib/engine/live-read";
import { fmtUsd } from "@/lib/format";
import { singleFlight } from "@/lib/in-flight";
import type { PerpPosition } from "@/lib/types";
import { guardianBuy } from "./buy";
import { positionsUrl } from "@/lib/venues/meta";
import { hlFeedBlocker, hlSaleHold } from "@/lib/venues/hl-sale";
import {
  candidates,
  coveredByPolicy,
  emptyState,
  guardianRisk,
  holdReason,
  isOn,
  mayHold,
  positionKey,
  premiumAllowed,
  readState,
  renewLease,
  riskHold,
  spend,
  turnedOff,
  turnedOn,
  watch,
  withAction,
  type GuardianAction,
  type GuardianState,
  type Lease,
  type Watched,
} from "./engine";

const KEY = "airbag.guardian.v1";
const LEASE_KEY = "airbag.guardian.lease.v1";

function load(): GuardianState {
  try {
    return readState(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return emptyState();
  }
}

/** Read the latest stored state (another tab may have written it), change it, store it. */
function update(fn: (s: GuardianState) => GuardianState): GuardianState {
  const next = fn(load());
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage full or blocked: this tab still acts on `next`
  }
  return next;
}

function readLease(): Lease | null {
  try {
    const l = JSON.parse(localStorage.getItem(LEASE_KEY) ?? "null") as Lease | null;
    return l && typeof l.tab === "string" && typeof l.until === "number" ? l : null;
  } catch {
    return null;
  }
}

/** Take or renew the lease. Two tabs may both find it free and both write: only the last writer reads itself back. */
function takeLease(tab: string): boolean {
  const now = Date.now();
  if (!mayHold(readLease(), tab, now)) return false;
  try {
    localStorage.setItem(LEASE_KEY, JSON.stringify(renewLease(tab, now)));
  } catch {
    return false;
  }
  return readLease()?.tab === tab;
}

function dropLease(tab: string) {
  try {
    if (readLease()?.tab === tab) localStorage.removeItem(LEASE_KEY);
  } catch {
    // nothing to release
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A browser alert for each thing Guardian does. Guardian only acts in a visible tab, where announce()
 * stays quiet, so a visible tab gets the system notification directly (when the trader turned alerts
 * on); the panel also shows the newest action as an on-page alert.
 */
function alertAction(title: string, body: string, tag: string) {
  if (document.visibilityState !== "visible") return announce(title, body, tag);
  if (!alertsOn()) return;
  try {
    new Notification(title, { body, tag });
  } catch {
    // only a service worker may notify in some browsers: the on-page alert still shows
  }
}

/** How long the newest action stays up as the on-page alert. */
const ALERT_MS = 30_000;

export const positionLabel = (p: PerpPosition) => `${Math.round(p.leverage)}x ${p.side === "long" ? "Long" : "Short"} ${p.symbol}`;

export interface GuardianView {
  on: boolean;
  enabledUntil: number | null;
  watched: Watched[];
  log: GuardianAction[];
  /** Why Guardian is buying nothing right now (caps, balance, regime), when it is on. */
  hold: string | null;
  /** Another open tab holds the lease: this one only watches. */
  otherTab: boolean;
  /** The position being covered right now. */
  busy: string | null;
  /** The newest action, for ALERT_MS after it happened (in every open tab). */
  latest: GuardianAction | null;
  uncovered: number;
  /** Most premium a day, for the profile the keeper reports (src/config/guardian.ts). */
  maxPremiumUsdDay: number;
  canSimulate: boolean;
  turnOn: () => void;
  turnOff: () => void;
  simulate: () => void;
  coverAll: () => Promise<void>;
}

export function useGuardian({
  mode,
  authority,
  venue = "phoenix",
}: {
  mode: "demo" | "live";
  authority: string | null;
  /** Where the account's positions are read: Phoenix, or Hyperliquid or Jupiter (only with that venue's switch on). */
  venue?: "phoenix" | "hyperliquid" | "jupiter";
}): GuardianView {
  const { burner, keeper, prices, policies, addPolicy, refreshKeeper, now } = useApp();
  const tab = useRef(`tab-${Math.random().toString(36).slice(2, 10)}`).current;
  const [state, setState] = useState<GuardianState>(emptyState);
  const [otherTab, setOtherTab] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);
  const sync$ = useRef({ burner, refreshKeeper });
  sync$.current = { burner, refreshKeeper };

  // Storage is the source of truth: read it once, and again whenever another tab writes.
  useEffect(() => {
    const newestArmed = (s: GuardianState) => s.log.find((a) => a.kind === "armed")?.id ?? null;
    const first = load();
    let armed = newestArmed(first);
    setState(first);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return;
      const next = load();
      setState(next);
      // The tab running Guardian just bought cover with this same wallet: this tab's balance and
      // keeper view are stale too, so it reads them again.
      const n = newestArmed(next);
      if (n && n !== armed) {
        void sync$.current.burner.refresh();
        sync$.current.refreshKeeper();
      }
      armed = n;
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // ---- what is watched -------------------------------------------------------
  const { data: live } = useSWR<LiveRead>(
    mode === "live" && authority ? positionsUrl(venue, authority) : null,
    (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<LiveRead>),
    { refreshInterval: GUARDIAN.POLL_MS, keepPreviousData: true },
  );
  const sol = prices.SOL;
  const positions = useMemo<PerpPosition[]>(() => {
    if (mode === "live") return live?.ok && live.authority?.toLowerCase() === authority?.toLowerCase() ? (live.positions ?? []) : [];
    if (!sol) return [];
    return state.sims.map((s) => ({ ...demoPosition({ entryPrice: s.entryPrice, openedAt: s.openedAt }, sol.mark, sol.oracle), id: s.id, authority: `demo-${s.id}` }));
  }, [mode, live, authority, sol, state.sims]);

  const nowMs = now * 1000;
  const coveredKeys = useMemo(() => new Set(positions.filter((p) => coveredByPolicy(p, policies, now)).map(positionKey)), [positions, policies, now]);
  const watched = useMemo(() => watch(positions, state, nowMs, coveredKeys), [positions, state, nowMs, coveredKeys]);
  const on = isOn(state, nowMs);
  const wallet = burner.publicKey?.toBase58() ?? null;
  const balanceUsd = burner.balances?.usdc ?? null;
  const risk = guardianRisk(keeper);
  // The daily premium cap of the profile the keeper reports (decision a): devnet's, or the stricter one.
  // Before the keeper has answered (first paint) it is the cap of the cluster this site was built for.
  const maxPremiumUsdDay = guardianMaxPremiumUsdDay(keeper?.profile);
  const hold = on ? holdReason({ wallet, balanceUsd, risk, spent: spend(state, wallet ?? "", nowMs), maxPremiumUsdDay }) : null;

  // The interval reads these, not a stale closure.
  const live$ = useRef({ positions, coveredKeys, wallet, balanceUsd, risk, burner, keeper, prices, maxPayoutUsdc: keeper?.maxPayoutUsdc ?? 500, maxPremiumUsdDay });
  live$.current = { positions, coveredKeys, wallet, balanceUsd, risk, burner, keeper, prices, maxPayoutUsdc: keeper?.maxPayoutUsdc ?? 500, maxPremiumUsdDay };

  // ---- one pass ----------------------------------------------------------------
  const run = useCallback(
    async (all = false) => {
      if (busyRef.current || document.visibilityState !== "visible") return;
      if (!isOn(load(), Date.now())) return;
      if (!takeLease(tab)) {
        setOtherTab(true);
        return;
      }
      // Let a second tab's write land, then make sure the lease is still ours.
      await sleep(250);
      if (readLease()?.tab !== tab) {
        setOtherTab(true);
        return;
      }
      setOtherTab(false);
      const c = live$.current;
      const client = c.burner.client;
      const owner = c.burner.publicKey;
      if (!client || !owner || !c.wallet) return;
      const first = load();
      const list = candidates(watch(c.positions, first, Date.now(), c.coveredKeys), first, Date.now(), all);
      if (list.length === 0) return;
      busyRef.current = true;
      try {
        for (const t of all ? list : list.slice(0, 1)) {
          // Same checks before every buy, against what every tab has done so far.
          const s = load();
          const at = Date.now();
          if (!isOn(s, at)) break;
          const spent = spend(s, c.wallet, at);
          const maxPremiumUsdDay = live$.current.maxPremiumUsdDay;
          if (holdReason({ wallet: c.wallet, balanceUsd: live$.current.balanceUsd, risk: live$.current.risk, spent, maxPremiumUsdDay })) break;
          if (watch([t.position], s, at, live$.current.coveredKeys)[0]?.covered) continue;
          const label = positionLabel(t.position);
          const base = { id: `${at.toString(36)}-${t.key}`, wallet: c.wallet, positionKey: t.key, label, simulated: t.simulated };
          // A crisis pause on this position's asset (pull-halt), or its volatility still being measured after
          // a keeper restart (live positions only): skip it, and look again in 5 minutes.
          // A Hyperliquid position answers to the keeper's Hyperliquid view (its own refusal and its price's age), never Phoenix's.
          // A Jupiter one to the keeper's Jupiter view the same way.
          const sampled = t.position.source === "hyperliquid-live" ? "hyperliquid" : t.position.source === "jupiter-live" ? "jupiter" : null;
          const paused = sampled
            ? (hlFeedBlocker(live$.current.keeper, t.position.symbol, sampled) ?? hlSaleHold(live$.current.keeper, t.position.symbol, GUARDIAN.DURATION, sampled))
            : riskHold(guardianRisk(live$.current.keeper, t.position.symbol, { simulated: t.simulated }));
          if (paused) {
            setState(update((cur) => withAction(cur, { ...base, ts: Date.now(), kind: "skipped", reason: paused })));
            continue;
          }
          setBusy(label);
          const r = await singleFlight("tx:guardian", () =>
            guardianBuy(t.position, {
              client,
              owner,
              connection: c.burner.connection,
              balanceUsd: live$.current.balanceUsd,
              maxPayoutUsdc: c.maxPayoutUsdc,
              keeper: live$.current.keeper,
              prices: live$.current.prices,
              premiumCheck: (premiumUsd) => premiumAllowed(premiumUsd, { key: t.key, s, spent, maxPremiumUsdDay }),
            }),
          );
          const action: GuardianAction = r.ok
            ? { ...base, ts: Date.now(), kind: "armed", premiumUsd: r.premiumUsd, sig: r.receipt.buySig || undefined, policyId: r.receipt.id, endTs: r.receipt.endTs }
            : { ...base, ts: Date.now(), kind: "skipped", reason: r.reason };
          setState(update((cur) => withAction(cur, action)));
          if (r.ok) {
            addPolicy(r.receipt);
            void c.burner.refresh();
            refreshKeeper();
            alertAction("Guardian armed cover", `${label}: ${fmtUsd(r.premiumUsd)} premium`, `guardian:${t.key}`);
          } else {
            alertAction("Guardian skipped a position", `${label}: ${r.reason}`, `guardian:${t.key}`);
          }
        }
      } finally {
        busyRef.current = false;
        setBusy(null);
      }
    },
    [tab, addPolicy, refreshKeeper],
  );

  // Every 15 s while visible; at once when it is turned on or the watched set changes.
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => void run(), GUARDIAN.POLL_MS);
    return () => clearInterval(t);
  }, [on, run]);
  const watchedKeys = watched.map((w) => w.key).join("|");
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => void run(), 400);
    return () => clearTimeout(t);
  }, [on, watchedKeys, run]);

  // The lease: renewed while on and visible, let go when hidden or closed so another tab can take over.
  useEffect(() => {
    if (!on) return;
    const renew = () => {
      if (document.visibilityState !== "visible") return dropLease(tab);
      setOtherTab(!takeLease(tab));
    };
    renew();
    const t = setInterval(renew, GUARDIAN.LOCK_RENEW_MS);
    document.addEventListener("visibilitychange", renew);
    const leave = () => dropLease(tab);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", renew);
      window.removeEventListener("pagehide", leave);
      dropLease(tab);
    };
  }, [on, tab]);

  const turnOn = useCallback(() => {
    setState(update((s) => turnedOn(s, live$.current.positions.map(positionKey), Date.now())));
  }, []);
  const turnOff = useCallback(() => {
    setState(update(turnedOff));
    dropLease(tab);
  }, [tab]);
  const simulate = useCallback(() => {
    const mark = prices.SOL?.mark;
    if (!mark) return;
    const at = Date.now();
    setState(update((s) => ({ ...s, sims: [...s.sims, { id: `sim${at.toString(36)}`, entryPrice: mark, openedAt: at }].slice(-GUARDIAN.MAX_SIMS) })));
  }, [prices.SOL?.mark]);
  const coverAll = useCallback(() => run(true), [run]);

  return {
    on,
    enabledUntil: state.enabledUntil,
    watched,
    log: state.log,
    hold,
    otherTab: on && otherTab,
    busy,
    latest: state.log[0] && nowMs - state.log[0].ts < ALERT_MS ? state.log[0] : null,
    uncovered: watched.filter((w) => !w.covered && w.position.liqPrice != null).length,
    maxPremiumUsdDay,
    canSimulate: mode === "demo" && Boolean(sol),
    turnOn,
    turnOff,
    simulate,
    coverAll,
  };
}
