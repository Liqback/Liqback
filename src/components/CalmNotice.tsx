"use client";

import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { AirbagLogo } from "./AirbagLogo";

/**
 * A dependency is out (Phoenix, the keeper, the devnet RPC, the faucet): one calm, branded line on
 * paper, never a red alarm, and a key to try again now. What still works is said, not hidden.
 *
 * The title and the body are one sentence run (one status or alert element), so a reader, a screen
 * reader and a test all get the whole message in one piece; the retry key sits outside it.
 */
export function CalmNotice({
  title,
  children,
  onRetry,
  retryLabel = "Try again",
  busy = false,
  part,
  alert = false,
  className = "",
}: {
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  /** The retry is running: the key says so and waits. */
  busy?: boolean;
  /** data-part, for tests and for the layout around it. */
  part?: string;
  /** An answer to the visitor's own tap (role=alert); otherwise a status. */
  alert?: boolean;
  className?: string;
}) {
  return (
    <div data-part={part} className={`flex items-start gap-3 rounded-lg border-[1.5px] border-ink/25 bg-bone px-3 py-2.5 ${className}`.trim()}>
      <span className="mt-0.5 shrink-0">
        <AirbagLogo size={18} title="" />
      </span>
      <div className="min-w-0 flex-1">
        <p role={alert ? "alert" : "status"} className="text-[12.5px] leading-snug text-ink-2">
          <span className="font-semibold text-ink">{title}</span>
          {children ? <> {children}</> : null}
        </p>
        {onRetry && (
          <button type="button" className="key key-outline mt-2 px-3 py-1.5 text-[12.5px]" onClick={onRetry} disabled={busy}>
            <RefreshCw size={13} aria-hidden className={busy ? "animate-spin" : undefined} /> {busy ? "Trying…" : retryLabel}
          </button>
        )}
      </div>
    </div>
  );
}
