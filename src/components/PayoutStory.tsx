"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  barState,
  candleState,
  candleX,
  nextStoryStep,
  STORY_BEATS,
  STORY_CANDLES,
  STORY_CHART_LABEL,
  STORY_CHARTS,
  STORY_EXAMPLE_LABEL,
  STORY_EXAMPLE_NOTE,
  STORY_MARK_DELAY_S,
  STORY_STAGGER_S,
  STORY_STEP_MS,
  STORY_STILL_MS,
  STORY_TITLE,
  storyCard,
  storyOffset,
  type StoryChart,
  type StoryPhase,
  type StoryStep,
} from "@/lib/home/story";
import { useStats } from "@/lib/use-stats";

const STEPS: readonly StoryStep[] = [1, 2, 3];

const labelStyle = (chart: StoryChart) => ({ fontSize: chart.font, fontWeight: 700, letterSpacing: "0.06em" }) as const;

/** The candle chart, drawn from src/lib/home/story.ts. Colours are the theme's own, so it reads in light too. */
function Chart({ chart, phase, className }: { chart: StoryChart; phase: StoryPhase; className: string }) {
  return (
    <svg
      viewBox={`0 0 ${chart.w} ${chart.h}`}
      role="img"
      aria-label={STORY_CHART_LABEL}
      data-part="story-chart"
      data-chart={chart.id}
      className={`w-full ${className}`}
    >
      {chart.gridY.map((y) => (
        <line key={y} x1="0" y1={y} x2={chart.w} y2={y} stroke="var(--chart-grid)" />
      ))}
      <line x1="0" y1={chart.liqY} x2={chart.w} y2={chart.liqY} stroke="var(--orange)" strokeWidth="1.5" strokeDasharray="7 6" />
      <text x="0" y={chart.liqLabelY} fill="var(--orange)" className="mono" style={labelStyle(chart)}>
        {chart.liqLabel}
      </text>
      {STEPS.map((step) => {
        const mark = chart.marks[step];
        const markX = candleX(chart, mark.at);
        const delay = (s: number) => ({ animationDelay: `${s.toFixed(2)}s` });
        return (
          <g key={step} className={`story-${candleState(step, phase)}`} data-part="story-candles" data-step={step} data-state={candleState(step, phase)}>
            {STORY_CANDLES[step].map((cd, j) => {
              const x = candleX(chart, storyOffset(step) + j);
              const ink = cd.up ? "var(--ink)" : "var(--ink-3)";
              return (
                <g key={j} className="cdl" style={delay(j * STORY_STAGGER_S[step])}>
                  <line x1={x} y1={cd.hi} x2={x} y2={Number.isNaN(cd.lo) ? chart.wickLow : cd.lo} stroke={ink} strokeWidth="1.5" />
                  <rect
                    x={x - chart.body / 2}
                    y={cd.top}
                    width={chart.body}
                    height={cd.h}
                    rx="1.5"
                    fill={cd.up ? "var(--card)" : "var(--ink-3)"}
                    stroke={ink}
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
            <g className="cdl" style={delay(STORY_MARK_DELAY_S[step])} data-part="story-mark">
              {step === 2 ? (
                <>
                  {/* Where the wick touches the line: a ring, and a second one that pulses outward. */}
                  <circle className="story-ping" cx={markX} cy={chart.liqY} r={chart.ringR} fill="none" stroke="var(--orange)" strokeWidth="1.5" />
                  <circle cx={markX} cy={chart.liqY} r={chart.ringR} fill="none" stroke="var(--orange)" strokeWidth="1.5" />
                  <circle cx={markX} cy={chart.liqY} r="4.5" fill="var(--orange)" />
                </>
              ) : (
                <line x1={markX} y1={mark.y1} x2={markX} y2={mark.y2} stroke={step === 3 ? "var(--green)" : "var(--ink-3)"} />
              )}
              <text x={markX} y={mark.textY} textAnchor="middle" fill={step === 3 ? "var(--green)" : "var(--ink)"} className="mono" style={labelStyle(chart)}>
                {mark.text}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * "How a payout happens": Arm → Wick → Paid as a candle chart that draws itself, with a card per step.
 *
 * An illustration with example values, labelled so on the panel; nothing here is a live figure. The loop
 * starts once the panel is on screen (a still, complete chart first), a tap on a step stops it, and with
 * `prefers-reduced-motion` it never starts: the complete chart stays (also when a step is tapped), and the
 * steps still switch the card.
 * All three cards are in the page at once, stacked in one cell, so the panel keeps one height.
 */
export function PayoutStory({ className = "" }: { className?: string }) {
  const [phase, setPhase] = useState<StoryPhase>(0);
  const [auto, setAuto] = useState(false);
  /** `prefers-reduced-motion`: the chart stays complete and still; the steps only switch the card. */
  const [reduced, setReduced] = useState(false);
  const root = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A step was tapped: the loop is over for this visit. */
  const picked = useRef(false);
  const { stats } = useStats();
  const proof = stats?.proof ?? null;

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setReduced(true);
      return;
    }
    const run = (step: StoryStep) => {
      if (picked.current) return;
      setPhase(step);
      setAuto(true);
      timer.current = setTimeout(() => run(nextStoryStep(step)), STORY_STEP_MS[step]);
    };
    // Not before the panel is on screen: the still chart is seen first, then the story from its start.
    let started = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (started || !entries.some((e) => e.isIntersecting)) return;
        started = true;
        io.disconnect();
        timer.current = setTimeout(() => run(1), STORY_STILL_MS);
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const pick = useCallback((step: StoryStep) => {
    picked.current = true;
    if (timer.current) clearTimeout(timer.current);
    setAuto(false);
    setPhase(step);
  }, []);

  const shown = storyCard(phase);
  const drawn: StoryPhase = reduced ? 0 : phase;

  return (
    <section
      ref={root}
      id="how"
      aria-label={STORY_TITLE}
      data-part="payout-story"
      data-phase={phase}
      data-auto={auto}
      data-motion={reduced ? "reduced" : "full"}
      className={`story card px-4 pb-6 pt-6 sm:px-7 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="font-display text-[24px] font-bold leading-tight">{STORY_TITLE}</h2>
          <span className="badge badge-muted" data-part="story-example">
            {STORY_EXAMPLE_LABEL}
          </span>
        </div>
        <div role="group" aria-label="Step" className="flex flex-wrap gap-1.5">
          {STORY_BEATS.map((b) => (
            <button
              key={b.step}
              type="button"
              aria-pressed={b.step === shown}
              onClick={() => pick(b.step)}
              data-step={b.word.toLowerCase()}
              className="step-pill mono"
            >
              {b.n} {b.word.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div aria-hidden className="mt-3.5 flex gap-1.5" data-part="story-progress">
        {STEPS.map((step) => {
          const state = barState(step, phase, auto);
          return (
            <span key={step} data-state={state} className="relative h-[3px] flex-1 overflow-hidden rounded-[2px] bg-line">
              {state === "full" && <span className="absolute inset-y-0 left-0 w-full bg-orange" />}
              {state === "running" && <span className="story-fill" style={{ animationDuration: `${STORY_STEP_MS[step]}ms` }} />}
            </span>
          );
        })}
      </div>

      <div className="mt-5 grid grid-cols-1 items-center gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
        <div className="min-w-0">
          <Chart chart={STORY_CHARTS.wide} phase={drawn} className="hidden sm:block" />
          {/* A phone gets its own drawing: the wide one's labels would be 6px tall at this width. */}
          <Chart chart={STORY_CHARTS.small} phase={drawn} className="block sm:hidden" />
          <p className="mono mt-2 text-[11px] leading-snug text-ink-3" data-part="story-example-note">
            {STORY_EXAMPLE_NOTE}
          </p>
        </div>

        {/* One cell, three cards: the cell is as tall as the tallest, so a step never moves the page. */}
        <div className="grid" data-part="story-cards">
          {STORY_BEATS.map((b) => {
            const active = b.step === shown;
            return (
              <div
                key={b.step}
                data-part="story-card"
                data-step={b.word.toLowerCase()}
                data-active={active}
                aria-hidden={!active}
                className={`[grid-area:1/1] ${active ? "story-rise" : "invisible"}`}
              >
                <div className={`font-display text-[34px] font-bold leading-tight tracking-[-0.01em] ${b.step === 3 ? "text-green" : "text-ink"}`}>
                  {b.word}
                </div>
                <p className="mt-2.5 text-[17px] font-medium leading-[1.4] text-ink">{b.line}</p>
                {b.note && <p className="mt-1 text-[13px] leading-snug text-ink-2">{b.note}</p>}
                {/* The ticket: its heading and link sit around the list, not in it (a <dl> holds only terms). */}
                <div className="mono mt-4 rounded-xl border border-dashed border-edge-soft px-4 pb-1.5 pt-3.5 text-[12px]">
                  <div className="pb-2 font-bold uppercase tracking-[0.08em] text-ink-2">
                    {b.ticket} <span className="font-medium text-ink-3">· example</span>
                  </div>
                  <dl>
                    {b.rows.map((r) => (
                      <div key={r.label} className="flex justify-between gap-4 border-t border-line py-2">
                        <dt className="text-ink-2">{r.label}</dt>
                        <dd className="text-right font-bold text-ink">{r.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {b.step === 3 && (
                    // The example has no transactions of its own. This goes to a pool the keeper really settled
                    // (the one the proof strip links), or to /stats while there is none to name.
                    <div className="border-t border-line">
                      <Link
                        href={proof ? `/cover/${proof.pda}` : "/stats"}
                        data-part="story-real-link"
                        className="inline-flex min-h-[44px] items-center text-ink underline decoration-orange decoration-[1.5px] underline-offset-[3px] hover:text-orange"
                      >
                        {proof ? "See a real settled pool" : "See real settled pools"} <span aria-hidden>→</span>
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
