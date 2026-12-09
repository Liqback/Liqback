"use client";

import type { ReactNode } from "react";
import { useScrollFocus } from "@/lib/use-scroll-focus";

/** A box that scrolls sideways on a narrow screen (a wide table), named and reachable from the keyboard while it does. */
export function ScrollArea({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useScrollFocus<HTMLDivElement>();
  return (
    <div ref={ref} role="group" aria-label={label} className={`overflow-x-auto ${className}`.trim()}>
      {children}
    </div>
  );
}
