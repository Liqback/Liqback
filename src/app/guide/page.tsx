import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { RELEASE_LABEL } from "@/lib/config";
import {
  GUIDE_TITLE,
  JUDGE_STOPS,
  JUDGES_NO_PURCHASE,
  JUDGES_PAUSE_NOTE,
  JUDGES_TITLE,
  ROADMAP_LINE,
  WHAT_BEATS,
  WHAT_PARAGRAPHS,
} from "./guideContent";
import { JudgeCoverTodo } from "./JudgeCoverTodo";

export const metadata: Metadata = {
  title: GUIDE_TITLE,
  description:
    "How Airbag works: a 60-second path for judges, what Airbag is and what it is not. Public Beta on Solana devnet, test funds only.",
};

const LINK = "font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange";

/**
 * `/guide` (GUIDE_AND_TOUR_SPEC §2): the judge quick-start first (§5), then what Airbag is. Static words from
 * guideContent.ts; the one live part is the cover stop, which says so while new SOL cover is paused.
 */
export default function GuidePage() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <div className="mx-auto max-w-[860px] pb-4 pt-8 sm:pt-10">
          <header data-part="guide-header">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge badge-orange px-2 py-[3px] text-[10px] leading-none" data-part="guide-beta">
                {RELEASE_LABEL}
              </span>
              <span className="label">Guide</span>
            </div>
            <h1 className="font-display mt-4 text-[38px] font-bold leading-[1.02] tracking-[-0.02em] text-ink sm:text-[52px]">{GUIDE_TITLE}</h1>
            <p className="mt-3 max-w-[64ch] text-[16px] leading-relaxed text-ink-2 sm:text-[17px]">
              Liquidation cover for Phoenix perp traders, priced by Predict&apos;s pm-AMM. Everything here runs on Solana devnet with free test
              mUSDC.
            </p>
            <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
              <a href="#judges" className={LINK}>
                Judge quick-start ↓
              </a>
              <a href="#what" className={LINK}>
                What Airbag is ↓
              </a>
            </p>
          </header>

          <section
            id="judges"
            aria-labelledby="judges-title"
            className="card mt-7 scroll-mt-28 px-5 py-5 sm:px-7 sm:py-6"
            data-part="judges"
          >
            <div className="px-1 sm:px-3">
              <span className="label">Judge quick-start · 60 seconds</span>
              <h2 id="judges-title" className="font-display mt-2 text-[24px] font-bold leading-tight tracking-tight text-ink sm:text-[28px]">
                {JUDGES_TITLE}
              </h2>
              <p className="mt-2 text-[14px] leading-snug text-ink-2" data-part="judges-no-purchase">
                {JUDGES_NO_PURCHASE}
              </p>
              <ol className="mt-5 list-none border-t-[1.5px] border-ink" data-part="judge-stops">
                {JUDGE_STOPS.map((s, i) => (
                  <li
                    key={s.id}
                    id={`judge-${s.id}`}
                    data-stop={s.id}
                    className="grid grid-cols-[54px_1fr] gap-x-3 gap-y-1 border-b border-ink/15 py-3.5 sm:grid-cols-[64px_150px_1fr] sm:gap-x-4"
                  >
                    <span className="mono row-span-3 pt-[3px] text-[12px] font-bold text-orange sm:row-span-2">{s.at}</span>
                    <span className="sm:row-span-2">
                      <span className="mono mr-1.5 text-[11px] text-ink-3">{i + 1}.</span>
                      <Link href={s.href} className={`${LINK} text-[15px]`} data-part="judge-stop-link">
                        {s.page}
                      </Link>
                      <span className="mono ml-1.5 text-[11px] text-ink-3">{s.href}</span>
                    </span>
                    <span className="text-[14px] leading-snug text-ink" data-part="judge-todo">
                      {s.buys ? <JudgeCoverTodo todo={s.todo} /> : s.todo}
                    </span>
                    <span className="text-[13px] leading-snug text-ink-2 sm:col-start-3" data-part="judge-see">
                      <span className="label mr-1.5 text-[10px]">You should see</span>
                      {s.see}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-4 text-[13.5px] leading-snug text-ink-2" data-part="judges-pause-note">
                {JUDGES_PAUSE_NOTE}{" "}
                <Link href="/safety" className={LINK}>
                  Solvency ledger →
                </Link>
              </p>
            </div>
          </section>

          <section id="what" aria-labelledby="what-title" className="mt-10 scroll-mt-28" data-part="what">
            <span className="label">What it is</span>
            <h2 id="what-title" className="font-display mt-2 text-[26px] font-bold leading-tight tracking-tight text-ink sm:text-[30px]">
              What Airbag is
            </h2>
            <div className="mt-3 space-y-3 text-[15.5px] leading-relaxed text-ink-2">
              {WHAT_PARAGRAPHS.map((p) => (
                <p key={p.lead}>
                  <b className="font-semibold text-ink">{p.lead}</b> {p.body}
                </p>
              ))}
            </div>
            <ol aria-label="Arm → Wick → Paid" className="mt-5 grid grid-cols-1 border-y-[1.5px] border-ink sm:grid-cols-3">
              {WHAT_BEATS.map((b, i) => (
                <li key={b.word} className={`py-2.5 sm:px-4 sm:first:pl-0 ${i > 0 ? "border-t border-ink/15 sm:border-l sm:border-t-0" : ""}`}>
                  <span className="mono mr-2 text-[12px] font-bold text-orange">{b.n}</span>
                  <span className="font-display text-[16px] font-bold uppercase tracking-[0.02em] text-ink">{b.word}</span>
                  <span className="mt-0.5 block text-[14px] leading-snug text-ink">{b.line}</span>
                </li>
              ))}
            </ol>
            {/* SESSION M, M1: one quiet line, plain text, nothing else. */}
            <p className="mono mt-6 text-[11px] tracking-[0.04em] text-ink-3" data-part="roadmap-line">
              {ROADMAP_LINE}
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
