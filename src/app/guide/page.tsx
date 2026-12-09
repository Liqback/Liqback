import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Footer } from "@/components/Footer";
import { JsonLd } from "@/components/JsonLd";
import { TopBar } from "@/components/TopBar";
import { RELEASE_LABEL } from "@/lib/config";
import { faqJsonLd, pageMetadata } from "@/lib/seo";
import {
  earnParagraphs,
  faqs,
  getCoveredSteps,
  glossary,
  GUIDE_TITLE,
  JUDGE_STOPS,
  JUDGES_LINK,
  JUDGES_NO_PURCHASE,
  JUDGES_PAUSE_NOTE,
  JUDGES_TITLE,
  ROADMAP_LINE,
  safetyParagraphs,
  TOC,
  WHAT_BEATS,
  WHAT_PARAGRAPHS,
  WHY_DOC,
  whyPaused,
} from "./guideContent";
import { FaqToggle, SurgeNote } from "./GuideClient";
import { guideNumbers } from "./guideNumbers";
import { JudgeCoverTodo } from "./JudgeCoverTodo";

export const metadata: Metadata = pageMetadata("/guide");

const LINK = "font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange";
/** A link on a line of its own: 44px tall to tap below 1024px. */
const TAP = "inline-flex min-h-[44px] items-center lg:min-h-0";
const PROSE = "text-[15.5px] leading-relaxed text-ink-2";

/** A section heading with a "#" link to itself, shown on hover or focus (§2). */
function Heading({ id, eyebrow, children }: { id: string; eyebrow: string; children: ReactNode }) {
  return (
    <>
      <span className="label">{eyebrow}</span>
      <h2 id={`${id}-title`} className="font-display group mt-2 text-[26px] font-bold leading-tight tracking-tight text-ink sm:text-[30px]">
        {children}
        <a
          href={`#${id}`}
          aria-label={`Link to this section (${eyebrow})`}
          className="ml-2 text-ink-3 no-underline opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100"
        >
          #
        </a>
      </h2>
    </>
  );
}

function Paragraphs({ items }: { items: { lead: string; body: string }[] }) {
  return (
    <div className={`mt-3 space-y-3 ${PROSE}`}>
      {items.map((p) => (
        <p key={p.lead}>
          <b className="font-semibold text-ink">{p.lead}</b> {p.body}
        </p>
      ))}
    </div>
  );
}

function TocList({ part }: { part: string }) {
  // The phone and tablet sheet: a row 44px tall to tap. The sticky list beside the page (from 1024px) keeps its tight spacing.
  const sheet = part === "guide-toc-sheet";
  return (
    <ol className={`list-none text-[14px] ${sheet ? "" : "space-y-1.5"}`.trim()} data-part={part}>
      {TOC.map((t) => (
        <li key={t.id}>
          <a href={`#${t.id}`} className={`${sheet ? "flex min-h-[44px] items-center " : ""}text-ink-2 underline decoration-ink/25 underline-offset-[3px] hover:text-ink hover:decoration-orange`}>
            {t.label}
          </a>
        </li>
      ))}
    </ol>
  );
}

/**
 * `/guide` (GUIDE_AND_TOUR_SPEC §2): what Liqback is and getting covered first, for the trader; then the judge
 * quick-start (§5), which the one line under the title (JUDGES_LINK) reaches directly at #judges; then earning
 * yield, safety, why cover pauses, the FAQ and the glossary. Words from guideContent.ts, figures from guideNumbers.ts
 * (the same config the pages use); the live parts are the cover stop and the surge note, which read the keeper.
 */
