"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Share2 } from "lucide-react";
import { config } from "@/lib/config";
import { spanWords, type ReplayRow, type ReplayTotals } from "@/lib/replay/model";
import { drawReplayCard, replayCardCopy, replayCardData } from "@/lib/replay/share-card";
import { CARD_H, CARD_W } from "@/lib/share-card";

function fontFamilies() {
  const css = getComputedStyle(document.documentElement);
  const pick = (v: string, fallback: string) => css.getPropertyValue(v).trim() || fallback;
  return {
    display: `${pick("--font-space-grotesk", "sans-serif")}, sans-serif`,
    sans: `${pick("--font-inter", "sans-serif")}, sans-serif`,
    mono: `${pick("--font-jetbrains-mono", "monospace")}, monospace`,
  };
}

/** 1200×675 replay card, drawn in the browser. It is given rows and totals only: no wallet address. */
export function ReplayShareCard({ rows, totals }: { rows: ReplayRow[]; totals: ReplayTotals }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const host = useMemo(() => {
    if (typeof window !== "undefined" && window.location.host) return window.location.host;
    try {
      return new URL(config.appUrl).host;
    } catch {
      return "liqback";
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fonts = fontFamilies();
    const draw = () => {
      if (cancelled || !canvas.current) return;
      drawReplayCard(canvas.current, replayCardData(rows, totals, host, fonts));
      setReady(true);
    };
    Promise.all([
      document.fonts.load(`700 48px ${fonts.display}`),
      document.fonts.load(`700 88px ${fonts.mono}`),
      document.fonts.load(`500 22px ${fonts.mono}`),
      document.fonts.load(`500 24px ${fonts.sans}`),
    ])
      .catch(() => undefined)
      .then(draw);
    return () => {
      cancelled = true;
    };
  }, [rows, totals, host]);

  const copy = replayCardCopy({
    count: totals.count,
    span: totals.firstClosedAtMs != null && totals.lastClosedAtMs != null ? spanWords(totals.firstClosedAtMs, totals.lastClosedAtMs) : "1 minute",
    lossUsdc: totals.lossUsdc,
    payoutUsdc: totals.payoutUsdc,
    rollingCostUsdc: totals.rollingCostUsdc,
  });

  const download = useCallback(() => {
    canvas.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "liqback-replay.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, "image/png");
  }, []);

  // The post links the replay page itself, not this wallet's replay.
  const origin = typeof window !== "undefined" ? window.location.origin : config.appUrl;
  const text = `${copy.headline} ${copy.loss} ${copy.lead} ${copy.payout}. ${copy.cost}.`;
  const tweet = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${origin}/replay`)}`;

  return (
    <div data-part="replay-share">
      <div className="overflow-hidden rounded-xl border-[1.5px] border-ink bg-bone">
        <canvas
          ref={canvas}
          width={CARD_W}
          height={CARD_H}
          className="block h-auto w-full"
          role="img"
          aria-label={`Liqback Replay card: ${text}`}
          data-ready={ready ? "1" : "0"}
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="key key-primary px-4 py-2.5 text-[13px]" onClick={download} disabled={!ready}>
          <Download size={15} aria-hidden /> Download PNG
        </button>
        <a className="key key-outline px-4 py-2.5 text-[13px]" href={tweet} target="_blank" rel="noreferrer">
          <Share2 size={15} aria-hidden /> Post to X
        </a>
      </div>
    </div>
  );
}
