"use client";

import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/lib/app-context";
import { DECLUTTER_N2, solscanAccount, solscanTx } from "@/lib/config";
import { FEED_LISTS, FEED_LISTS_LABEL, FEED_TITLE, type FeedList } from "@/lib/folds";
import { fmtAgo, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import type { KeeperMarket, PolicyEvent } from "@/lib/types";
import { fmtLag } from "./ProofStrip";
import { Pills } from "./ui";

const VERB: Record<PolicyEvent["kind"], string> = {
  buy: "bought cover",
  sell: "sold cover",
  claim: "claimed payout",
  "lp-deposit": "underwrote",
  "lp-withdraw": "withdrew liquidity",
};

/** Why a trade the keeper flagged is not in the traction counts (demo pools carry the demo tag instead). */
const EXCLUDED: Record<"unknown-pool" | "over-insured", { text: string; title: string }> = {
  "over-insured": {
    text: "over the cap · not counted",
    title: "This wallet held more cover in the pool than the per-policy cap the site sells. Its trades are real devnet transactions, but the traction counts leave them out.",
  },
  "unknown-pool": {
    text: "not counted",
    title: "This pool is not one the keeper can vouch for any more, so the traction counts leave its trades out.",
  },
};

const tagClass = "mono ml-2 whitespace-nowrap rounded-full border border-ink/25 px-1.5 py-px text-[10px] uppercase tracking-wide text-ink-2";

/**
 * DECLUTTER_SPEC §5.3: the section is labelled once, and a row carries a chip only where it differs.
 * A row with no chip is a sandbox pool (its wick comes from the demo tool); a pool that runs on live
 * prices says "Live". Neither the sandbox pools nor Liqback's own test wallets are in the traction counts.
 */
export const FEED_SECTION_LABEL = "Sandbox · test wallets";
export const FEED_SECTION_NOTE =
  "Rows without a chip are sandbox pools: the wick comes from the demo tool. A pool on live prices is marked Live. Sandbox pools and Liqback's own test wallets are real devnet transactions, but the traction counts leave them out.";
export const FEED_LIVE_LABEL = "Live";
const FEED_LIVE_NOTE = "A live-prices pool: it resolves from recorded Phoenix prices only. There is no simulator on it.";
const TEST_WALLET_NOTE = "This is one of Liqback's own test wallets. Its trades are real devnet transactions, but the traction counts leave them out.";

/** What a feed row's pool is: "sandbox" (a demo pool), "live", or "unknown" when the keeper no longer lists it. */
export function feedPoolKind(m: Pick<KeeperMarket, "demo"> | null | undefined): "sandbox" | "live" | "unknown" {
  return m == null ? "unknown" : m.demo ? "sandbox" : "live";
}

function LiveTag() {
  return (
    <span className={tagClass} data-part="feed-live-tag" title={FEED_LIVE_NOTE}>
      {FEED_LIVE_LABEL}
    </span>
  );
}

const poolName = (m: Pick<KeeperMarket, "symbol" | "dir" | "strike">) => `${m.symbol} ${m.dir === "DN" ? "↓" : "↑"} ${fmtPrice(m.symbol, m.strike)} pool`;

/** Pools the keeper settled most recently, newest first. */
export function recentSettled(markets: KeeperMarket[], limit: number): KeeperMarket[] {
  return markets
    .filter((m) => m.resolved)
    .sort((a, b) => b.resolved!.ts - a.resolved!.ts)
    .slice(0, limit);
}

/** Live policy feed, straight from indexed on-chain transactions, then the pools settled most recently. */
export function PolicyFeed({ limit = 3 }: { limit?: number }) {
  const { keeper, burner, now } = useApp();
  const me = burner.publicKey?.toBase58();
  const events = (keeper?.events ?? []).filter((e) => e.wallet !== keeper?.keeper).slice(0, limit);
  const markets = new Map((keeper?.markets ?? []).map((m) => [m.pda, m]));
  const settled = recentSettled(keeper?.markets ?? [], limit);
  // DECLUTTER_SPEC F1, F2: one card, "Live activity", with the trades and the settled pools as its two lists.
  // The list that is not picked stays in the page, not on screen.
  const [list, setList] = useState<FeedList>("activity");
  const allStats = (
    <Link href="/stats" className="mono text-[10.5px] text-ink-3 underline decoration-ink/30 underline-offset-2 hover:text-orange">
      all stats →
    </Link>
  );

  return (
    <>
      <div data-part="policy-feed">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="label">{DECLUTTER_N2 ? FEED_TITLE : "Live policy feed"}</span>
            {/* The one label for both lists in this card (DECLUTTER_SPEC §5.3): no chip on each row. */}
            <span className="badge badge-muted" data-part="feed-section-chip" title={FEED_SECTION_NOTE}>
              {FEED_SECTION_LABEL}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="mono text-[10.5px] text-ink-3">on-chain · devnet</span>
            {DECLUTTER_N2 && allStats}
          </span>
        </div>
        {DECLUTTER_N2 && <Pills label={FEED_LISTS_LABEL} options={[...FEED_LISTS]} value={list} onChange={setList} className="mt-3" />}
        {events.length === 0 ? (
          <p className="mono mt-3 text-[12.5px] text-ink-3" hidden={DECLUTTER_N2 && list !== "activity"} data-part="activity-empty">
            No policies yet. Arm one on Get Covered and it shows up here.
          </p>
        ) : (
          <ul className="mt-3 flex flex-col" hidden={DECLUTTER_N2 && list !== "activity"} data-part="activity-rows">
            {events.map((e) => {
              const m = markets.get(e.market);
              const kind = feedPoolKind(m);
              return (
                <li
                  key={`${e.sig}:${e.kind}`}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-ink/12 py-2.5 last:border-0"
                  // What the row is, exactly, whether or not it carries a chip.
                  data-pool={kind}
                  data-test-wallet={e.test ? "true" : undefined}
                  title={e.test && kind === "sandbox" ? TEST_WALLET_NOTE : undefined}
                >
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
                      {m ? poolName(m) : "pool"}
                    </Link>
                    {/* A line may break before each tag: a pool's name and two tags in one piece are wider than a 320px phone. */}
                    {kind === "live" && <wbr />}
                    {kind === "live" && <LiveTag />}
                    {((e.test && kind !== "sandbox") || (!e.test && (e.excluded === "over-insured" || e.excluded === "unknown-pool"))) && <wbr />}
                    {/* On a sandbox pool the section's label already says it; off one, a test wallet is the row's own news. */}
                    {e.test && kind !== "sandbox" && (
                      <span className={tagClass} data-part="feed-test-tag" title={TEST_WALLET_NOTE}>
                        test wallet · not counted
                      </span>
                    )}
                    {!e.test && (e.excluded === "over-insured" || e.excluded === "unknown-pool") && (
                      <span className={tagClass} data-part="feed-excluded-tag" title={EXCLUDED[e.excluded].title}>
                        {EXCLUDED[e.excluded].text}
                      </span>
                    )}
                  </span>
                  <a className="hit mono ml-auto text-[11px] text-ink-3 underline underline-offset-2" href={solscanTx(e.sig)} target="_blank" rel="noreferrer">
                    tx ↗
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {/* Settled pools are on-chain facts whoever traded in them: the feed is never empty while the keeper works. */}
      <div className={DECLUTTER_N2 ? "" : "mt-4 border-t border-ink/15 pt-3"} data-part="settled-feed" hidden={DECLUTTER_N2 && list !== "settled"}>
        {!DECLUTTER_N2 && (
          <div className="flex items-center justify-between">
            <span className="label">Recently settled pools</span>
            {allStats}
          </div>
        )}
        {settled.length === 0 ? (
          <p className="mono mt-3 text-[12.5px] text-ink-3">{keeper ? "No pool has settled yet." : "Loading the keeper's pools…"}</p>
        ) : (
          <ul className="mt-2 flex flex-col">
            {settled.map((m) => {
              const r = m.resolved!;
              const lag = r.sig && r.ts >= m.endTs ? r.ts - m.endTs : null;
              return (
                <li
                  key={m.pda}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-ink/12 py-2 last:border-0"
                  data-part="settled-row"
                  data-pool={feedPoolKind(m)}
                >
                  <span className="mono w-[68px] shrink-0 text-[11px] text-ink-3">{fmtAgo(r.ts, now)}</span>
                  <span className="text-[13.5px] text-ink">
                    <Link href={`/cover/${m.pda}`} className="underline decoration-ink/30 underline-offset-2 hover:decoration-orange">
                      {poolName(m)}
                    </Link>{" "}
                    settled <span className={`mono font-semibold ${r.side === "yes" ? "text-green" : "text-ink"}`}>{r.side.toUpperCase()}</span>
                    {lag != null && <span className="mono text-[12px] text-ink-3"> · {fmtLag(lag)} after expiry</span>}
                    {!m.demo && <LiveTag />}
                  </span>
                  <a
                    className="hit mono ml-auto text-[11px] text-ink-3 underline underline-offset-2"
                    href={r.sig ? solscanTx(r.sig) : solscanAccount(m.pda)}
                    target="_blank"
                    rel="noreferrer"
                    data-part="settled-link"
                  >
                    {r.sig ? "resolve tx ↗" : "pool ↗"}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