export default function GuidePage() {
  const n = guideNumbers();
  const paused = whyPaused(n);
  return (
    <>
      {/* The FAQ below, word for word, for search engines. */}
      <JsonLd data={faqJsonLd(faqs(n))} />
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <div className="mx-auto grid max-w-[1040px] grid-cols-1 gap-10 pb-4 pt-8 sm:pt-10 lg:grid-cols-[200px_minmax(0,760px)]">
          {/* Sticky table of contents from 1024 px. */}
          <nav aria-label="On this page" className="hidden lg:block">
            <div className="sticky top-[150px]">
              <span className="label">On this page</span>
              <div className="mt-3">
                <TocList part="guide-toc" />
              </div>
            </div>
          </nav>

          <div className="min-w-0">
            <header data-part="guide-header">
              <div className="flex flex-wrap items-center gap-2">
                <span className="badge px-2 py-[3px] text-[10px] leading-none" data-part="guide-beta">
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
                <a href="#judges" className={`${LINK} ${TAP}`} data-part="guide-judges-link">
                  {JUDGES_LINK}
                </a>
                {/* The tour walks the home page, so it starts there (`?tour=1` opens it on arrival). */}
                <Link href="/?tour=1" className={`${LINK} ${TAP}`} data-part="replay-tour">
                  Replay the tour
                </Link>
              </p>
              {/* Collapsible table of contents on a phone and a tablet. */}
              <details className="mt-5 rounded-xl border-[1.5px] border-ink/30 px-4 py-2.5 lg:hidden" data-part="guide-toc-mobile">
                <summary className="label -my-2.5 cursor-pointer py-3.5">On this page</summary>
                <div className="pb-1">
                  <TocList part="guide-toc-sheet" />
                </div>
              </details>
            </header>

            <section id="what" aria-labelledby="what-title" className="mt-12 scroll-mt-32" data-part="what">
              <Heading id="what" eyebrow="What it is">
                What Liqback is
              </Heading>
              <Paragraphs items={WHAT_PARAGRAPHS} />
              <ol aria-label="Arm → Wick → Paid" className="mt-5 grid grid-cols-1 border-y-[1.5px] border-ink sm:grid-cols-3">
                {WHAT_BEATS.map((b, i) => (
                  <li key={b.word} className={`py-2.5 sm:px-4 sm:first:pl-0 ${i > 0 ? "border-t border-ink/15 sm:border-l sm:border-t-0" : ""}`}>
                    <span className="mono mr-2 text-[12px] font-bold text-ink-2">{b.n}</span>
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

            <section id="get-covered" aria-labelledby="get-covered-title" className="mt-12 scroll-mt-32" data-part="get-covered">
              <Heading id="get-covered" eyebrow="Get Covered">
                Getting covered, step by step
              </Heading>
              <ol className="mt-4 list-none space-y-3">
                {getCoveredSteps(n).map((s, i) => (
                  <li key={s.title} className="grid grid-cols-[34px_1fr] gap-x-2 border-b border-ink/12 pb-3">
                    <span className="mono pt-[2px] text-[12px] font-bold text-ink-2">{String(i + 1).padStart(2, "0")}</span>
                    <div className={PROSE}>
                      <p>
                        <b className="font-semibold text-ink">{s.title}</b> {s.body}
                      </p>
                      {s.points && (
                        <ul className="mt-1.5 list-disc space-y-1 pl-5">
                          {s.points.map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                        </ul>
                      )}
                      {s.see && (
                        <p className="mt-1 text-[13.5px] text-ink-2">
                          <span className="label mr-1.5 text-[10px]">What you&apos;ll see</span>
                          {s.see}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              <p className={`mt-4 ${PROSE}`}>
                If Activate is disabled and the card says the cover is paused, read{" "}
                <a href="#why-paused" className={LINK}>
                  why cover pauses
                </a>
                . Nothing is wrong.{" "}
                <Link href="/" className={LINK}>
                  Open Get Covered →
                </Link>
              </p>
            </section>

            <section id="judges" aria-labelledby="judges-title" className="card mt-12 scroll-mt-32 px-5 py-5 sm:px-7 sm:py-6" data-part="judges">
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
                      <span className="mono row-span-3 pt-[3px] text-[12px] font-bold text-ink-2 sm:row-span-2">{s.at}</span>
                      <span className="sm:row-span-2">
                        <span className="mono mr-1.5 text-[11px] text-ink-3">{i + 1}.</span>
                        <Link href={s.href} className={`${LINK} hit text-[15px]`} data-part="judge-stop-link">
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
                  <a href="#why-paused" className={LINK}>
                    Why is cover paused? →
                  </a>{" "}
                  ·{" "}
                  <Link href="/safety" className={LINK}>
                    Solvency ledger →
                  </Link>
                </p>
                {/* A Markdown file served as text, not a page: a plain anchor, so the browser loads the file. */}
                <p className="mt-2 text-[13.5px] leading-snug text-ink-2" data-part="judges-why-doc">
                  <a href={WHY_DOC.href} className={LINK}>
                    {WHY_DOC.label}
                  </a>{" "}
                  <span className="text-ink-3">{WHY_DOC.note}</span>
                </p>
              </div>
            </section>

            <section id="earn" aria-labelledby="earn-title" className="mt-12 scroll-mt-32" data-part="earn">
              <Heading id="earn" eyebrow="Earn Yield">
                Earning yield
              </Heading>
              <Paragraphs items={earnParagraphs(n)} />
              <p className={`mt-4 ${PROSE}`}>
                <Link href="/earn" className={LINK}>
                  Open Earn Yield →
                </Link>
              </p>
            </section>

            <section id="safety" aria-labelledby="safety-title" className="mt-12 scroll-mt-32" data-part="safety">
              <Heading id="safety" eyebrow="Safety">
                Safety, and how Liqback stays solvent
              </Heading>
              <Paragraphs items={safetyParagraphs(n)} />
              <p className={`mt-4 ${PROSE}`}>
                <Link href="/safety" className={LINK}>
                  Open the Solvency ledger →
                </Link>
              </p>
            </section>

            <section id="why-paused" aria-labelledby="why-paused-title" className="mt-12 scroll-mt-32" data-part="why-paused">
              <Heading id="why-paused" eyebrow="Why is cover paused?">
                The circuit breaker is Liqback&apos;s safety system working
              </Heading>
              <p className={`mt-3 ${PROSE}`}>{paused.intro}</p>
              <ol className={`mt-3 list-decimal space-y-1.5 pl-6 ${PROSE}`}>
                {paused.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <p className={`mt-3 ${PROSE}`}>{paused.banner}</p>
              <SurgeNote />
              <p className={`mt-3 ${PROSE}`}>{paused.example}</p>
              <p className={`mt-3 ${PROSE}`}>
                <b className="font-semibold text-ink">While you wait:</b> check the{" "}
                <Link href="/safety" className={LINK}>
                  Solvency ledger
                </Link>
                , run a{" "}
                <Link href="/replay" className={LINK}>
                  Replay
                </Link>
                , open a{" "}
                <Link href="/stats" className={LINK}>
                  settled pool&apos;s proof
                </Link>
                , or read the{" "}
                <Link href="/earn" className={LINK}>
                  Earn Yield
                </Link>{" "}
                numbers.
              </p>
            </section>

            <section id="faq" aria-labelledby="faq-title" className="mt-12 scroll-mt-32" data-part="faq">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <Heading id="faq" eyebrow="FAQ">
                    Questions
                  </Heading>
                </div>
                <FaqToggle />
              </div>
              <div className="mt-4 border-t-[1.5px] border-ink">
                {faqs(n).map((f) => (
                  <details key={f.id} id={`faq-${f.id}`} className="group scroll-mt-32 border-b border-ink/15">
                    <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 py-3 text-[15.5px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
                      {f.q}
                      {/* Drawn by CSS, so the question's text is the question alone. */}
                      <span aria-hidden className="mono shrink-0 text-[14px] text-ink-2 after:content-['+'] group-open:rotate-45" />
                    </summary>
                    <p className={`pb-3.5 ${PROSE}`}>{f.a}</p>
                  </details>
                ))}
              </div>
            </section>

            <section id="glossary" aria-labelledby="glossary-title" className="mt-12 scroll-mt-32" data-part="glossary">
              <Heading id="glossary" eyebrow="Glossary">
                Words Liqback uses
              </Heading>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[180px_1fr]">
                {glossary(n).map((g) => (
                  <div key={g.term} className="contents">
                    <dt className="text-[14.5px] font-semibold text-ink">{g.term}</dt>
                    <dd className="text-[14.5px] leading-snug text-ink-2">{g.def}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>
      </main>
      <Footer trustOpen />
    </>
  );
}
