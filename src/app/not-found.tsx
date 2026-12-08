import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";

export const metadata: Metadata = { title: "Page not found" };

/** Where a lost visitor can go: the five pages a first visit needs (MASTER_DEV_HANDOFF D6). */
const NOT_FOUND_LINKS: { href: string; label: string; line: string }[] = [
  { href: "/", label: "Get Covered", line: "Arm cover on a demo or a real Phoenix position." },
  { href: "/earn", label: "Earn Yield", line: "Back the payouts and earn the premiums (estimates)." },
  { href: "/safety", label: "Safety", line: "Every open pool's vault, checkable on Solscan." },
  { href: "/replay", label: "Replay", line: "See what Liqback would have paid a liquidated trader." },
  { href: "/guide", label: "Guide", line: "How Liqback works, and the 60-second judge path." },
];

/**
 * Any address the site has no page for (a cover-pool address has its own "Pool not found"). A real 404 with the
 * site's header and footer, and the ways back in.
 */
export default function NotFound() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1040px] px-4 pb-4 pt-8 sm:px-6">
        <section className="card max-w-[680px] p-5 sm:p-7" aria-labelledby="not-found-title" data-part="not-found">
          <div className="px-1 sm:px-3">
            <span className="label">Error 404</span>
            <h1 id="not-found-title" className="font-display mt-2 text-[32px] font-bold leading-tight tracking-tight sm:text-[42px]">
              This page isn&apos;t here.
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              The link may be old or mistyped. Nothing you hold lives at a page address: cover is on Solana devnet and your policies are
              stored in this browser.
            </p>
            <nav aria-label="Where to next" className="mt-5">
              <ul className="list-none border-t-[1.5px] border-ink">
                {NOT_FOUND_LINKS.map((l) => (
                  <li key={l.href} className="flex flex-col gap-0.5 border-b border-ink/15 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
                    <Link
                      href={l.href}
                      data-part="not-found-link"
                      className="font-display w-[130px] shrink-0 text-[17px] font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[5px] hover:text-orange"
                    >
                      {l.label}
                    </Link>
                    <span className="text-[13.5px] leading-snug text-ink-2">{l.line}</span>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
