import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { LEADERBOARD_EMPTY, ProfileTile, TEST_MONEY_LABEL, WalletName } from "@/components/WalletProfileView";
import { fmtCstDateTime, fmtNum, fmtUsd } from "@/lib/format";
import { loadActivity } from "@/lib/server/activity";
import { leaderboard, notCountedSummary, WINDOW_WORDS } from "@/lib/stats/activity";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "Outside wallets on Liqback's devnet cover pools, ranked from chain by covers bought, payouts and total cover. Test money only.",
};

/**
 * Outside wallets ranked by covers bought, then payouts locked and claimed, then total cover. Who counts is
 * /stats's traction rule, applied by the keeper (src/lib/stats/activity.ts): never the keeper's wallets, its
 * test wallets or sandbox pools. A ranking and nothing more.
 */
export default async function LeaderboardPage() {
  const read = await loadActivity();
  const activity = read.ok ? read.activity : null;
  const rows = activity ? leaderboard(activity) : [];
  const left = activity ? notCountedSummary(activity) : null;
  const th = "label px-2 py-2 text-left text-[10.5px] font-semibold";
  const td = "mono px-2 py-2.5 text-[12.5px] text-ink";

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 pb-4 sm:px-6" data-part="leaderboard-page">
        <section className="pb-2 pt-10 sm:pt-14">
          <span className="label" data-part="leaderboard-label">
            Leaderboard · {TEST_MONEY_LABEL}
          </span>
          <h1 className="font-display mt-3 text-[36px] font-bold leading-[1.02] tracking-[-0.03em] text-ink sm:text-[52px]">Ranked from chain.</h1>
          <p className="mt-4 max-w-[72ch] text-[15px] leading-relaxed text-ink-2">
            Outside wallets ranked by covers bought, then payouts locked and claimed, then total cover. The same rule as{" "}
            <Link href="/stats" className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange">
              /stats
            </Link>{" "}
            decides who counts: never the keeper&apos;s own wallets, Liqback&apos;s test wallets or sandbox pools. Ranked from recent activity
            only ({WINDOW_WORDS}). Everything here is free test mUSDC.
          </p>
          {activity && (
            <p className="mono mt-2 text-[11.5px] text-ink-3" data-part="leaderboard-freshness">
              Read from the keeper at {fmtCstDateTime(activity.now)}
              {activity.scope === "recent" && <> · this keeper build shares fewer of its newest trades</>}
            </p>
          )}
        </section>

        <section className="card mt-5 px-4 py-5 sm:px-7" aria-labelledby="leaderboard-ranking" data-part="leaderboard-ranking">
          <h2 id="leaderboard-ranking" className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">
            Outside wallets
          </h2>
          {!activity ? (
            <p className="mt-2 text-[14px] text-ink-2" data-part="leaderboard-unavailable">
              {read.ok ? "" : read.error} Reload in a few seconds.
            </p>
          ) : rows.length === 0 ? (
            <div className="mt-3" data-part="leaderboard-empty">
              <p className="text-[16px] font-semibold text-ink">{LEADERBOARD_EMPTY}</p>
              <Link href="/" className="key key-primary mt-4 inline-flex">
                Get Covered
              </Link>
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse" data-part="leaderboard-table">
                <thead>
                  <tr className="border-b-[1.5px] border-ink">
                    <th className={th}>#</th>
                    <th className={th}>Wallet</th>
                    <th className={`${th} text-right`}>Covers</th>
                    <th className={`${th} text-right`}>Total cover</th>
                    <th className={`${th} text-right`}>Payouts locked</th>
                    <th className={`${th} text-right`}>Payouts claimed</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.wallet} className="border-b border-line" data-part="leaderboard-row">
                      <td className={td}>{r.rank}</td>
                      <td className={td}>
                        <Link href={`/profile/${r.wallet}`} className="inline-flex items-center gap-2 underline decoration-ink/30 underline-offset-2 hover:text-ink">
                          <ProfileTile colour={r.profile?.colour} />
                          <span>
                            <WalletName wallet={r.wallet} profile={r.profile} />
                          </span>
                        </Link>
                      </td>
                      <td className={`${td} text-right`}>{fmtNum(r.covers, 0)}</td>
                      <td className={`${td} text-right`}>{fmtUsd(r.coverUsd, 2)}</td>
                      <td className={`${td} text-right`}>{fmtUsd(r.lockedUsd, 2)}</td>
                      <td className={`${td} text-right`}>{fmtUsd(r.claimedUsd, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {left && left.buys > 0 && (
          <details className="card mt-5 px-4 py-4 sm:px-7" data-part="leaderboard-not-counted">
            <summary className="cursor-pointer text-[14px] font-semibold text-ink">Sandbox and test activity (not counted)</summary>
            <p className="mt-2 max-w-[80ch] text-[13px] leading-relaxed text-ink-2">
              {fmtNum(left.buys, 0)} cover {left.buys === 1 ? "buy" : "buys"} by {fmtNum(left.wallets, 0)} {left.wallets === 1 ? "wallet" : "wallets"} are left out of
              the ranking: {fmtNum(left.testBuys, 0)} by Liqback&apos;s own test wallets and {fmtNum(left.sandboxBuys, 0)} in sandbox pools, where the
              wick can be simulated. The rest, if any, were in pools the keeper no longer indexes or over the per-cover cap.
            </p>
          </details>
        )}
      </main>
      <Footer />
    </>
  );
}
