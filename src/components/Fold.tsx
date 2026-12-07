"use client";

import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

/**
 * A row that opens on a tap (DECLUTTER_SPEC rank 7): one line that names a section and says its headline
 * fact, with the section inside. A native <details>, so the keyboard opens it and its words stay in the page
 * while it is closed. `defaultOpen` is where it starts and what it follows until the reader (or that default)
 * first opens or closes it; after that it stays as it was left.
 */
export function Fold({
  part,
  label,
  note,
  defaultOpen = false,
  children,
  className = "",
}: {
  part: string;
  label: ReactNode;
  /** The section's headline fact, after the label: `Off`, `max payout $500 per cover`. */
  note?: ReactNode;
  defaultOpen?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const [picked, setPicked] = useState<boolean | null>(null);
  const open = picked ?? defaultOpen;
  return (
    <details className={`group ${className}`.trim()} data-fold="true" data-part={part} open={open} onToggle={(e) => setPicked(e.currentTarget.open)}>
      <summary
        className="flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 py-1 text-[14px] leading-snug text-ink [&::-webkit-details-marker]:hidden"
        data-part="fold-summary"
      >
        <ChevronRight aria-hidden size={16} strokeWidth={2.5} className="shrink-0 text-ink-2 transition-transform group-open:rotate-90" />
        <span className="font-semibold" data-part="fold-label">
          {label}
        </span>
        {note != null && (
          <>
            <span className="text-ink-3"> · </span>
            <span className="text-ink-2" data-part="fold-note">
              {note}
            </span>
          </>
        )}
      </summary>
      <div className="pb-3 pt-2" data-part="fold-body">
        {children}
      </div>
    </details>
  );
}
