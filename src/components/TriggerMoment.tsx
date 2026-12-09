"use client";

import { Lock, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useApp } from "@/lib/app-context";
import { solscanTx } from "@/lib/config";
import { fmtCstClock, fmtUsd } from "@/lib/format";
import { useTxBusy } from "@/lib/in-flight";
import {
  AVOID_SELECTOR,
  BOTTOM_BAR_SELECTOR,
  FEED_AVOID_SELECTOR,
  FEED_LOW_QUERY,
  stackBottom,
  claimLine,
  coverName,
  FEED_TOAST_MS,
  feedLine,
  feedTouches,
  MOMENT_AUTO_CLOSE_MS,
  nextFeedToast,
  overlaps,
  stackTop,
  ownTriggers,
  pickMoment,
  touchKindLine,
  type FeedTouch,
  type OwnTrigger,
} from "@/lib/trigger/moment";
import { armSound, playLock } from "@/lib/trigger/sound";
import { loadShown, saveShown, setAlertPrefs, useAlertHeld, useAlertPrefs, useReportedTouches } from "@/lib/trigger/store";

/**
 * The trigger moment (src/lib/trigger/moment.ts), on every page:
 *
 *   1. your cover's payout locks: a centred moment (amount, "Payout locked", when the claim opens, the proof memo)
 *      with the lock sound, gone on Esc, a click, or after 5 s;
 *   2. then a toast top-right until the claim;
 *   3. a touch on another cover (a live pool, an outside wallet): a toast, at most one every 20 s.
 *
 * It reads the keeper state and receipts the page already has: no polling of its own. The toasts step aside from
 * the Activate key and the claim keys (AVOID_SELECTOR) rather than cover them.
 */
export function TriggerMoment() {
  const { policies, keeper, burner, now } = useApp();
  const prefs = useAlertPrefs();
  const held = useAlertHeld();
  const txBusy = useTxBusy();
  const touches = useReportedTouches();
  const wallet = burner.publicKey?.toBase58() ?? null;
  const markets = useMemo(() => keeper?.markets ?? [], [keeper?.markets]);
  const triggers = useMemo(() => ownTriggers(policies, markets, wallet, now, touches), [policies, markets, wallet, now, touches]);

  useEffect(() => armSound(), []);

  // ---- your own cover: the moment, once per policy ----
  const [moment, setMoment] = useState<OwnTrigger | null>(null);
  const shown = useRef<Set<string> | null>(null);
  const muted = prefs.muted;
  useEffect(() => {
    if (moment || held) return;
    shown.current ??= loadShown();
    const { show, stale } = pickMoment(triggers, shown.current, now);
    if (!show && stale.length === 0) return;
    for (const id of stale) shown.current.add(id);
    if (show) {
      shown.current.add(show.policyId);
      setMoment(show);
      if (!muted) playLock();
    }
    saveShown(shown.current);
  }, [triggers, held, moment, now, muted]);

  // The moment's figures follow the live state (the memo signature lands a moment after the touch).
  const live = moment ? (triggers.find((t) => t.policyId === moment.policyId) ?? moment) : null;
  const toastFor = moment ? null : (triggers[0] ?? null);
  const closeMoment = useCallback(() => setMoment(null), []);

  // ---- other covers: one toast at a time, at most one every FEED_GAP_SECS ----
  const mine = useMemo(() => new Set(policies.map((p) => p.market)), [policies]);
  const events = keeper?.events;
  const keeperKey = keeper?.keeper ?? null;
  const items = useMemo(() => feedTouches(markets, events ?? [], { mine, keeper: keeperKey }), [markets, events, mine, keeperKey]);
  const [feed, setFeed] = useState<FeedTouch | null>(null);
  const feedShown = useRef(new Set<string>());
  const feedLastAt = useRef<number | null>(null);
  const busy = held || txBusy || moment != null;
  useEffect(() => {
    if (feed) {
      // Mid-purchase or with the setting off, a toast on screen goes too.
      if (busy || !prefs.feed) setFeed(null);
      return;
    }
    const next = nextFeedToast(items, { shown: feedShown.current, lastAt: feedLastAt.current, now, enabled: prefs.feed, held: busy });
    if (!next) return;
    feedShown.current.add(next.pda);
    feedLastAt.current = now;
    setFeed(next);
  }, [items, now, feed, busy, prefs.feed]);
  useEffect(() => {
    if (!feed) return;
    const id = setTimeout(() => setFeed(null), FEED_TOAST_MS);
    return () => clearTimeout(id);
  }, [feed]);

  const low = useFeedLow();
  const ownToast = toastFor && <OwnToast trigger={toastFor} more={triggers.length - 1} now={now} muted={muted} />;
  const feedToast = feed && <FeedToast item={feed} now={now} onClose={() => setFeed(null)} />;

  return (
    <>
      {live && <Moment trigger={live} now={now} muted={muted} onClose={closeMoment} />}
      {/* A phone keeps one stack under the tabs; from 1024px up the touch toasts sit bottom-right, clear of the cover card. */}
      {low ? (
        <>
          {toastFor && <ToastStack>{ownToast}</ToastStack>}
          {feedToast && <ToastStack place="bottom">{feedToast}</ToastStack>}
        </>
      ) : (
        (toastFor || feed) && (
          <ToastStack>
            {ownToast}
            {feedToast}
          </ToastStack>
        )
      )}
    </>
  );
}

