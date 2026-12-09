import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Footer } from "@/components/Footer";
import { ProfileEditor } from "@/components/ProfileEditor";
import { TopBar } from "@/components/TopBar";
import { ProfileTile, TEST_MONEY_LABEL, WalletCovers, WalletName } from "@/components/WalletProfileView";
import { solscanAccount } from "@/lib/config";
import { isSolanaAddress } from "@/lib/engine/guards";
import { fmtCstDateTime, shortAddr } from "@/lib/format";
import { loadActivity } from "@/lib/server/activity";
import { isCounted, walletHistory, WINDOW_WORDS } from "@/lib/stats/activity";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ wallet: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { wallet } = await params;
  if (!isSolanaAddress(wallet)) return { title: "Wallet not found" };
  return {
    title: `Wallet ${shortAddr(wallet)}`,
    description: "A wallet's Liqback covers on Solana devnet, read from chain: each cover's pool, premium, payout and Solscan links. Test money only.",
  };
}

/**
 * A wallet's public profile: its covers in the keeper's event window, from the keeper's index of chain (src/lib/stats/activity.ts),
 * with its totals. Sandbox covers are labelled; nothing is counted that /stats would not count. A name and
 * colour show only when the wallet signed for them (src/lib/profile).
 */
export default async function ProfilePage({ params }: Props) {
  const { wallet } = await params;
  if (!isSolanaAddress(wallet)) notFound();
  const read = await loadActivity();
  const activity = read.ok ? read.activity : null;
  const profile = activity?.profiles[wallet] ?? null;
  const history = activity ? walletHistory(activity, wallet) : null;
  const test = activity?.events.some((e) => e.wallet === wallet && e.test) ?? false;
  const counted = activity?.events.some((e) => e.wallet === wallet && e.kind === "buy" && isCounted(e)) ?? false;

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 pb-4 sm:px-6" data-part="profile-page">
        <section className="pb-2 pt-10 sm:pt-14">
          <span className="label" data-part="profile-label">
            Wallet profile · {TEST_MONEY_LABEL}
          </span>
          <h1 className="font-display mt-3 flex min-w-0 items-center gap-3 text-[36px] font-bold leading-[1.02] tracking-[-0.03em] text-ink sm:text-[52px]" data-part="profile-name-heading">
            <ProfileTile colour={profile?.colour} size={28} />
            <span className="min-w-0 break-words">
              <WalletName wallet={wallet} profile={profile} addressClass="text-[16px] tracking-normal sm:text-[18px]" />
            </span>
          </h1>
          <p className="mono mt-3 break-all text-[12px] text-ink-2" data-part="profile-address">
            <a href={solscanAccount(wallet)} target="_blank" rel="noopener noreferrer" className="underline decoration-ink/30 underline-offset-2 hover:text-ink">
              {wallet} ↗
            </a>
          </p>
          <p className="mt-3 max-w-[72ch] text-[14px] leading-relaxed text-ink-2">
            Recent covers this wallet bought from Liqback&apos;s pools ({WINDOW_WORDS}), read by the keeper from Solana devnet. Bought
            with free test mUSDC: nothing here is real money.{" "}
            {test ? (
              <b className="font-semibold text-ink" data-part="profile-test-wallet">
                This is one of Liqback&apos;s own test wallets: it is never counted on the leaderboard or in /stats.
              </b>
            ) : counted ? (
              <Link href="/leaderboard" className="font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange">
                See the leaderboard →
              </Link>
            ) : null}
          </p>
          {activity && (
            <p className="mono mt-2 text-[11.5px] text-ink-3" data-part="profile-freshness">
              Read from the keeper at {fmtCstDateTime(activity.now)}
              {profile && <> · name and colour signed by this wallet</>}
            </p>
          )}
        </section>
        {history && activity ? (
          <WalletCovers rows={history.rows} totals={history.totals} scope={activity.scope} />
        ) : (
          <p className="card mt-5 px-4 py-5 text-[14px] text-ink-2 sm:px-7" data-part="profile-unavailable">
            {read.ok ? "" : read.error} Reload in a few seconds.
          </p>
        )}
        <ProfileEditor wallet={wallet} profile={profile} />
      </main>
      <Footer />
    </>
  );
}
