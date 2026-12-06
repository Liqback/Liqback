"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { HistoryPoint } from "@/lib/app-context";
import { candleX as placeCandle, markAt } from "@/lib/chart";
import { fmtPrice } from "@/lib/format";
import { LOGO_BAR, LOGO_DOME_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";
import type { Side, Sym } from "@/lib/types";

/** Logo C ("Catch") as a chart marker, centred on (0, 0), with a thin ink outline in either theme. */
function CatchMark({ size }: { size: number }) {
  const k = size / 128;
  return (
    <g transform={`translate(${-size / 2} ${-size / 2}) scale(${k})`}>
      <rect width="128" height="128" rx={LOGO_TILE_RX} fill={LOGO_ORANGE} className="stroke-ink" strokeWidth={1.5 / k} />
      <rect {...LOGO_BAR} fill="#FFFFFF" />
      <path d={LOGO_DOME_PATH} fill="#FFFFFF" />
    </g>
  );
}

export interface WickView {
  /** 1 = candle, 2 = cushion deployed, 3 = payout counter. */
  phase: 1 | 2 | 3;
  lowPx: number;
  /** When the touch happened (ms). Null while it is happening: the candle is drawn at the live price. */
  atMs: number | null;
}

interface Props {
  symbol: Sym;
  side: Side;
  history: HistoryPoint[];
  liqPrice: number | null;
  strike: number | null;
  armed: boolean;
  wick: WickView | null;
  /** The chart's height; with `fill`, its least height. */
  height?: number;
  /** Take the full size of the (positioned) parent instead of a fixed height. */
  fill?: boolean;
}

const WINDOW_MS = 30 * 60_000;
// r: the K / LIQ tags (84 px) start 6 px right of the plot and end 12 px inside the edge, in line
// with the card's text above and below the chart.
const PAD = { l: 10, r: 100, t: 16, b: 24 };
/** An axis price closer than this to a K / LIQ tag is dropped, so the tag never sits on it. */
const TAG_CLEARANCE = 18;

/** Custom SVG chart: mark vs red dashed LIQ line + hatched Airbag payout zone. */
export function PriceChart({ symbol, side, history, liqPrice, strike, armed, wick, height: minHeight = 300, fill = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [boxHeight, setBoxHeight] = useState(minHeight);
  const height = fill ? Math.max(minHeight, boxHeight) : minHeight;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setWidth(Math.max(280, Math.round(entry.contentRect.width)));
      setBoxHeight(Math.round(entry.contentRect.height));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // With `fill` the chart sits over its parent (absolute), so its own height never props the parent up:
  // the parent's size comes from the layout alone and the chart follows it, both ways.
  const box = fill ? "absolute inset-0" : "";

  const model = useMemo(() => {
    const tMax = history.length ? history[history.length - 1].t : Date.now();
    const tMin = Math.max(history[0]?.t ?? tMax - WINDOW_MS, tMax - WINDOW_MS);
    const pts = history.filter((p) => p.t >= tMin);
    if (pts.length === 0) return null;

    const values: number[] = [];
    for (const p of pts) {
      values.push(p.mark);
      if (p.oracle != null) values.push(p.oracle);
    }
    if (liqPrice != null) values.push(liqPrice);
    if (strike != null) values.push(strike);
    if (wick) values.push(wick.lowPx);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const span = Math.max(hi - lo, hi * 0.004);
    // Extra room on the danger side so the payout zone reads as a zone.
    lo -= span * (side === "long" ? 0.22 : 0.08);
    hi += span * (side === "long" ? 0.08 : 0.22);

    const plotW = width - PAD.l - PAD.r;
    const plotH = height - PAD.t - PAD.b;
    // Leave a gutter on the right for the wick candle and the armed mark.
    const gutter = Math.min(64, plotW * 0.12);
    const x = (t: number) => PAD.l + ((t - tMin) / Math.max(tMax - tMin, 1)) * (plotW - gutter);
    const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * plotH;

    const path = (get: (p: HistoryPoint) => number | null) => {
      let d = "";
      let pen = false;
      for (const p of pts) {
        const v = get(p);
        if (v == null) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)} ${y(v).toFixed(1)} `;
        pen = true;
      }
      return d;
    };

    const last = pts[pts.length - 1];
    // The wick belongs to the moment of the touch, not to "now": it stays put as the chart moves on.
    const touch = wick ? markAt(pts, wick.atMs) : null;
    const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
    return {
      x,
      y,
      plotW,
      plotH,
      gutter,
      last,
      lastX: x(last.t),
      lastY: y(last.mark),
      touchX: touch ? x(touch.t) : null,
      touchY: touch ? y(touch.mark) : null,
      markPath: path((p) => p.mark),
      oraclePath: path((p) => p.oracle),
      ticks,
      right: PAD.l + plotW,
      bottom: PAD.t + plotH,
    };
  }, [history, liqPrice, strike, wick, side, width, height]);

  if (!model) {
    return (
      <div ref={wrap} style={fill ? undefined : { height }} className={`${box} flex items-center justify-center`}>
        <span className="mono text-[12px] text-ink-3">Waiting for Phoenix price…</span>
      </div>
    );
  }

  const { y, right, bottom, lastX, lastY } = model;
  const zoneEdge = strike ?? liqPrice;
  const zoneY = zoneEdge != null ? y(zoneEdge) : null;
  const liqY = liqPrice != null ? y(liqPrice) : null;
  const strikeY = strike != null ? y(strike) : null;
  const { touchX, touchY } = model;
  const candleX = touchX != null ? placeCandle(touchX, lastX, Math.min(22, model.gutter * 0.45)) : null;
  const wickY = wick ? y(wick.lowPx) : null;
  const markX = right - 16;
  const labelX = right + 6;

  // Keep the two right-hand labels from colliding.
  // Tags stay inside the plot's height: a line just off the scale keeps its tag on the frame.
  const inPlot = (v: number | null) => (v == null ? null : Math.min(bottom - 8, Math.max(PAD.t + 8, v)));
  let liqLabelY = inPlot(liqY);
  let strikeLabelY = inPlot(strikeY);
  if (liqLabelY != null && strikeLabelY != null && Math.abs(liqLabelY - strikeLabelY) < 15) {
    const mid = (liqLabelY + strikeLabelY) / 2;
    const strikeAbove = strikeLabelY <= liqLabelY;
    strikeLabelY = mid + (strikeAbove ? -8 : 8);
    liqLabelY = mid + (strikeAbove ? 8 : -8);
  }

  return (
    <div ref={wrap} className={`${box} ${wick?.phase === 1 ? "shake" : ""}`.trim() || undefined}>
      {/* max-w-full: the width state starts at 640 and follows the box, but a 640 px svg would also
          hold its box (a grid or flex item) open at 640, so the box never shrinks to a phone. A
          percentage max-width lets the box shrink; the observer then redraws at the real width. */}
      <svg width={width} height={height} className="max-w-full" role="img" aria-label={`${symbol} mark price against the liquidation line`}>
        <defs>
          <pattern id="airbag-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="9" height="9" fill="rgba(255, 77, 0, 0.06)" />
            <rect width="3.2" height="9" fill="rgba(255, 77, 0, 0.26)" />
          </pattern>
          <clipPath id="airbag-plot">
            <rect x={PAD.l} y={PAD.t} width={model.plotW} height={model.plotH} />
          </clipPath>
        </defs>

        {/* plot frame + grid */}
        <rect x={PAD.l} y={PAD.t} width={model.plotW} height={model.plotH} className="fill-bone stroke-ink" strokeOpacity="0.18" />
        {model.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={right} y1={y(v)} y2={y(v)} className="stroke-chart-grid" strokeWidth="1" />
            {/* an axis tick that would sit under the K / LIQ tag is dropped */}
            {[liqLabelY, strikeLabelY].every((ly) => ly == null || Math.abs(ly - y(v)) > TAG_CLEARANCE) && (
              <text x={labelX} y={y(v) + 3.5} className="mono fill-ink-3" fontSize="10" data-part="axis-price">
                {fmtPrice(symbol, v)}
              </text>
            )}
          </g>
        ))}

        <g clipPath="url(#airbag-plot)">
          {/* hatched Airbag payout zone: below K for longs, above K for shorts */}
          {zoneY != null && (
            <rect
              x={PAD.l}
              y={side === "long" ? zoneY : PAD.t}
              width={model.plotW}
              height={Math.max(0, side === "long" ? bottom - zoneY : zoneY - PAD.t)}
              fill="url(#airbag-hatch)"
              data-part="payout-zone"
              data-side={side}
            />
          )}
          {zoneY != null && (
            <text
              x={PAD.l + 10}
              y={side === "long" ? Math.min(bottom - 8, zoneY + 18) : Math.max(PAD.t + 14, zoneY - 10)}
              className="mono fill-orange"
              fontSize="10"
              fontWeight="700"
              letterSpacing="0.08em"
            >
              AIRBAG PAYOUT ZONE
            </text>
          )}

          {strikeY != null && (
            <line x1={PAD.l} x2={right} y1={strikeY} y2={strikeY} className="stroke-orange" strokeWidth="1.5" data-part="strike-line" />
          )}
          {liqY != null && (
            <line x1={PAD.l} x2={right} y1={liqY} y2={liqY} className="stroke-red" strokeWidth="1.5" strokeDasharray="7 5" data-part="liq-line" />
          )}

          <path d={model.oraclePath} fill="none" className="stroke-ink-3" strokeWidth="1" strokeLinejoin="round" />
          <path d={model.markPath} fill="none" className="stroke-ink" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

          {/* demo wick: crimson candle through the dashed liq line */}
          {wick && wickY != null && candleX != null && touchX != null && touchY != null && (
            <g data-part="wick-candle" data-x={candleX.toFixed(1)}>
              <line
                x1={touchX}
                y1={touchY}
                x2={candleX}
                y2={wickY}
                className="stroke-red"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="600"
                style={{ animation: "draw 520ms ease-in both" }}
              />
              <rect
                x={candleX - 5}
                y={Math.min(touchY, wickY)}
                width="10"
                height={Math.max(2, Math.abs(wickY - touchY))}
                className="flash fill-red"
              />
            </g>
          )}
        </g>

        {/* live price dot + tag */}
        <circle cx={lastX} cy={lastY} r="4" className="fill-ink" data-part="live-dot" data-x={lastX.toFixed(1)} />
        <circle cx={lastX} cy={lastY} r="7" fill="none" strokeOpacity="0.25" className="pulse-dot stroke-ink" />

        {/* armed mark: the logo sitting on K, waiting */}
        {armed && strikeY != null && !wick && (
          <g transform={`translate(${markX} ${strikeY})`} data-part="armed-mark">
            <CatchMark size={22} />
          </g>
        )}
        {/* deployed: the logo pops at K where the wick was caught */}
        {wick && wick.phase >= 2 && strikeY != null && candleX != null && (
          <g transform={`translate(${Math.max(PAD.l + 36, Math.min(candleX, right - 40))} ${strikeY})`} data-part="cushion-mark">
            <g className="cushion" style={{ transformOrigin: "50% 50%", transformBox: "fill-box" as const }}>
              <CatchMark size={64} />
            </g>
          </g>
        )}

        {/* right-hand line labels */}
        {strikeLabelY != null && strike != null && (
          <g transform={`translate(${labelX} ${strikeLabelY})`} data-part="chart-tag">
            <rect x="-2" y="-8" width="84" height="16" rx="3" className="fill-orange" />
            <text x="3" y="3.5" className="mono" fontSize="9.5" fontWeight="700" fill="#111111">
              K {fmtPrice(symbol, strike)}
            </text>
          </g>
        )}
        {liqLabelY != null && liqPrice != null && (
          <g transform={`translate(${labelX} ${liqLabelY})`} data-part="chart-tag">
            <rect x="-2" y="-8" width="84" height="16" rx="3" className="fill-card stroke-red" />
            <text x="3" y="3.5" className="mono fill-red" fontSize="9.5" fontWeight="700">
              LIQ {fmtPrice(symbol, liqPrice)}
            </text>
          </g>
        )}

        {/* legend */}
        <g transform={`translate(${PAD.l} ${height - 6})`} className="mono fill-ink-3" fontSize="10">
          <line x1="0" x2="16" y1="-3.5" y2="-3.5" className="stroke-ink" strokeWidth="2" />
          <text x="21" y="0">MARK</text>
          <line x1="62" x2="78" y1="-3.5" y2="-3.5" className="stroke-ink-3" strokeWidth="1" />
          <text x="83" y="0">ORACLE</text>
          <line x1="136" x2="152" y1="-3.5" y2="-3.5" className="stroke-red" strokeWidth="1.5" strokeDasharray="4 3" />
          <text x="157" y="0">LIQ PRICE</text>
          {model.plotW > 360 && (
            <text x={model.plotW} y="0" textAnchor="end">
              PHOENIX · LAST 30 MIN
            </text>
          )}
        </g>
      </svg>
    </div>
  );
}