// ---- the moment ------------------------------------------------------------------

export function Moment({ trigger: t, now, muted, onClose }: { trigger: OwnTrigger; now: number; muted: boolean; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    card.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [onClose]);
  useEffect(() => {
    if (hover) return;
    const id = setTimeout(onClose, MOMENT_AUTO_CLOSE_MS);
    return () => clearTimeout(id);
  }, [hover, onClose]);

  return (
    // A click anywhere closes it, except on the sound switch.
    <div
      className="trigger-fade fixed inset-0 z-50 flex items-center justify-center bg-[color-mix(in_srgb,var(--bone)_70%,transparent)] px-4 backdrop-blur-[2px]"
      data-part="trigger-moment"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("[data-keep-open]")) onClose();
      }}
    >
      <div
        ref={card}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="trigger-moment-title"
        aria-describedby="trigger-moment-amount"
        tabIndex={-1}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className="trigger-in relative w-full max-w-[380px] rounded-[var(--card-radius)] border-[1.5px] border-ink bg-card px-6 pb-5 pt-6 text-center outline-none"
      >
        <span className="trigger-stamp trigger-ring mx-auto flex h-14 w-14 items-center justify-center rounded-full border-[1.5px] border-ink bg-orange text-ink" aria-hidden>
          <Lock size={26} strokeWidth={2.4} />
        </span>
        <p className="mono mt-4 text-[11px] uppercase tracking-wider text-ink-2" data-part="trigger-kind">
          <Phrases parts={[coverName(t.symbol, t.side), ...touchKindLine(t.touch).split(" · ")]} />
        </p>
        <h2 id="trigger-moment-title" className="font-display mt-1 text-[30px] font-bold leading-tight tracking-tight text-ink">
          Payout locked
        </h2>
        <p id="trigger-moment-amount" className="mono mt-1 text-[44px] font-bold leading-none text-ink" data-part="trigger-amount">
          +{fmtUsd(t.payoutUsdc)}
        </p>
        <p className="mono mt-1 text-[11px] uppercase tracking-wider text-ink-3">mUSDC · devnet test funds</p>
        <p className="mt-4 text-[14px] text-ink" data-part="trigger-claim">
          {t.claimable ? "Claim open now" : <Phrases parts={[claimLine(t, now), `window ends ${fmtCstClock(t.endTs)}`]} />}
        </p>
        <p className="mt-2 text-[13px]">
          <ProofLink sig={t.touch.memoSig} />
        </p>
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-3">
          <SoundSwitch muted={muted} />
          <span className="mono text-[10.5px] uppercase tracking-wider text-ink-3">Esc or click to close</span>
        </div>
      </div>
    </div>
  );
}

