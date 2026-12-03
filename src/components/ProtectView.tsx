"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { useApp } from "@/lib/app-context";
import { demoPosition, distanceToLiqPct, type DemoAnchor } from "@/lib/engine/liq";
import type { CoverPct, DurationPreset, PerpPosition } from "@/lib/types";
import { useCover } from "@/lib/use-cover";
import { usePolicy } from "@/lib/use-policy";
import { CoverCard } from "./CoverCard";
import { PositionCard, type WickOverlay } from "./PositionCard";
import { ShareCard } from "./ShareCard";

const ANCHOR_KEY = "airbag.demo.anchor.v1";
const CURRENT_KEY = "airbag.current-policy.v1";
const ANCHOR_MAX_AGE_SECS = 15 * 60;

interface LiveResponse {
  ok: boolean;
  positions?: PerpPosition[];
  error?: string;
}

const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export function ProtectView() {
  const { prices, policies, setHistorySymbol, now } = useApp();
  const [mode, setMode] = useState<"demo" | "live">("demo");
  const [authority, setAuthority] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [duration, setDuration] = useState<DurationPreset>("5m");
  const [coverPct, setCoverPct] = useState<CoverPct>(100);
  const [anchor, setAnchor] = useState<DemoAnchor | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [wickStart, setWickStart] = useState<number | null>(null);
  /** When the "payout locked" phase begins: never before the keeper has recorded the touch. */
  const [lockAt, setLockAt] = useState<number | null>(null);
  const [clock, setClock] = useState(0);

  useEffect(() => {
    setAnchor(readJson<DemoAnchor>(ANCHOR_KEY));
    setCurrentId(readJson<string>(CURRENT_KEY));
  }, []);

  const policy = useMemo(() => policies.find((x) => x.id === currentId) ?? null, [policies, currentId]);
  const policyView = usePolicy(policy);

  // ---- demo anchor: fixed entry, live mark -------------------------------
  const sol = prices.SOL;
  useEffect(() => {
    if (!sol || policy) return;
    const stale =
      !anchor ||
      now - anchor.openedAt > ANCHOR_MAX_AGE_SECS ||
      (() => {
        const d = distanceToLiqPct("long", sol.mark, anchor.entryPrice * 0.96);
        return d == null || d < 2.5 || d > 5.5;
      })();
    if (stale) {
      const next = { entryPrice: sol.mark, openedAt: now };
      setAnchor(next);
      try {
        localStorage.setItem(ANCHOR_KEY, JSON.stringify(next));
      } catch {
        // non-fatal
      }
    }
  }, [sol, anchor, policy, now]);

  // ---- live Phoenix positions (read-only) ---------------------------------
  const { data: live, isLoading: liveLoading } = useSWR<LiveResponse>(
    mode === "live" && authority ? `/api/phoenix/position?authority=${encodeURIComponent(authority)}` : null,
    (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<LiveResponse>),
    { refreshInterval: 10_000, keepPreviousData: true },
  );
  const livePositions = live?.ok ? (live.positions ?? []) : null;
  useEffect(() => {
    if (mode !== "live" || !livePositions) return;
    if (!livePositions.some((x) => x.id === selectedId)) {
      setSelectedId(livePositions.find((x) => x.liqPrice != null)?.id ?? null);
    }
  }, [mode, livePositions, selectedId]);

  const position = useMemo<PerpPosition | null>(() => {
    if (mode === "demo") return sol && anchor ? demoPosition(anchor, sol.mark, sol.oracle) : null;
    const lp = livePositions?.find((x) => x.id === selectedId) ?? null;
    if (!lp) return null;
    const t = prices[lp.symbol];
    return t ? { ...lp, markPrice: t.mark, oraclePrice: t.oracle, distanceToLiqPct: distanceToLiqPct(lp.side, t.mark, lp.liqPrice) } : lp;
  }, [mode, sol, anchor, livePositions, selectedId, prices]);

  useEffect(() => {
    if (position) setHistorySymbol(position.symbol);
  }, [position?.symbol, setHistorySymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  const cover = useCover(policy ? null : position, duration, coverPct);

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
    const receipt = await cover.activate();
    if (receipt) setCurrent(receipt.id);
  }, [cover, setCurrent]);

  const onSimulate = useCallback(async () => {
    // The candle starts on the tap. "Payout locked" waits for the keeper's
    // receipt: at 1.2s if it is already back, later if devnet is slow.
    const start = Date.now();
    setLockAt(null);
    setWickStart(start);
    const proof = await policyView.simulateWick();
    if (!proof) {
      setWickStart(null);
      return;
    }
    setLockAt(Math.max(start + 1200, Date.now()));
  }, [policyView]);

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

  const wick = useMemo<WickOverlay | null>(() => {
    if (!policy) return null;
    const touch = policyView.touch;
    const payoutUsd = policy.yesRaw / 1_000_000;
    const long = policy.side === "long";
    // Same wick the keeper's simulator records: 4% through spot, never short of the strike.
    const spot = position?.markPrice ?? policy.strike;
    const fallbackLow = long ? Math.min(spot * 0.96, policy.strike) : Math.max(spot * 1.04, policy.strike);
    const settled = policyView.status === "claimed";
    if (wickStart != null) {
      const el = lockAt == null ? -1 : clock - lockAt;
      const phase: 1 | 2 | 3 = el < 0 ? 1 : el < 800 ? 2 : 3;
      const k = Math.min(1, Math.max(0, (el - 800) / 800));
      return {
        phase,
        lowPx: touch?.price ?? fallbackLow,
        lossUsd: policy.collateralUsd,
        payoutUsd,
        counterUsd: payoutUsd * (1 - Math.pow(1 - k, 3)),
        simulated: true,
        settled,
        showCandle: true,
      };
    }
    const locked = ["triggered", "settling", "claimable", "claimed"].includes(policyView.status) && touch;
    if (!locked) return null;
    return {
      phase: 3,
      lowPx: touch.price,
      lossUsd: policy.collateralUsd,
      payoutUsd,
      counterUsd: payoutUsd,
      simulated: touch.simulated,
      settled,
      showCandle: touch.simulated && now - touch.ts < 600,
    };
  }, [policy, policyView.touch, policyView.status, wickStart, lockAt, clock, now, position?.markPrice]);

  const strike = policy ? policy.strike : cover.strike;
  const showShare = Boolean(policy && wick && wick.phase === 3 && (!animating || (lockAt != null && clock - lockAt > 1700)));

  return (
    <div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PositionCard
            position={position}
            strike={strike}
            armed={Boolean(policy) && policyView.status === "active"}
            wick={wick}
            mode={mode}
            onMode={setMode}
            authority={authority}
            onAuthority={setAuthority}
            livePositions={livePositions}
            liveError={live && !live.ok ? (live.error ?? "Could not read Phoenix.") : null}
            liveLoading={liveLoading}
            onSelect={setSelectedId}
          />
        </div>
        <div className="flex lg:col-span-5">
          <div className="flex w-full flex-col">
            <CoverCard
              position={position}
              cover={cover}
              duration={duration}
              onDuration={setDuration}
              coverPct={coverPct}
              onCoverPct={setCoverPct}
              policy={policy}
              policyView={policyView}
              onActivate={() => void onActivate()}
              onSimulate={() => void onSimulate()}
              onReset={onReset}
              wickPlaying={animating}
            />
          </div>
        </div>
      </div>

      {showShare && policy && (
        <section className="mt-5" aria-label="Payout share card">
          <div className="card p-5 sm:p-7">
            <span className="crosshair tl" aria-hidden />
            <span className="crosshair tr" aria-hidden />
            <span className="crosshair bl" aria-hidden />
            <span className="crosshair br" aria-hidden />
            <div className="grid grid-cols-1 items-center gap-6 px-3 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <span className="label">Receipt</span>
                <h3 className="font-display mt-2 text-[24px] font-bold leading-tight tracking-tight">
                  Your liquidation just paid you.
                </h3>
                <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
                  {policyView.touch?.simulated
                    ? policyView.status === "claimed"
                      ? "This was a demo wick on a demo pool. The cover purchase, the keeper's on-chain resolution and your claim are all real devnet transactions."
                      : "This was a demo wick on a demo pool. The cover purchase is a real devnet transaction, and the keeper resolves the pool on-chain at expiry — then the claim button goes live."
                    : "The keeper recorded the touch from Phoenix prices and published the proof receipt on-chain."}
                </p>
              </div>
              <div className="lg:col-span-8">
                <ShareCard policy={policy} touch={policyView.touch} liqPrice={position?.liqPrice ?? null} onInsureAnother={onReset} />
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
