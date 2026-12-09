"use client";

import { useEffect, useState } from "react";
import { TAPE_FOLD_ROWS } from "@/lib/folds";
import { Fold } from "./Fold";
import { WICK_TAPE_ID } from "./LiquidationTape";
import { RiskRules } from "./RiskRules";
import { HowItWorksRow, WhatIsRealRow } from "./WhyPmAmm";
import { WickTape } from "./WickTape";

export const MORE_TITLE = "More about Liqback";
export const TAPE_ROW_LABEL = "Latest Phoenix liquidations";
export const TAPE_ROW_NOTE = "real fills, Phoenix mainnet";

/** True while the page's address points at the tape (the tape line's "Wick Tape" link): its row opens. */
function useHashIs(id: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const check = () => setOn(window.location.hash === `#${id}`);
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [id]);
  return on;
}

/**
 * HOME_SIMPLE: everything past the proof strip, as closed rows in one card: the safety rules, the latest
 * Phoenix liquidations, how it works and what is real here. Each keeps its words, its test hooks and its
 * tour anchor; nothing in it is needed to buy cover.
 */
export function HomeMore({ className = "" }: { className?: string }) {
  const tapeLinked = useHashIs(WICK_TAPE_ID);
  return (
    <section className={`card px-5 py-3 sm:px-7 ${className}`.trim()} aria-label={MORE_TITLE} data-part="home-more">
      <h2 className="label pb-1 pt-1">{MORE_TITLE}</h2>
      <div className="flex flex-col divide-y divide-ink/15">
        <RiskRules inCard />
        <section
          id={WICK_TAPE_ID}
          className="scroll-mt-32"
          aria-label="Latest Phoenix liquidations"
          data-part="wick-tape-mount"
          data-tour="wick-tape"
        >
          <Fold part="tape-fold" label={TAPE_ROW_LABEL} note={TAPE_ROW_NOTE} defaultOpen={tapeLinked}>
            <WickTape stat={false} fold={TAPE_FOLD_ROWS} />
          </Fold>
        </section>
        <HowItWorksRow />
        <WhatIsRealRow />
      </div>
    </section>
  );
}
