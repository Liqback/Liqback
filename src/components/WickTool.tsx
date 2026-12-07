import type { ReactNode } from "react";
import { WICK_TIP, WICK_TOOL_LABEL } from "@/lib/policy-face";
import { InfoTip } from "./InfoTip";

/**
 * The armed policy's demo tool (DECLUTTER_SPEC §3.3): the wick key in a dashed box under one label, with the
 * key's limits one tap away. The key itself is passed in: the policy card builds it.
 */
export function WickTool({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 rounded-xl border-[1.5px] border-dashed border-ink/50 p-3" data-part="wick-tool">
      <div className="mb-2 flex items-center gap-2">
        <span className="badge">{WICK_TOOL_LABEL}</span>
        <InfoTip topic={WICK_TIP.topic} title={WICK_TIP.title} part="tip-wick">
          <span>{WICK_TIP.body}</span>
          <span data-part="wick-limits">{WICK_TIP.limits}</span>
        </InfoTip>
      </div>
      {children}
    </div>
  );
}
