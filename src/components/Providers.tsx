"use client";

import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { AppProvider } from "@/lib/app-context";
import { AccentSync } from "./AccentPicker";
import { TourProvider } from "./tour/TourButton";
import { TriggerMoment } from "./TriggerMoment";

export function Providers({ children }: { children: ReactNode }) {
  return (
    // Hidden tabs stop polling (SWR default) so we stay inside public RPC limits.
    <SWRConfig value={{ revalidateOnFocus: true, refreshWhenHidden: false, shouldRetryOnError: true, errorRetryInterval: 5000 }}>
      <AccentSync />
      <AppProvider>
        <TourProvider>{children}</TourProvider>
        {/* Your cover's payout locking, and touches on other covers: on every page (src/lib/trigger/moment.ts). */}
        <TriggerMoment />
      </AppProvider>
    </SWRConfig>
  );
}
