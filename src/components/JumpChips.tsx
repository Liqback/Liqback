"use client";

import Link from "next/link";
import { useAppMaybe } from "@/lib/app-context";

/** Where the phone's jump row goes: the cover card on this page, then the three other places to look. */
export const JUMPS: { href: string; label: string }[] = [
  { href: "#protect", label: "Cover" },
  { href: "/replay", label: "Replay" },
  { href: "/safety", label: "Safety" },
  { href: "/earn", label: "Earn" },
];

/**
 * D9 (FINAL_SWEEP P2 item 7): the home page runs about 9,000 px on a phone, so the phone's pinned bar
 * carries one compact row of jumps under the nav. Phones only, home page only (TopBar mounts it there);
 * a wide screen keeps its header as it is. It pulls up into the bar's bottom padding, so the pinned bar
 * grows by about 20 px and stays under 15% of the screen (visual-audit "what follows the scroll").
 */
export function JumpChips() {
  const app = useAppMaybe();
  return (
    <nav
      aria-label="Jump to"
      data-part="jump-chips"
      className="mx-auto -mt-1.5 flex max-w-[1240px] items-center justify-center gap-1.5 px-4 pb-2 sm:hidden"
    >
      {/* The nav's own name says it to a screen reader. */}
      <span className="mono mr-0.5 text-[10px] uppercase leading-none tracking-[0.08em] text-ink-3" aria-hidden>
        Jump to
      </span>
      {JUMPS.map((j) => (
        <Link
          key={j.href}
          href={j.href}
          data-part="jump-chip"
          // Cover is a tap to trade, as Try it now is: the wallet gets its test funds now (FINAL_SWEEP P2-3).
          onClick={j.href === "#protect" ? () => app?.funding.request() : undefined}
          className="rounded-full border border-ink/30 px-2.5 py-[3px] text-[11.5px] font-semibold leading-none text-ink hover:border-ink"
        >
          {j.label}
        </Link>
      ))}
    </nav>
  );
}
