"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { checkAnyPosition, declaredFromReceipt, declaredPosition, type AnyPositionDraft } from "@/lib/any-position";
import { useApp } from "@/lib/app-context";
import { isSolanaAddress } from "@/lib/engine/guards";
import { anchorIsStale, demoPosition, policyPosition, withTick, type DemoAnchor } from "@/lib/engine/liq";
import type { RealTraderSource } from "@/lib/engine/real-trader";
import { isRetrying, nextReadMs, positionsInHand, READ_EVERY_MS, type KeptRead, type LiveRead } from "@/lib/engine/live-read";
import { renewDecision } from "@/lib/engine/renew";
import { MAX_LIQ_DISTANCE, defaultTrigger, liqDistance, moveOptions, type Trigger } from "@/lib/engine/strikes";
import { modeDuration, modeLiqOk, modeMoveChoices } from "@/lib/risk/modes";
import type { PortfolioRow } from "@/lib/portfolio";
import { receiptHeadline, receiptLine } from "@/lib/policy-face";
import type { CoverPct, DurationPreset, PerpPosition, Side, Sym } from "@/lib/types";
import { useCover } from "@/lib/use-cover";
import { useCoverLink } from "@/lib/use-cover-link";
import { setAlertHold } from "@/lib/trigger/store";
import { usePolicy } from "@/lib/use-policy";
import { bringIntoView } from "@/lib/viewport";
import { isEvmAddress, positionsUrl, positionVenue, VENUE_META, venueOfAccount, venuesOn } from "@/lib/venues/meta";
import { hlTick, saleVenue } from "@/lib/venues/hl-sale";
import type { VenueId } from "@/lib/types";
import { BasisBox } from "./AnyPosition";
import { CoverCard } from "./CoverCard";
import { GuardianPanel } from "./GuardianPanel";
import { MyPolicies } from "./MyPolicies";
import { PortfolioPanel } from "./PortfolioPanel";
import { PositionCard, type WickOverlay } from "./PositionCard";
import { ShareCard } from "./ShareCard";

const ANCHOR_KEY = "airbag.demo.anchor.v1";
const CURRENT_KEY = "airbag.current-policy.v1";
const RENEW_KEY = "airbag.renew.v1";
/** A renewal never pays more than this multiple of the first premium. */
const RENEW_MAX_PREMIUM_MULTIPLE = 1.5;
/** A window that closed longer ago than this is not renewed (the tab was away). */
const RENEW_MAX_GAP_SECS = 10 * 60;

/** Auto-renew: rebuy the same cover when a window closes untouched. */
interface RenewPlan {
  left: number;
  /** Set from the first premium paid under this plan. */
  maxPremiumUsdc: number | null;
}

/**
 * Where the position on the card comes from: the simulated perp, a public Phoenix trader, a pasted wallet, or
 * (Any position mode, src/config/any-position.ts, offered only with it on) a position the trader typed in.
 */
export type PositionMode = "demo" | "real" | "live" | "any";

/** "Try a real trader" found nothing to open: said calmly, and the simulated position stays. */
export interface RealTraderNote {
  reason: "none-open" | "phoenix-down";
  text: string;
}
const REAL_NONE_OPEN =
  "None of the public Phoenix traders on our short list has an open SOL, BTC or ETH perp with a liquidation price right now, so you are on the simulated position.";
const REAL_PHOENIX_DOWN = "Phoenix is not answering right now, so you are on the simulated position. Nothing was made up in its place.";

const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

/**
 * The instrument, and on the home page the first screen around it. From `lg` up: the hero (`lead`) with
 * the cover card beside it, then the one-row tape (`ticker`), then the position and its chart across the
 * page. Below `lg` it is one column in reading order: hero, tape, position, cover.
 *
 * `ticker` may be a function of the asset on screen (the position's; SOL for the demo position before its
 * first price; null while a wallet lookup has nothing selected), so the circuit-breaker banner in it shows
 * for that asset only (DECLUTTER_SPEC B1).
 */
