"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, RotateCcw, Share2 } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { config } from "@/lib/config";
import { serial } from "@/lib/format";
import { CARD_H, CARD_W, drawShareCard, type ShareCardData } from "@/lib/share-card";
import type { PolicyReceipt, TouchProof } from "@/lib/types";

function fontFamilies() {
  const css = getComputedStyle(document.documentElement);
  const pick = (v: string, fallback: string) => (css.getPropertyValue(v).trim() || fallback);
  return {
    display: `${pick("--font-space-grotesk", "sans-serif")}, sans-serif`,
    sans: `${pick("--font-inter", "sans-serif")}, sans-serif`,
    mono: `${pick("--font-jetbrains-mono", "monospace")}, monospace`,
  };
}

/** 1200×675 Option D receipt, rendered in-browser so Download PNG really works. */
export function ShareCard({
  policy,
  touch,
  liqPrice,
  onInsureAnother,
}: {
  policy: PolicyReceipt;
  touch: TouchProof | null;
  liqPrice: number | null;
  onInsureAnother?: () => void;
}) {
  const { history, historySymbol } = useApp();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  // Freeze the sparkline at first render so the card does not redraw every tick.
  const frozen = useRef<number[] | null>(null);
  if (!frozen.current && historySymbol === policy.symbol && history.length > 1) {
    frozen.current = history.slice(-90).map((p) => p.mark);
  }
  const path = frozen.current;

  const payoutUsdc = policy.yesRaw / 1_000_000;
  const costUsdc = policy.premiumRaw / 1_000_000;
  const host = useMemo(() => {
    if (typeof window !== "undefined" && window.location.host) return window.location.host;
    try {
      return new URL(config.appUrl).host;
    } catch {
      return "airbag";
    }
  }, []);

  const data = useMemo<Omit<ShareCardData, "fonts"> | null>(() => {
    const long = policy.side === "long";
    // No price history yet: a flat line on the safe side of K (above it for a long, below it for a short).
    const safe = long ? [1.03, 1.028, 1.031] : [0.97, 0.972, 0.969];
    const base = path && path.length > 1 ? path : safe.map((f) => policy.strike * f);
    const wickLow = touch?.price ?? (long ? policy.strike * 0.99 : policy.strike * 1.01);
    return {
      symbol: policy.symbol,
      side: policy.side,
      leverage: policy.leverage,
      payoutUsdc,
      costUsdc,
      strike: policy.strike,
      liqPrice,
      mode: touch && !touch.simulated ? "ON-CHAIN · DEVNET" : "SIMULATED WICK",
      serial: serial(policy.symbol, policy.leverage),
      host,
      path: base,
      wickLow,
    };
  }, [path, policy, touch, liqPrice, payoutUsdc, costUsdc, host]);

  useEffect(() => {
    let cancelled = false;
    const el = canvas.current;
    if (!el || !data) return;
    const fonts = fontFamilies();
    const draw = () => {
      if (!cancelled && canvas.current) {
        drawShareCard(canvas.current, { ...data, fonts });
        setReady(true);
      }
    };
    // Make sure every face/weight the card uses is actually loaded before drawing.
    Promise.all([
      document.fonts.load(`700 50px ${fonts.display}`),
      document.fonts.load(`700 104px ${fonts.mono}`),
      document.fonts.load(`500 24px ${fonts.mono}`),
      document.fonts.load(`500 20px ${fonts.sans}`),
    ])
      .catch(() => undefined)
      .then(draw);
    return () => {
      cancelled = true;
    };
  }, [data]);

  const download = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    el.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `airbag-${policy.symbol.toLowerCase()}-${Math.round(policy.leverage)}x-payout.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, "image/png");
  }, [policy.symbol, policy.leverage]);

  const tweet = useMemo(() => {
    const lev = Math.max(1, Math.round(policy.leverage));
    const text = `My ${lev}x ${policy.symbol} ${policy.side} got wicked. Airbag deployed: +$${payoutUsdc.toFixed(2)} for $${costUsdc.toFixed(2)}.\n\nOne tap and your liquidation pays you.`;
    // Link the policy page: its preview image is this receipt, drawn from the keeper's record.
    const origin = typeof window !== "undefined" ? window.location.origin : config.appUrl;
    const q = new URLSearchParams({ payout: payoutUsdc.toFixed(2), cost: costUsdc.toFixed(2), lev: String(lev) });
    const url = `${origin}/cover/${policy.market}?${q.toString()}`;
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  }, [policy, payoutUsdc, costUsdc]);

  return (
    <div>
      <div className="overflow-hidden rounded-xl border-[1.5px] border-ink bg-bone">
        <canvas
          ref={canvas}
          width={CARD_W}
          height={CARD_H}
          className="block h-auto w-full"
          role="img"
          aria-label={`Airbag payout card: plus ${payoutUsdc.toFixed(2)} USDC on a ${Math.round(policy.leverage)}x ${policy.symbol} ${policy.side}`}
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="key key-primary px-4 py-2.5 text-[13px]" onClick={download} disabled={!ready}>
          <Download size={15} aria-hidden /> Download PNG
        </button>
        <a className="key key-outline px-4 py-2.5 text-[13px]" href={tweet} target="_blank" rel="noreferrer">
          <Share2 size={15} aria-hidden /> Post to X
        </a>
        {onInsureAnother && (
          <button type="button" className="key key-outline px-4 py-2.5 text-[13px]" onClick={onInsureAnother}>
            <RotateCcw size={15} aria-hidden /> Insure another position
          </button>
        )}
      </div>
    </div>
  );
}
