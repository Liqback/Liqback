"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, History, Image as ImageIcon, RotateCcw } from "lucide-react";
import { REPLAY_EXAMPLES } from "@/config/replayExamples";
import { coverLinkHref } from "@/lib/cover-link";
import { isSolanaAddress } from "@/lib/engine/guards";
import { fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { REPLAY_HONESTY, REPLAY_HONESTY_LEAD, replayNetLine } from "@/lib/replay/copy";
import { heldWords, type ReplayRow } from "@/lib/replay/model";
import type { ReplayResult } from "@/lib/replay/service";
import { Card } from "./ui";
import { ReplayShareCard } from "./ReplayShareCard";

type View =
  | { kind: "idle" }
  | { kind: "loading"; wallet: string }
  | { kind: "invalid" }
  | { kind: "result"; data: ReplayResult }
  | { kind: "wait"; wallet: string; why: "phoenix" | "limit"; until: number }
  | { kind: "unavailable"; wallet: string };

const CST = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const fmtWhen = (ms: number) => CST.format(ms);
const money = (v: number) => fmtUsd(v, 2);

function Badge({ kind }: { kind: "data" | "model" }) {
  return kind === "data" ? (
    <span className="badge" data-badge="phoenix-mainnet-data">
      PHOENIX MAINNET DATA
    </span>
  ) : (
    <span className="badge badge-strong" data-badge="modelled">
      MODELLED
    </span>
  );
}

function Honesty() {
  return (
    <p
      className="rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-2.5 text-[12.5px] leading-snug text-ink-2"
      data-part="replay-honesty"
      role="note"
    >
      <span className="font-semibold text-ink">{REPLAY_HONESTY_LEAD}</span>
      {REPLAY_HONESTY.slice(REPLAY_HONESTY_LEAD.length)}
    </p>
  );
}

function Row({ r }: { r: ReplayRow }) {
  return (
    <li className="border-t-[1.5px] border-ink/15 py-4 first:border-t-0" data-part="replay-row" data-side={r.side} data-symbol={r.symbol}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-semibold text-ink">
          {r.symbol} {r.side} <span className="font-normal text-ink-3">·</span>{" "}
          <span className="mono text-[13px] font-medium text-ink-2">{fmtWhen(r.closedAtMs)}</span>
        </p>
        <Badge kind="data" />
      </div>
      <p className="mono mt-1 text-[12.5px] text-ink-2">
        Entry {fmtPrice(r.symbol, r.entryPrice)} → liquidated {fmtPrice(r.symbol, r.liqPrice)} · held {heldWords(r.heldSecs)}
      </p>
      <p className="mono mt-2 text-[17px] font-bold text-red" data-part="replay-row-loss">
        Lost {money(-r.lossUsdc)}
      </p>
      <p className="mt-1 text-[14px] font-semibold text-green" data-part="replay-row-payout">
        Liqback pays up to {money(r.payoutUsdc)} if price touches {fmtPrice(r.symbol, r.strike)} (parametric)
        {r.payoutCapped && <span className="font-normal text-ink-3"> · one cover pays at most this</span>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="mono text-[13px] text-ink" data-part="replay-row-cost">
          Modelled cost: rolling 1h ≈ {money(r.rolling.costUsdc)}
          <span className="text-ink-3"> ({r.rolling.covers} × 1h)</span> · single 24h ≈ {money(r.single.costUsdc)}
        </span>
        <Badge kind="model" />
      </div>
      <p className="mt-2 text-[12px]">
        {r.txSignature ? (
          <a
            href={`https://solscan.io/tx/${r.txSignature}`}
            target="_blank"
            rel="noreferrer"
            className="mono text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
            data-part="replay-row-tx"
          >
            Liquidation tx on Solscan (mainnet) ↗
          </a>
        ) : (
          <span className="mono text-ink-3" data-part="replay-row-tx">
            liquidation tx unavailable
          </span>
        )}
      </p>
    </li>
  );
}

function Chips({ onPick, disabled }: { onPick: (wallet: string) => void; disabled: boolean }) {
  if (REPLAY_EXAMPLES.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-part="replay-examples">
      <span className="label">Try a liquidated trader</span>
      {REPLAY_EXAMPLES.map((x) => (
        <button
          key={x.wallet}
          type="button"
          className="pill mono"
          disabled={disabled}
          onClick={() => onPick(x.wallet)}
          aria-label={`Replay example trader ${shortAddr(x.wallet)}`}
        >
          {shortAddr(x.wallet)}
        </button>
      ))}
    </div>
  );
}

function Summary({ data, onShare, sharing }: { data: ReplayResult; onShare: () => void; sharing: boolean }) {
  const t = data.totals;
  return (
    <div data-part="replay-totals">
      <p className="text-[13px] text-ink-2">
        <span className="font-semibold text-ink">
          {t.count} liquidation{t.count === 1 ? "" : "s"}
        </span>{" "}
        for <span className="mono">{shortAddr(data.wallet)}</span> · checked the last {data.scannedPositions} closed position
        {data.scannedPositions === 1 ? "" : "s"}
        {data.stale ? " · Phoenix is busy, showing the last read" : ""}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="label">Lost</dt>
          <dd className="mono mt-1 text-[20px] font-bold text-red" data-part="replay-total-loss">
            {money(-t.lossUsdc)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="label">Liqback pays up to</dt>
          <dd className="mono mt-1 text-[20px] font-bold text-green" data-part="replay-total-payout">
            {money(t.payoutUsdc)}
          </dd>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="label">Modelled cost</dt>
          <dd className="mono mt-1 text-[13px] text-ink" data-part="replay-total-cost">
            rolling 1h ≈ <span className="font-bold">{money(t.rollingCostUsdc)}</span> · single 24h ≈{" "}
            <span className="font-bold">{money(t.singleCostUsdc)}</span>
          </dd>
        </div>
      </dl>
      <p
        className={`mono mt-3 text-[14px] font-semibold ${t.rollingNetUsdc > 0 ? "text-green" : "text-ink"}`}
        data-part="replay-total-net"
      >
        {replayNetLine(t.rollingNetUsdc)}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Badge kind="data" />
        <Badge kind="model" />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link
          // Opens on 1h: the window the costs above are modelled on (MASTER_DEV_HANDOFF D3).
          href={coverLinkHref({ wallet: data.wallet, window: "1h" })}
          className="key key-primary px-3 py-2.5 text-[12.5px] sm:px-4 sm:text-[13px]"
          data-part="replay-cta"
        >
          Cover your next position <ArrowRight size={15} aria-hidden />
        </Link>
        <button
          type="button"
          className="key key-outline px-3 py-2.5 text-[12.5px] sm:px-4 sm:text-[13px]"
          onClick={onShare}
          aria-expanded={sharing}
          aria-label="Share card"
          data-part="replay-share-toggle"
        >
          <ImageIcon size={15} aria-hidden /> Share<span className="hidden sm:inline"> card</span>
        </button>
      </div>
    </div>
  );
}

/** /replay: real Phoenix liquidations next to what a Liqback cover would have paid. */
export function ReplayView({ initialWallet }: { initialWallet: string | null }) {
  const [input, setInput] = useState(initialWallet ?? "");
  const [view, setView] = useState<View>({ kind: "idle" });
  const [sharing, setSharing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const ctl = useRef<AbortController | null>(null);

  const lookUp = useCallback(async (wallet: string) => {
    ctl.current?.abort();
    const abort = new AbortController();
    ctl.current = abort;
    setSharing(false);
    setView({ kind: "loading", wallet });
    try {
      const res = await fetch(`/api/replay?wallet=${encodeURIComponent(wallet)}`, { signal: abort.signal, cache: "no-store" });
      const body = (await res.json().catch(() => null)) as (ReplayResult & { retryAfter?: number; code?: string }) | null;
      if (abort.signal.aborted) return;
      if (res.ok && body?.ok) return setView({ kind: "result", data: body });
      if (res.status === 400) return setView({ kind: "invalid" });
      if (res.status === 429) {
        const secs = Number(body?.retryAfter ?? res.headers.get("retry-after")) || 5;
        return setView({ kind: "wait", wallet, why: body?.code === "rate-limited" ? "limit" : "phoenix", until: Date.now() + secs * 1000 });
      }
      setView({ kind: "unavailable", wallet });
    } catch {
      if (!abort.signal.aborted) setView({ kind: "unavailable", wallet });
    }
  }, []);

  const go = useCallback(
    (raw: string, opts: { fromChip?: boolean } = {}) => {
      const wallet = raw.trim();
      if (!isSolanaAddress(wallet)) {
        ctl.current?.abort();
        setView({ kind: "invalid" });
        return;
      }
      // Chips show a truncated address only: the field stays as the visitor left it.
      if (opts.fromChip) setInput("");
      // The address bar follows (so the replay can be linked) without a server render that would read again.
      window.history.replaceState(null, "", `/replay?wallet=${encodeURIComponent(wallet)}`);
      void lookUp(wallet);
    },
    [lookUp],
  );

  // A link with ?wallet= replays on arrival.
  useEffect(() => {
    if (initialWallet == null) return;
    if (isSolanaAddress(initialWallet.trim())) void lookUp(initialWallet.trim());
    else setView({ kind: "invalid" });
  }, [initialWallet, lookUp]);

  useEffect(() => () => ctl.current?.abort(), []);

  // Countdown for a 429.
  useEffect(() => {
    if (view.kind !== "wait") return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [view.kind]);

  const busy = view.kind === "loading";
  const waitLeft = view.kind === "wait" ? Math.max(0, Math.ceil((view.until - now) / 1000)) : 0;

  return (
    <div className="py-5 sm:py-8">
      <Card className="px-4 py-5 sm:px-7 sm:py-6" crosshairs>
        <p className="label flex items-center gap-1.5">
          <History size={13} aria-hidden /> Liqback Replay
        </p>
        <h1 className="font-display mt-1 text-[21px] font-bold leading-tight text-ink sm:text-[32px]">
          What Liqback would have paid
        </h1>
        <p className="mt-1 hidden text-[13.5px] text-ink-2 sm:block">Real Phoenix liquidations, next to the cover that pays on a touch of the line.</p>

        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            go(input);
          }}
        >
          <label htmlFor="replay-wallet" className="sr-only">
            Phoenix wallet address
          </label>
          <input
            id="replay-wallet"
            className="mono min-w-0 flex-1 rounded-[10px] border-[1.5px] border-ink bg-card px-3 py-2.5 text-[13px] text-ink placeholder:text-ink-3"
            placeholder="Phoenix wallet address"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="key key-ink shrink-0 px-4 py-2.5 text-[13px]" disabled={busy}>
            Replay
          </button>
        </form>
        <div className="mt-3">
          <Chips onPick={(w) => go(w, { fromChip: true })} disabled={busy} />
        </div>
        {/* The caveats come before any number, so they are on screen whenever a number is. */}
        <div className="mt-3">
          <Honesty />
        </div>

        <div className="mt-4 space-y-3" aria-live="polite">
          {view.kind === "loading" && (
            <p className="mono text-[13px] text-ink-2" data-part="replay-loading">
              Reading {shortAddr(view.wallet)}&apos;s closed positions from Phoenix…
            </p>
          )}
          {view.kind === "invalid" && (
            <p className="text-[13.5px] text-ink-2" data-part="replay-invalid">
              That doesn&apos;t look like a Solana wallet address. Paste a Phoenix wallet (32 to 44 characters), or try an example above.
            </p>
          )}
          {view.kind === "unavailable" && (
            <div className="flex flex-wrap items-center gap-3" data-part="replay-unavailable">
              <p className="text-[13.5px] text-ink-2">Phoenix history is unavailable right now, so nothing is shown rather than a guess.</p>
              <button type="button" className="key key-outline px-3 py-2 text-[12.5px]" onClick={() => void lookUp(view.wallet)}>
                <RotateCcw size={14} aria-hidden /> Try again
              </button>
            </div>
          )}
          {view.kind === "wait" && (
            <div className="flex flex-wrap items-center gap-3" data-part="replay-retry">
              <p className="text-[13.5px] text-ink-2">
                {view.why === "limit" ? "That's a lot of lookups in a minute." : "Phoenix is busy right now."}{" "}
                {waitLeft > 0 ? `Try again in ${waitLeft}s.` : "You can try again now."}
              </p>
              <button
                type="button"
                className="key key-outline px-3 py-2 text-[12.5px]"
                disabled={waitLeft > 0}
                onClick={() => void lookUp(view.wallet)}
              >
                <RotateCcw size={14} aria-hidden /> Retry
              </button>
            </div>
          )}
          {view.kind === "result" && view.data.noAccount && (
            <p className="text-[13.5px] text-ink-2" data-part="replay-empty">
              No Phoenix account found for <span className="mono">{shortAddr(view.data.wallet)}</span>. Try an example above.
            </p>
          )}
          {view.kind === "result" && !view.data.noAccount && view.data.rows.length === 0 && (
            <p className="text-[13.5px] text-ink-2" data-part="replay-empty">
              {view.data.scannedPositions > 0
                ? `No SOL/BTC/ETH liquidations in the last ${view.data.scannedPositions} closed positions.`
                : "No closed positions on Phoenix for this wallet yet."}{" "}
              Try an example above.
            </p>
          )}
          {view.kind === "result" && view.data.rows.length > 0 && (
            <Summary data={view.data} sharing={sharing} onShare={() => setSharing((s) => !s)} />
          )}
        </div>
      </Card>

      {view.kind === "result" && view.data.rows.length > 0 && (
        <>
          {sharing && (
            <Card className="mt-4 p-4 sm:p-6" crosshairs={false}>
              <ReplayShareCard rows={view.data.rows} totals={view.data.totals} />
            </Card>
          )}
          <Card className="mt-4 px-4 py-2 sm:px-7" crosshairs={false}>
            <ul aria-label="Liquidations" data-part="replay-rows">
              {view.data.rows.map((r) => (
                <Row key={r.positionId} r={r} />
              ))}
            </ul>
            <p className="mono border-t-[1.5px] border-ink/15 py-3 text-[11px] text-ink-3">
              Read from Phoenix {fmtWhen(view.data.asOf)}
              {view.data.moreHistory ? ` · older history not checked` : ""}
              {view.data.partial ? " · Phoenix stopped answering, so fewer positions were checked" : ""}
              {view.data.eventsUnavailable ? " · liquidation fills unavailable" : ""} · strike {(view.data.model.strikeBuffer * 100).toFixed(1)}% before
              the fill · σ SOL {view.data.model.sigma.SOL} / BTC {view.data.model.sigma.BTC} / ETH {view.data.model.sigma.ETH} · price ×{view.data.model.priceMult}
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