export function ProtectView({ lead, ticker }: { lead?: ReactNode; ticker?: ReactNode | ((asset: Sym | null) => ReactNode) } = {}) {
  const { prices, policies, setHistorySymbol, now, burner, keeper, funding, walletKind, setShownVenue } = useApp();
  const requestFunds = funding.request;
  const [mode, setMode] = useState<PositionMode>("demo");
  /** Side of the simulated position. Long is the default and the demo video's path. */
  const [demoSide, setDemoSide] = useState<Side>("long");
  const [realBusy, setRealBusy] = useState(false);
  const [realNote, setRealNote] = useState<RealTraderNote | null>(null);
  /** Where the real trader on the card came from (the route's `source`), so the card says the true thing. */
  const [realSource, setRealSource] = useState<RealTraderSource>("list");
  // The pick's positions are all under the margin cover needs (tier 3): the card says so, read-only.
  const [realTooSmall, setRealTooSmall] = useState(false);
  const [authority, setAuthority] = useState("");
  /** The venue the pasted address is read on. Phoenix unless another venue is switched on and picked (src/config/venues.ts). */
  const [venue, setVenue] = useState<VenueId>("phoenix");
  const venues = useMemo(() => venuesOn(), []);
  /** The address in the field is one this venue reads. */
  const isAccount = VENUE_META[venue].isAccount;
  /** Any position mode: the position last typed in and put on the card. Kept in this tab only. */
  const [anyApplied, setAnyApplied] = useState<AnyPositionDraft | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [duration, setDuration] = useState<DurationPreset>("5m");
  const [coverPct, setCoverPct] = useState<CoverPct>(100);
  /** The trader's own trigger pick for one position; until they pick, the position's default applies. */
  const [triggerPick, setTriggerPick] = useState<{ id: string; trigger: Trigger } | null>(null);
  const [anchor, setAnchor] = useState<DemoAnchor | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [wickStart, setWickStart] = useState<number | null>(null);
  /** When the "payout locked" phase begins: never before the keeper has recorded the touch. */
  const [lockAt, setLockAt] = useState<number | null>(null);
  const [clock, setClock] = useState(0);
  const [renew, setRenewState] = useState<RenewPlan | null>(null);
  const [renewNote, setRenewNote] = useState<string | null>(null);
  const renewing = useRef<"idle" | "waiting" | "sending">("idle");
  const renewWaitSince = useRef(0);

  /** True once the saved anchor and current policy have been read back: nothing may be decided before. */
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    setAnchor(readJson<DemoAnchor>(ANCHOR_KEY));
    setCurrentId(readJson<string>(CURRENT_KEY));
    setRenewState(readJson<RenewPlan>(RENEW_KEY));
    setRestored(true);
  }, []);

  const setRenew = useCallback((plan: RenewPlan | null) => {
    setRenewState(plan);
    try {
      if (plan && plan.left > 0) localStorage.setItem(RENEW_KEY, JSON.stringify(plan));
      else localStorage.removeItem(RENEW_KEY);
    } catch {
      // non-fatal
    }
  }, []);

  const policy = useMemo(() => policies.find((x) => x.id === currentId) ?? null, [policies, currentId]);
  const policyView = usePolicy(policy);

  // ---- demo anchor: fixed entry, live mark -------------------------------
  const sol = prices.SOL;
  useEffect(() => {
    // Not before the saved state is back. This view is mounted again on every return from Underwrite,
    // with a price already in hand: deciding then, on the empty first render, re-opened the position
    // at the current price each time and moved the liquidation line under an armed policy.
    if (!restored || !sol || policy) return;
    if (anchorIsStale(anchor, sol.mark, now, demoSide)) {
      const next = { entryPrice: sol.mark, openedAt: now };
      setAnchor(next);
      try {
        localStorage.setItem(ANCHOR_KEY, JSON.stringify(next));
      } catch {
        // non-fatal
      }
    }
  }, [restored, sol, anchor, policy, now, demoSide]);

  // ---- live Phoenix positions (read-only) ---------------------------------
  const {
    data: live,
    isLoading: liveLoading,
    mutate: readLiveAgain,
  } = useSWR<LiveRead>(
    // A malformed address never leaves the browser.
    // Any position mode reads no account: only a pasted wallet or a real trader is read, on the venue picked.
    (mode === "live" || mode === "real") && isAccount(authority) ? positionsUrl(venue, authority) : null,
    (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<LiveRead>),
    { refreshInterval: READ_EVERY_MS, keepPreviousData: true },
  );
  /** The last good read, so one poll that Phoenix turns away does not blank the list being chosen from. */
  const [kept, setKept] = useState<KeptRead | null>(null);
  useEffect(() => {
    if (live?.ok && live.authority) setKept({ authority: live.authority, positions: live.positions ?? [], at: Date.now() });
  }, [live]);
  const livePositions = useMemo(
    // The answer in hand must be for the wallet now asked about: the previous wallet's answer stays
    // in hand while the next one loads.
    () => (isAccount(authority) ? positionsInHand(live, authority, kept, Date.now()) : null),
    [live, authority, kept, isAccount],
  );
  const liveWaiting = isAccount(authority) && isRetrying(live, authority);
  // "Phoenix is busy" is answered by asking again in a few seconds: not in ten, and not by the
  // visitor. A timer of our own, because SWR's polling takes its interval when the wallet is first
  // asked about and after each poll of its own: a first read that was turned away would still wait
  // the full ten seconds. (A function given to `refreshInterval` inline is worse: SWR restarts its
  // timer whenever that value changes identity, and this view renders more often than any interval.)
  const retryMs = liveWaiting ? nextReadMs(live) : 0;
  useEffect(() => {
    if (!retryMs) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void readLiveAgain();
    }, retryMs);
    return () => clearInterval(t);
  }, [retryMs, readLiveAgain]);
  useEffect(() => {
    if (mode === "demo" || mode === "any" || !livePositions || policy) return;
    if (!livePositions.some((x) => x.id === selectedId)) {
      setSelectedId(livePositions[0]?.id ?? null);
    }
  }, [mode, livePositions, selectedId, policy]);

  // A policy is shown beside the position it was bought for. Opening one (after a reload, or from
  // My policies) puts the source back to where that position lives; a reload used to leave a policy
  // bought on a Phoenix position beside the simulated one.
  const policyId = policy?.id ?? null;
  useEffect(() => {
    if (!policy) return;
    if (policy.positionSource === "simulated") {
      setMode("demo");
      setDemoSide(policy.side);
      return;
    }
    if (policy.positionSource === "declared") {
      // A typed-in position: back in its form as it was typed (the receipt keeps the figures, not the text).
      setMode("any");
      setAnyApplied({
        symbol: policy.symbol,
        side: policy.side,
        liq: policy.liqPrice != null ? String(policy.liqPrice) : "",
        margin: String(policy.collateralUsd),
        entry: policy.entryPrice != null && policy.entryPrice > 0 ? String(policy.entryPrice) : "",
        leverage: policy.leverage > 0 ? String(policy.leverage) : "",
      });
      return;
    }
    setMode("live");
    // A policy's position is read on the venue it was bought on: Hyperliquid's for a "hyperliquid-live" receipt.
    setVenue(policy.positionSource === "hyperliquid-live" ? "hyperliquid" : policy.positionSource === "jupiter-live" ? "jupiter" : "phoenix");
    if (policy.positionAuthority) {
      setAuthority(policy.positionAuthority);
      if (policy.positionId) setSelectedId(policy.positionId);
    }
  }, [policyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Any position mode: the typed figures checked against the live Phoenix mark (the keeper's own strike rules).
  // The window picked, not SURGE's: in SURGE the cover card says so itself.
  const anyTick = anyApplied ? prices[anyApplied.symbol] : undefined;
  const anyCheck = useMemo(
    () => (mode === "any" && anyApplied && !policy ? checkAnyPosition(anyApplied, anyTick?.mark ?? null, duration) : null),
    [mode, anyApplied, anyTick?.mark, duration, policy],
  );

  const position = useMemo<PerpPosition | null>(() => {
    if (policy?.positionSource === "declared") return declaredFromReceipt(policy, prices[policy.symbol]);
    if (policy) {
      return policyPosition({
        policy,
        // Only a read of the policy's own wallet can say its position is gone.
        live:
          policy.positionAuthority && policy.positionAuthority.toLowerCase() === authority.trim().toLowerCase() && mode !== "demo" ? livePositions : null,
        // Its own venue's price: Hyperliquid's mark as the keeper last read it, for a Hyperliquid policy.
        // Jupiter's oracle as the keeper last read it, for a Jupiter policy.
        tick:
          policy.positionSource === "hyperliquid-live"
            ? hlTick(keeper, policy.symbol)
            : policy.positionSource === "jupiter-live"
              ? hlTick(keeper, policy.symbol, "jupiter")
              : prices[policy.symbol],
        anchor,
      });
    }
    if (mode === "demo") return sol && anchor ? demoPosition(anchor, sol.mark, sol.oracle, demoSide) : null;
    if (mode === "any") {
      return anyApplied && anyCheck?.ok && anyTick ? declaredPosition({ symbol: anyApplied.symbol, side: anyApplied.side, ...anyCheck }, anyTick) : null;
    }
    const lp = livePositions?.find((x) => x.id === selectedId) ?? null;
    // The site's live prices are Phoenix's: another venue's position keeps the marks its own read gave.
    return lp ? (positionVenue(lp) === "phoenix" ? withTick(lp, prices[lp.symbol]) : lp) : null;
  }, [mode, sol, anchor, policy, livePositions, selectedId, prices, authority, demoSide, keeper, anyApplied, anyCheck, anyTick]);

  useEffect(() => {
    if (position) setHistorySymbol(position.symbol);
  }, [position?.symbol, setHistorySymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- trigger: the liquidation line, or a % move from the live price ------
  const liqDist = position ? liqDistance(position.side, position.markPrice, position.liqPrice) : null;
  // A live position's triggers must also clear the 1% halt zone (1.5% for 5m Fast): REGIME_BACKTEST §5 item 2.
  const liveTriggers = position != null && position.source !== "simulated";
  // RISK_MODES_V2 (PAUSE_REDUCTION_SPEC §4.5): the asset's mode on /state. In SURGE a live position is
  // sold 1-hour cover only, with its trigger at least 4% from the price; the window picked comes back after.
  // Phoenix's modes only: a Hyperliquid position answers to Hyperliquid's risk view, which has none.
  // The hero and the footer name the venue of the position on screen ("Liqback for Hyperliquid").
  const shownVenue: VenueId = position ? positionVenue(position) : "phoenix";
  useEffect(() => {
    setShownVenue(shownVenue);
    return () => setShownVenue("phoenix");
  }, [shownVenue, setShownVenue]);
  const liveMode = position && liveTriggers && positionVenue(position) === "phoenix" ? (keeper?.risk?.[position.symbol]?.mode?.mode ?? null) : null;
  const saleDuration = modeDuration(duration, liveMode);
  const liqAvailable = liqDist != null && liqDist > 0 && liqDist <= MAX_LIQ_DISTANCE && modeLiqOk(liqDist, liveMode);
  const moveChoices = useMemo(
    () =>
      // A typed-in position is covered on its own liquidation line only: that line is the whole of what was typed.
      position && position.source !== "declared"
        ? modeMoveChoices(moveOptions(position.side, position.markPrice, position.liqPrice, liveTriggers ? { duration: saleDuration } : undefined), liveMode)
        : [],
    [position?.side, position?.markPrice, position?.liqPrice, liveTriggers, saleDuration, liveMode], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const trigger = useMemo<Trigger>(() => {
    if (!position) return "liq";
    const picked = triggerPick?.id === position.id ? triggerPick.trigger : null;
    const usable = (t: Trigger) => (t === "liq" ? liqAvailable : moveChoices.includes(t));
    if (picked != null && usable(picked)) return picked;
    const d = defaultTrigger(position.side, position.markPrice, position.liqPrice);
    return usable(d) ? d : (moveChoices[moveChoices.length - 1] ?? "liq");
  }, [position?.id, position?.side, position?.markPrice, position?.liqPrice, triggerPick, liqAvailable, moveChoices]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cover is sold on Phoenix positions, and on Hyperliquid's with VENUES.HYPERLIQUID_ENABLED on (its pools settle on
  // Hyperliquid's mark). Any other venue's position is shown, and the cover card says why it has no quote.
  const offVenue = position != null && saleVenue(position) == null;
  const coverPosition = offVenue ? null : position;
  const cover = useCover(policy ? null : coverPosition, saleDuration, coverPct, trigger);

  const setCurrent = useCallback((id: string | null) => {
    setCurrentId(id);
    try {
      if (id) localStorage.setItem(CURRENT_KEY, JSON.stringify(id));
      else localStorage.removeItem(CURRENT_KEY);
    } catch {
      // non-fatal
    }
  }, []);

  const onActivate = useCallback(async () => {
    setRenewNote(null);
    const receipt = await cover.activate();
    if (!receipt) return;
    setCurrent(receipt.id);
    // The first premium under a plan sets the most any renewal may cost.
    if (renew && renew.left > 0 && renew.maxPremiumUsdc == null) {
      setRenew({ ...renew, maxPremiumUsdc: (receipt.premiumRaw / 1_000_000) * RENEW_MAX_PREMIUM_MULTIPLE });
    }
  }, [cover, setCurrent, renew, setRenew]);

  const onRenewCount = useCallback(
    (left: number) => {
      setRenewNote(null);
      renewing.current = "idle";
      setRenew(left > 0 ? { left, maxPremiumUsdc: policy ? (policy.premiumRaw / 1_000_000) * RENEW_MAX_PREMIUM_MULTIPLE : null } : null);
    },
    [setRenew, policy],
  );

  // ---- auto-renew ----------------------------------------------------------
  // 1. The current window closed untouched: put the policy away and re-quote.
  useEffect(() => {
    if (!policy || !renew || renew.left <= 0 || policyView.status !== "expired" || renewing.current !== "idle") return;
    if (now - policy.endTs > RENEW_MAX_GAP_SECS) {
      setRenew(null);
      return;
    }
    renewing.current = "waiting";
    renewWaitSince.current = Date.now();
    setWickStart(null);
    setLockAt(null);
    setCurrent(null);
  }, [policy, renew, policyView.status, now, setCurrent, setRenew]);

  // 2. As soon as the same cover is quoted again, buy it. The burner signs
  //    silently; a connected wallet asks, as it does for any trade.
  useEffect(() => {
    if (renewing.current !== "waiting" || policy || !renew || !position) return;
    const stop = (why: string) => {
      renewing.current = "idle";
      setRenew(null);
      setRenewNote(why);
    };
    // A blocker here is usually temporary (a slow price feed, a keeper restart): wait it out, bounded.
    const decision = renewDecision({
      blocker: cover.blocker,
      waitedSecs: (Date.now() - renewWaitSince.current) / 1000,
      premiumUsdc: cover.quote?.premiumUsdc ?? null,
      ready: cover.stage === "idle" && burner.status === "ready",
      maxPremiumUsdc: renew.maxPremiumUsdc,
    });
    if (decision.action === "stop") return stop(decision.note);
    if (decision.action === "wait") return;
    renewing.current = "sending";
    void cover.activate().then((receipt) => {
      renewing.current = "idle";
      if (!receipt) {
        setRenew(null);
        setRenewNote("Auto-renew stopped: the renewal did not go through.");
        return;
      }
      setCurrent(receipt.id);
      setRenew({ ...renew, left: renew.left - 1 });
    });
  }, [policy, renew, position, cover, burner.status, setCurrent, setRenew]);

  const onSimulate = useCallback(async () => {
    // The candle starts on the tap. "Payout locked" waits for the keeper's
    // receipt: at 1.2s if it is already back, later if devnet is slow.
    const start = Date.now();
    setLockAt(null);
    setWickStart(start);
    // On a phone the key that starts the wick sits a screen below the chart it plays on.
    // A jump, not a glide: the candle is already falling, and the card changes under a glide.
    // The browser's scroll anchoring is held off while the wick plays (see the effect below).
    document.documentElement.style.overflowAnchor = "none";
    bringIntoView(document.getElementById("wick-stage"), { jump: true });
    const proof = await policyView.simulateWick();
    if (!proof) {
      setWickStart(null);
      return;
    }
    setLockAt(Math.max(start + 1200, Date.now()));
  }, [policyView]);

  // ---- position source under a policy ---------------------------------------
  // An open policy keeps its position on the card until it has finished. After that, choosing
  // another source, wallet or position puts the finished policy away (it stays in My policies).
  const policyDone = policy != null && ["expired", "claimed", "exited"].includes(policyView.status);
  const sourceLocked = policy != null && !policyDone;
  const leavePolicy = useCallback((): boolean => {
    if (!policy) return true;
    if (!policyDone) return false;
    setCurrent(null);
    setWickStart(null);
    setLockAt(null);
    return true;
  }, [policy, policyDone, setCurrent]);
  // "Try a real trader": the short list (src/config/real-traders.ts) is walked on the server, and when
  // no account on it holds a position the server looks among the most recent traders on Phoenix; one
  // shared, cached answer, which says where its account came from. The account it names is then read
  // like any pasted wallet. When there is nothing to open, the simulated position stays and the card
  // says why.
  const realAsk = useRef(0);
  const tryRealTrader = useCallback(async () => {
    if (!leavePolicy()) return;
    requestFunds(); // a tap to trade: the wallet gets its test funds now, not on page load

    const ask = ++realAsk.current;
    setRealNote(null);
    setRealBusy(true);
    setMode("real");
    let note: RealTraderNote | null = null;
    try {
      const res = await fetch("/api/phoenix/real-trader", { cache: "no-store" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; authority?: string | null; positionId?: string; source?: string; tier?: number } | null;
      if (ask !== realAsk.current) return;
      if (body?.ok && body.authority && isSolanaAddress(body.authority)) {
        setRealSource(body.source === "recent" ? "recent" : "list");
        setVenue("phoenix");
        setRealTooSmall(body.tier === 3);
        setAuthority(body.authority);
        if (body.positionId) setSelectedId(body.positionId);
        return;
      }
      note = body?.ok ? { reason: "none-open", text: REAL_NONE_OPEN } : { reason: "phoenix-down", text: REAL_PHOENIX_DOWN };
    } catch {
      note = { reason: "phoenix-down", text: REAL_PHOENIX_DOWN };
    } finally {
      if (ask === realAsk.current) setRealBusy(false);
    }
    if (ask !== realAsk.current) return;
    setRealNote(note);
    setMode("demo");
  }, [leavePolicy, requestFunds]);

  const onMode = useCallback(
    (m: PositionMode) => {
      if (m === "real") {
        void tryRealTrader();
        return;
      }
      if (m !== mode && leavePolicy()) {
        realAsk.current++; // a real-trader answer still on its way no longer applies
        setRealBusy(false);
        setRealNote(null);
        setMode(m);
      }
    },
    [mode, leavePolicy, tryRealTrader],
  );
  const onAuthority = useCallback(
    (a: string) => {
      if (!leavePolicy()) return;
      // With more than one venue on, an address is read where it belongs (a 0x address on Hyperliquid); a Solana
      // wallet stays on the venue picked (Phoenix or Pacifica).
      const at = venues.length > 1 ? venueOfAccount(a, venues, venue) : null;
      if (at && at !== venue) setVenue(at);
      setAuthority(at ? VENUE_META[at].normalize(a) : a);
      // A wallet typed over the real trader's is the visitor's own lookup.
      if (mode === "real" && a !== authority) setMode("live");
    },
    [leavePolicy, mode, authority, venues, venue],
  );
  const onVenue = useCallback(
    (v: VenueId) => {
      if ((v === venue && mode !== "any") || !leavePolicy()) return;
      // From the picker's "Any position" entry, a venue goes back to reading a pasted address there.
      if (mode === "any") setMode("live");
      if (v === venue) return;
      setVenue(v);
      // An address of the other venue is not carried over.
      if (!VENUE_META[v].isAccount(authority)) setAuthority("");
    },
    [venue, mode, leavePolicy, authority],
  );
  const onAnyApply = useCallback(
    (d: AnyPositionDraft) => {
      if (!leavePolicy()) return;
      requestFunds(); // a tap to trade, as "Try a real trader" is: the wallet gets its test funds now
      setAnyApplied(d);
    },
    [leavePolicy, requestFunds],
  );
  const onDemoSide = useCallback(
    (s: Side) => {
      if (s !== demoSide && leavePolicy()) setDemoSide(s);
    },
    [demoSide, leavePolicy],
  );
  const onSelect = useCallback(
    (id: string) => {
      if (leavePolicy()) setSelectedId(id);
    },
    [leavePolicy],
  );
  // Cover link (/?wallet=…&symbol=…&autostart=1): the paste flow on that wallet, quote on screen.
  useCoverLink({ ready: restored, authority, livePositions, onMode, onAuthority, onSelect, onDuration: setDuration });

  const onOpenPolicy = useCallback(
    (id: string) => {
      setWickStart(null);
      setLockAt(null);
      setCurrent(id);
      document.getElementById("instrument")?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [setCurrent],
  );

  // ---- Portfolio: the pasted wallet, else the connected wallet (Wallet Standard: Phantom, Solflare, …) ----
  // "Try a real trader" is someone else's wallet: it gets no portfolio of its own.
  const solflareAddress = useMemo(() => (walletKind === "connected" ? (burner.publicKey?.toBase58() ?? null) : null), [walletKind, burner.publicKey]);
  const portfolioWallet = mode === "live" && isSolanaAddress(authority) ? authority : solflareAddress;
  // The card's own read when the card is on that wallet (no second read of Phoenix); else the panel reads it.
  // Phoenix's read only: with another venue picked, the card's positions are that venue's, and the panel reads Phoenix itself.
  const portfolioPositions = portfolioWallet != null && (mode === "live" || mode === "real") && venue === "phoenix" && portfolioWallet === authority ? livePositions : undefined;
  // "Cover this": the same steps as a cover link, through the view's own state, then the quote on screen.
  const onPortfolioCover = useCallback(
    (wallet: string, row: PortfolioRow) => {
      if (!leavePolicy()) return;
      requestFunds(); // a tap to trade, as "Try a real trader"
      realAsk.current++;
      setRealBusy(false);
      setRealNote(null);
      setMode("live");
      setVenue("phoenix"); // Portfolio rows are Phoenix positions
      setAuthority(wallet);
      setSelectedId(row.id);
      setDuration("1h");
      requestAnimationFrame(() => bringIntoView(document.getElementById("cover-quote"), { jump: true }));
    },
    [leavePolicy, requestFunds],
  );

  const onReset = useCallback(() => {
    setCurrent(null);
    setWickStart(null);
    setLockAt(null);
    setAnchor(null);
    try {
      localStorage.removeItem(ANCHOR_KEY);
    } catch {
      // non-fatal
    }
    document.getElementById("instrument")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [setCurrent]);

  // ---- 3-second wick choreography ------------------------------------------
  const animating = wickStart != null && (lockAt == null || clock - lockAt < 2000);
  useEffect(() => {
    if (wickStart == null) return;
    setClock(Date.now());
    const id = setInterval(() => {
      const t = Date.now();
      setClock(t);
      if (lockAt != null && t - lockAt > 2100) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, [wickStart, lockAt]);

  // The trigger moment (components/TriggerMoment) waits for the wick to land: the candle, then the stamp on the
  // card, then 0.9 s later the centred moment with its sound. And no toast of another cover's touch mid-purchase.
  const wickHold = wickStart != null && (lockAt == null || clock - lockAt < 900);
  useEffect(() => setAlertHold("wick", wickHold), [wickHold]);
  useEffect(() => setAlertHold("purchase", cover.stage !== "idle"), [cover.stage]);
  useEffect(
    () => () => {
      setAlertHold("wick", false);
      setAlertHold("purchase", false);
    },
    [],
  );

  // While the wick plays on a phone, its result is added under the chart. Scroll anchoring would
  // answer each addition by pushing the page down by its height, and the chart under the pinned
  // header (measured: 181px). Held off for the few seconds of the wick, then given back.
  useEffect(() => {
    if (!animating) return;
    const root = document.documentElement;
    root.style.overflowAnchor = "none";
    return () => {
      root.style.overflowAnchor = "";
    };
  }, [animating]);

  const wick = useMemo<WickOverlay | null>(() => {
    if (!policy) return null;
    const touch = policyView.touch;
    const payoutUsd = policy.yesRaw / 1_000_000;
    const long = policy.side === "long";
    // What the touch costs the trader: the margin at liquidation, or the loss the chosen move causes.
    const base = {
      lossUsd: policy.coverBaseUsd ?? policy.collateralUsd,
      symbol: policy.symbol,
      side: policy.side,
      movePct: policy.movePct ?? null,
    };
    // Same wick the keeper's simulator records: 4% through spot, never short of the strike.
    const spot = position?.markPrice ?? policy.strike;
    const fallbackLow = long ? Math.min(spot * 0.96, policy.strike) : Math.max(spot * 1.04, policy.strike);
    const settled = policyView.status === "claimed";
    if (wickStart != null) {
      const el = lockAt == null ? -1 : clock - lockAt;
      const phase: 1 | 2 | 3 = el < 0 ? 1 : el < 800 ? 2 : 3;
      return {
        ...base,
        phase,
        lowPx: touch?.price ?? fallbackLow,
        payoutUsd,
        // The amount is there the moment the payout locks: no count-up to wait through.
        counterUsd: payoutUsd,
        simulated: true,
        settled,
        showCandle: true,
        atMs: touch ? touch.ts * 1000 : null,
      };
    }
    const locked = ["triggered", "settling", "claimable", "claimed"].includes(policyView.status) && touch;
    if (!locked) return null;
    return {
      ...base,
      phase: 3,
      lowPx: touch.price,
      payoutUsd,
      counterUsd: payoutUsd,
      simulated: touch.simulated,
      settled,
      showCandle: touch.simulated && now - touch.ts < 600,
      atMs: touch.ts * 1000,
    };
  }, [policy, policyView.touch, policyView.status, wickStart, lockAt, clock, now, position?.markPrice]);

  const strike = policy ? policy.strike : cover.strike;
  const assetOnScreen: Sym | null = position?.symbol ?? (mode === "demo" ? "SOL" : mode === "any" ? (anyApplied?.symbol ?? null) : null);
  const tickerRow = typeof ticker === "function" ? ticker(assetOnScreen) : ticker;
  const showShare = Boolean(policy && wick && wick.phase === 3 && (!animating || (lockAt != null && clock - lockAt > 1700)));

  return (
    <div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(400px,460px)] lg:gap-x-12 lg:gap-y-6">
        {/* The hero sits at a set height beside the cover card, not at the card's middle: the card grows and
            shrinks with its quote, and the headline must not move with it. */}
        {lead && <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:self-start lg:pt-[clamp(24px,7vh,80px)]">{lead}</div>}
        {ticker && <div className="min-w-0 lg:col-span-2 lg:row-start-2">{tickerRow}</div>}
        {/* `#protect` is where "Try it now" lands on a one-column page: the position, with the cover card after it.
            On a phone the pinned bar carries the jump row too (D9): land the Cover jump clear of it. */}
        <div id="protect" className={`flex min-w-0 lg:col-span-2 ${ticker ? "lg:row-start-3" : "lg:row-start-2"}`} data-tour="position">
          <PositionCard
            position={position}
            strike={strike}
            armed={Boolean(policy) && policyView.status === "active"}
            wick={wick}
            mode={mode}
            onMode={onMode}
            demoSide={demoSide}
            onDemoSide={onDemoSide}
            realBusy={realBusy}
            realNote={realNote}
            realSource={realSource}
            realTooSmall={mode === "real" && realTooSmall}
            onRetryReal={() => void tryRealTrader()}
            sourceLocked={sourceLocked}
            authority={authority}
            onAuthority={onAuthority}
            venue={venue}
            venues={venues}
            onVenue={onVenue}
            livePositions={livePositions}
            liveError={
              authority && !isAccount(authority)
                ? venue === "phoenix"
                  ? "That is not a Solana wallet address. Paste the 32–44 character public key of the Phoenix trader."
                  : VENUE_META[venue].badAddress
                : live && !live.ok && !liveWaiting
                  ? (live.error ?? "Could not read Phoenix.")
                  : null
            }
            // Said only while there is nothing to show: with the last read still up, the wait is not news.
            liveNote={liveWaiting && !livePositions ? (live?.error ?? `${VENUE_META[venue].name} is busy. Reading again in a few seconds.`) : null}
            liveLoading={liveLoading}
            onSelect={onSelect}
            anyApplied={anyApplied}
            anyCheck={anyCheck}
            onAnyApply={onAnyApply}
          />
        </div>
        <div className="flex min-w-0 lg:col-start-2 lg:row-start-1">
          <div className="flex w-full flex-col" id="cover-quote" data-tour="cover">
            <CoverCard
              position={coverPosition}
              venueHold={offVenue && position ? VENUE_META[positionVenue(position)].coverHold : null}
              cover={cover}
              duration={saleDuration}
              onDuration={setDuration}
              mode={liveMode}
              coverPct={coverPct}
              onCoverPct={setCoverPct}
              trigger={trigger}
              onTrigger={(t) => position && setTriggerPick({ id: position.id, trigger: t })}
              moveChoices={moveChoices}
              liqAvailable={liqAvailable}
              renewLeft={renew?.left ?? 0}
              onRenew={onRenewCount}
              renewNote={renewNote}
              policy={policy}
              policyView={policyView}
              onActivate={() => void onActivate()}
              onSimulate={() => void onSimulate()}
              onReset={onReset}
              wickPlaying={animating}
              onSandbox={() => onMode("demo")}
              demoSide={mode === "demo" && !sourceLocked ? demoSide : null}
              onDemoSide={onDemoSide}
              basisNote={
                position?.source === "declared" && !policy ? (
                  <BasisBox symbol={position.symbol} side={position.side} strike={cover.strike} liqPrice={position.liqPrice} />
                ) : null
              }
            />
          </div>
        </div>
      </div>

      <PortfolioPanel
        wallet={portfolioWallet}
        positions={portfolioPositions}
        givenFailed={portfolioPositions !== undefined && live != null && !live.ok && !liveWaiting}
        locked={sourceLocked}
        onCover={onPortfolioCover}
        onOpenPolicy={onOpenPolicy}
      />

      {showShare && policy && (
        <section className="mt-5" aria-label="Payout share card">
          <div className="card px-2 py-5 sm:p-7">
            <span className="crosshair tl" aria-hidden />
            <span className="crosshair tr" aria-hidden />
            <span className="crosshair bl" aria-hidden />
            <span className="crosshair br" aria-hidden />
            <div className="grid grid-cols-1 items-center gap-6 px-3 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <span className="label">Receipt</span>
                {/* Nothing is "paid" until the claim lands (finding 5): locked first, paid after. */}
                <h3 className="font-display mt-2 text-[24px] font-bold leading-tight tracking-tight" data-part="receipt-headline">
                  {receiptHeadline({ claimed: policyView.status === "claimed", movePct: policy.movePct })}
                </h3>
                <p className="mt-3 text-[14px] leading-relaxed text-ink-2" data-part="receipt-line">
                  {receiptLine({
                    claimed: policyView.status === "claimed",
                    payoutUsdc: policy.yesRaw / 1_000_000,
                    secsLeft: policy.endTs - now,
                    simulated: Boolean(policyView.touch?.simulated),
                  })}
                </p>
              </div>
              <div className="lg:col-span-8">
                <ShareCard
                  policy={policy}
                  touch={policyView.touch}
                  liqPrice={
                    position?.liqPrice != null && Math.abs(position.liqPrice - policy.strike) / policy.strike <= 0.2
                      ? position.liqPrice
                      : null
                  }
                  onInsureAnother={onReset}
                />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* "Try a real trader" is read like a pasted wallet, so Guardian treats it as live (still only with its toggle on). */}
      <GuardianPanel
        mode={mode === "demo" ? "demo" : "live"}
        venue={venue === "hyperliquid" || venue === "jupiter" ? venue : "phoenix"}
        authority={
          // A typed-in position (Any position mode) has no account for Guardian to watch.
          mode === "demo" || mode === "any"
            ? null
            : venue === "phoenix" && isSolanaAddress(authority)
              ? authority
              : // Guardian watches a Hyperliquid account only where its cover is sold (VENUES.HYPERLIQUID_ENABLED).
                venue === "hyperliquid" && venues.includes("hyperliquid") && saleVenue({ source: "hyperliquid-live" }) && isEvmAddress(authority)
                ? authority.trim().toLowerCase()
                : // A Jupiter account the same way (VENUES.JUPITER_ENABLED): a Solana wallet.
                  venue === "jupiter" && venues.includes("jupiter") && saleVenue({ source: "jupiter-live" }) && isSolanaAddress(authority)
                  ? authority.trim()
                  : null
        }
      />
      <MyPolicies currentId={currentId} onOpen={onOpenPolicy} />
    </div>
  );
}
