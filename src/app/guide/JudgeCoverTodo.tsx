"use client";

import { useApp } from "@/lib/app-context";
import { JUDGE_COVER_PAUSED } from "./guideContent";
import { judgeCoverPaused } from "./judgePause";

/**
 * The cover stop's "do" line, which reads the same keeper state the Get Covered card reads (GUIDE_AND_TOUR_SPEC §5,
 * dev note a): while new SOL cover is paused it says so and what to do instead, rather than send a judge to a
 * disabled button. Until the first read lands, and when the keeper can't be read, it shows the plain step: the note
 * under the list already covers a pause.
 */
export function JudgeCoverTodo({ todo }: { todo: string }) {
  const { keeper, keeperUnreachable } = useApp();
  if (!judgeCoverPaused(keeper, keeperUnreachable)) return <span data-part="judge-cover-todo">{todo}</span>;
  return (
    <span data-part="judge-cover-paused" className="text-ink">
      <span className="badge badge-orange mr-1.5 px-1.5 py-[2px] align-[1px] text-[9.5px]">Paused now</span>
      {JUDGE_COVER_PAUSED}
    </span>
  );
}