/** Short phrases joined by " · ", each kept on one line: a narrow card wraps at the dots, never inside a phrase. */
export function Phrases({ parts }: { parts: string[] }) {
  return (
    <>
      {parts.map((x, i) => (
        <span key={i}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap">{x}</span>
        </span>
      ))}
    </>
  );
}

function ProofLink({ sig, short = false }: { sig?: string; short?: boolean }) {
  if (!sig) return <span className="text-ink-3">{short ? "Proof memo posting…" : "On-chain proof memo posting…"}</span>;
  return (
    <a
      href={solscanTx(sig)}
      target="_blank"
      rel="noreferrer"
      data-part="trigger-proof"
      className="font-semibold text-ink underline decoration-orange decoration-2 underline-offset-2"
    >
      {short ? "Proof memo ↗" : "On-chain proof memo ↗"}
    </a>
  );
}

/** The lock sound on or off, kept in this browser. */
export function SoundSwitch({ muted, compact = false }: { muted: boolean; compact?: boolean }) {
  return (
    <button
      type="button"
      data-keep-open
      data-part="sound-switch"
      aria-pressed={!muted}
      aria-label="Trigger sound"
      title={muted ? "Turn the trigger sound on" : "Mute the trigger sound"}
      onClick={() => setAlertPrefs({ muted: !muted })}
      className={`hit inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink ${compact ? "px-2" : ""}`}
    >
      {muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
      {!compact && <span>{muted ? "Sound off" : "Sound on"}</span>}
    </button>
  );
}

// ---- toasts ----------------------------------------------------------------------

/** Top-right, under the pinned bar (and a phone's page tabs while on screen); it fades out of the way while it would cover the Activate or a claim key. */
const onFeedLow = (cb: () => void) => {
  const mq = window.matchMedia(FEED_LOW_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const useFeedLow = () =>
  useSyncExternalStore(
    onFeedLow,
    () => window.matchMedia(FEED_LOW_QUERY).matches,
    () => false,
  );

function ToastStack({ children, place = "top" }: { children: ReactNode; place?: "top" | "bottom" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(64);
  const [bottom, setBottom] = useState(24);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = ref.current;
      if (place === "bottom") {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const bars = [...document.querySelectorAll(BOTTOM_BAR_SELECTOR)].map((b) => b.getBoundingClientRect());
        const b = stackBottom(window.innerHeight, r, bars);
        setBottom(b);
        const box = { left: r.left, right: r.right, top: window.innerHeight - b - r.height, bottom: window.innerHeight - b };
        setBlocked([...document.querySelectorAll(FEED_AVOID_SELECTOR)].some((a) => !el.contains(a) && overlaps(box, a.getBoundingClientRect())));
        return;
      }
      const bar = document.querySelector('[data-part="top-bar"]');
      // A phone's page tabs (hidden from `sm` up, so 0 there) stay clear while they are on screen.
      const tabs = document.querySelector('[data-part="nav-tabs"]');
      const t = stackTop(bar?.getBoundingClientRect().bottom, tabs?.getBoundingClientRect().bottom);
      setTop(t);
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Measured where it is drawn now, shifted to the top it is about to take.
      const box = { left: r.left, right: r.right, top: t, bottom: t + r.height };
      const hit = [...document.querySelectorAll(AVOID_SELECTOR)].some((a) => !el.contains(a) && overlaps(box, a.getBoundingClientRect()));
      setBlocked(hit);
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    const id = setInterval(on, 400);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      clearInterval(id);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [place]);
  return (
    <div
      ref={ref}
      data-part="toast-stack"
      data-place={place}
      data-avoiding={blocked ? "true" : undefined}
      style={place === "bottom" ? { bottom } : { top }}
      className={`fixed ${place === "bottom" ? "right-6" : "right-3"} z-30 flex w-[min(340px,calc(100vw-24px))] flex-col gap-2 transition-opacity duration-150 ${
        blocked ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      {children}
    </div>
  );
}

const toastClass = "toast-in rounded-xl border-[1.5px] border-ink bg-card px-3.5 py-2.5 text-left";

export function OwnToast({ trigger: t, more, now, muted }: { trigger: OwnTrigger; more: number; now: number; muted: boolean }) {
  const [small, setSmall] = useState(false);
  const pathname = usePathname();
  // On the page with the cover card, the way to the claim is a scroll; anywhere else it is the policy's own page.
  const onView = useCallback(
    (e: React.MouseEvent) => {
      const card = pathname === "/" ? document.getElementById("cover-quote") : null;
      if (!card) return;
      e.preventDefault();
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    [pathname],
  );
  const head = t.claimable ? `Claim ready · +${fmtUsd(t.payoutUsdc)}` : `Payout locked · +${fmtUsd(t.payoutUsdc)}`;
  if (small) {
    return (
      <button
        type="button"
        onClick={() => setSmall(false)}
        data-part="own-toast"
        data-collapsed="true"
        aria-label={`Show details: ${head}`}
        className={`${toastClass} ml-auto inline-flex items-center gap-2 !py-1.5`}
      >
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-orange text-ink" aria-hidden>
          <Lock size={12} strokeWidth={2.6} />
        </span>
        <span className="mono text-[12px] font-bold text-ink">+{fmtUsd(t.payoutUsdc)}</span>
      </button>
    );
  }
  return (
    <div role="status" aria-live="polite" data-part="own-toast" className={toastClass}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-ink bg-orange text-ink" aria-hidden>
          <Lock size={14} strokeWidth={2.6} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-[15px] font-bold leading-tight text-ink">{head}</p>
          <p className="mono mt-0.5 text-[11px] uppercase tracking-wide text-ink-2">
            {coverName(t.symbol, t.side)} · {t.touch.simulated ? "simulated wick" : "live rule"}
          </p>
          <p className="mt-1 text-[12.5px] text-ink-2" data-part="own-toast-claim">
            {claimLine(t, now)}
            {more > 0 ? ` · ${more} more locked` : ""}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
            <Link href={`/cover/${t.market}`} onClick={onView} className="font-semibold text-ink underline underline-offset-2" data-part="own-toast-view">
              {t.claimable ? "Go to your claim" : "View policy"}
            </Link>
            <ProofLink sig={t.touch.memoSig} short />
            <SoundSwitch muted={muted} compact />
          </div>
        </div>
        <button type="button" onClick={() => setSmall(true)} aria-label="Make this smaller" className="hit -mr-1 -mt-0.5 shrink-0 p-1 text-ink-3 hover:text-ink">
          <span aria-hidden className="block h-[2px] w-3 rounded bg-current" />
        </button>
      </div>
    </div>
  );
}

export function FeedToast({ item, now, onClose }: { item: FeedTouch; now: number; onClose: () => void }) {
  return (
    <div role="status" aria-live="polite" data-part="feed-toast" data-kind={item.kind} className={toastClass}>
      <div className="flex items-start gap-2">
        <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full bg-orange" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-snug text-ink" data-part="feed-line">
            {feedLine(item, now)}
          </p>
          <p className="mono mt-0.5 text-[10.5px] uppercase tracking-wide text-ink-2" data-part="feed-labels">
            <Phrases parts={item.labels} />
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[12px]">
            <ProofLink sig={item.memoSig} short />
            <button type="button" className="text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => setAlertPrefs({ feed: false })}>
              Turn off these toasts
            </button>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="hit -mr-1 shrink-0 p-1 text-ink-3 hover:text-ink">
          <X size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
