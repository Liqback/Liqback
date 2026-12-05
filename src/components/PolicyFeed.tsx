"use client";

import Link from "next/link";
import { useApp } from "@/lib/app-context";
import { solscanTx } from "@/lib/config";
import { fmtAgo, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import type { PolicyEvent } from "@/lib/types";

const VERB: Record<PolicyEvent["kind"], string> = {
  buy: "bought cover",
  sell: "sold cover",
  claim: "claimed payout",
  "lp-deposit": "underwrote",
  "lp-withdraw": "withdrew liquidity",
};

/** Live policy feed, straight from indexed on-chain transactions. */
export function PolicyFeed({ limit = 3 }: { limit?: number }) {
  const { keeper, burner, now } = useApp();
  const me = burner.publicKey?.toBase58();
  const events = (keeper?.events ?? []).filter((e) => e.wallet !== keeper?.keeper).slice(0, limit);
  const markets = new Map((keeper?.markets ?? []).map((m) => [m.pda, m]));

  return (
    <div data-part="policy-feed">
      <div className="flex items-center justify-between">
        <span className="label">Live policy feed</span>
        <span className="mono text-[10.5px] text-ink-3">on-chain · devnet</span>
      </div>
      {events.length === 0 ? (
        <p className="mono mt-3 text-[12.5px] text-ink-3">No policies yet. Arm one on Get Covered and it shows up here.</p>
      ) : (
        <ul className="mt-3 flex flex-col">
          {events.map((e) => {
            const m = markets.get(e.market);
            const pool = m
              ? `${m.symbol} ${m.dir === "DN" ? "↓" : "↑"} ${fmtPrice(m.symbol, m.strike)}${m.demo ? " sandbox" : ""} pool`
              : "pool";
            return (
              <li key={`${e.sig}:${e.kind}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-ink/12 py-2.5 last:border-0">
                <span className="mono w-[68px] shrink-0 text-[11px] text-ink-3">{fmtAgo(e.ts, now)}</span>
                <span className="text-[13.5px] text-ink">
                  <span className="mono">{e.wallet === me ? "You" : shortAddr(e.wallet)}</span> {VERB[e.kind]}{" "}
                  {e.kind === "buy" && (
                    <>
                      <span className="mono text-green">{fmtUsd(e.yes, 0)}</span> for <span className="mono">{fmtUsd(e.usdc)}</span> premium
                    </>
                  )}
                  {e.kind !== "buy" && <span className="mono">{fmtUsd(e.usdc)}</span>}
                  {" → "}
                  <Link href={`/cover/${e.market}`} className="underline decoration-ink/30 underline-offset-2 hover:decoration-orange">
                    {pool}
                  </Link>
                  {e.test && (
                    <span
                      className="mono ml-2 whitespace-nowrap rounded-full border border-ink/25 px-1.5 py-px text-[10px] uppercase tracking-wide text-ink-2"
                      data-part="feed-test-tag"
                      title="This is one of Airbag's own test wallets. Its trades are real devnet transactions, but the traction counts leave them out."
                    >
                      test wallet · not counted
                    </span>
                  )}
                </span>
                <a className="mono ml-auto text-[11px] text-ink-3 underline underline-offset-2" href={solscanTx(e.sig)} target="_blank" rel="noreferrer">
                  tx ↗
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
