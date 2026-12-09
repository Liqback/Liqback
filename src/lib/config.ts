/**
 * Client-safe configuration + the cluster guard.
 *
 * The pm-AMM program ID is the same on devnet and mainnet (where it holds real
 * USDC), so the only thing standing between this app and real money is the
 * cluster + mint pair. We refuse to run on anything but devnet mUSDC.
 */
import { BRAND_LONG, BRAND_NAME } from "./brand";

export const DEVNET_USDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const PM_AMM_PROGRAM_ID_DEFAULT = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

/**
 * The footer's link to the source: an https URL, or nothing. Unset means no link at all, so a site whose
 * repository is still private never sends a judge to a GitHub 404.
 */
export function sourceLink(raw: string | undefined | null): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface AppConfig {
  cluster: "devnet";
  rpcUrl: string;
  programId: string;
  usdcMint: string;
  faucetUrl: string;
  phoenixApiUrl: string;
  demoMode: boolean;
  keeperUrl: string;
  appUrl: string;
  /** Where the source code lives, linked from the footer. Null until it is set (the repo may still be private). */
  sourceUrl: string | null;
}

export function assertDevnet(cluster: string | undefined, mint: string | undefined): void {
  if ((cluster ?? "devnet") !== "devnet") {
    throw new Error(
      `Liqback v1 is devnet-only. NEXT_PUBLIC_SOLANA_CLUSTER="${cluster}" is refused.`,
    );
  }
  if ((mint ?? DEVNET_USDC_MINT) !== DEVNET_USDC_MINT) {
    throw new Error(
      `Liqback v1 only accepts the devnet mUSDC mint ${DEVNET_USDC_MINT}. Got "${mint}".`,
    );
  }
}

// NEXT_PUBLIC_* must be referenced statically for Next to inline them.
const env = {
  cluster: process.env.NEXT_PUBLIC_SOLANA_CLUSTER,
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  programId: process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID,
  usdcMint: process.env.NEXT_PUBLIC_USDC_MINT,
  faucetUrl: process.env.NEXT_PUBLIC_PM_AMM_FAUCET_URL,
  phoenixApiUrl: process.env.NEXT_PUBLIC_PHOENIX_API_URL,
  demoMode: process.env.NEXT_PUBLIC_DEMO_MODE,
  keeperUrl: process.env.NEXT_PUBLIC_KEEPER_URL,
  appUrl: process.env.NEXT_PUBLIC_APP_URL,
  sourceUrl: process.env.NEXT_PUBLIC_SOURCE_URL,
};

assertDevnet(env.cluster, env.usdcMint);

export const config: AppConfig = {
  cluster: "devnet",
  rpcUrl: env.rpcUrl || "https://api.devnet.solana.com",
  programId: env.programId || PM_AMM_PROGRAM_ID_DEFAULT,
  usdcMint: DEVNET_USDC_MINT,
  faucetUrl: env.faucetUrl || "https://pm-amm-devnet.vercel.app/api/faucet",
  phoenixApiUrl: env.phoenixApiUrl || "https://perp-api.phoenix.trade",
  demoMode: (env.demoMode ?? "true") !== "false",
  keeperUrl: env.keeperUrl || "",
  appUrl: env.appUrl || "http://localhost:3000",
  sourceUrl: sourceLink(env.sourceUrl),
};

/** Where the position is read and where the cover lives, for the venue of the position on screen. */
export const clusterLabelFor = (venueName: string): string =>
  `Position: ${venueName} mainnet (read-only) · Cover: Solana devnet (mUSDC)`;
export const CLUSTER_LABEL = clusterLabelFor("Phoenix");

export const TAGLINE = "One tap and your liquidation pays you.";
/**
 * The product's name wherever it stands on its own: the page title, link previews, the manifest, the footer and the
 * README: the name (./brand) and whose traders it is for. The on-page H1 stays the TAGLINE.
 */
export const BRAND = BRAND_LONG;
/** What the product is, in the words the page title and link previews use. */
export const BRAND_LINE = "liquidation cover priced by pm-AMM";
/** The release label: the header badge, the page title, link previews and the README. */
export const RELEASE_LABEL = "Public Beta · Devnet";
/** The small note under the release label. No date. */
export const RELEASE_NOTE = "Mainnet coming soon";
/**
 * DECLUTTER_SPEC §1.1 (the first declutter pass): the cover card shows one price, one payout and one key;
 * window, trigger, cover size and auto-renew sit behind Adjust, and the math and the fine print behind an
 * info tap each. `false` puts the card back as it was (every choice and line on its face): a one-line rollback.
 */
export const DECLUTTER_V2: boolean = true;
/**
 * DECLUTTER_SPEC §7 "N2" (ranks 1, 5, 7, 8), its own switch: the practice position's side sits in Adjust and a choice that is
 * not on offer says why under its control; the real-trader note is one line with an info tap; Guardian, the
 * safety rules, the feeds, the latest liquidations, "what is real here" and the footer's trust note are rows
 * that open on a tap; the armed, locked and paid card says one thing and offers one key per moment. `false`
 * puts all of that back as the first pass left it, and leaves DECLUTTER_V2 as it is.
 */
export const DECLUTTER_N2: boolean = true;
/**
 * The simpler Get Covered page (Nathan, Dec 9: "too much stuff on the get covered screen"): the hero drops its
 * three-fact list; the Earn / Replay cards and the live activity feed leave the page (the header, the footer
 * and Earn Yield keep them); the safety rules, the latest liquidations, "How it works" and "What is real here" are
 * closed rows in one "More about Liqback" card; on a phone the quick bar (price, payout, Activate) shows from
 * the first screen. Needs DECLUTTER_N2. `false` puts the page back as it was.
 */
export const HOME_SIMPLE: boolean = true;

/** The one-line money disclosure in the footer. */
export const FUNDS_DISCLOSURE = "Devnet test funds only — no real money.";
export const SETTLEMENT_LINE = "Payout locks in on touch, claimable at settlement.";
/** The honest line next to Activate (SOLVENCY_ANTIGAMING_SPEC F1): the payout is parametric. */
export const PARAMETRIC_LINE = `${BRAND_NAME} pays on a price touch (parametric), not on your account's liquidation event.`;
/** The header nav's two pages, each with a one-line subtitle under its title. */
export const GET_COVERED_SUBTITLE = `Pay a small premium. If you get liquidated, ${BRAND_NAME} pays you.`;
export const EARN_YIELD_SUBTITLE = "Back the payouts and earn the premiums traders pay (estimated yield).";
/**
 * Safe and Boost deposits (YIELD_SPEC Y4). Off: P-W2 keeps them off until after Dec 15, and there is no deposit
 * endpoint yet (POST /api/yield/deposit is Y4's). The Earn form still takes any amount and shows its estimate
 * and checks (DECLUTTER_SPEC §8); its Deposit key stays disabled and says why. Turning this on alone opens
 * nothing: the form also needs a deposit handler, which only Y4 can give it.
 */
export const EARN_TRANCHE_DEPOSITS: boolean = false;
/**
 * Backing a cover pool with test money (E:\Claude\scratch\liqback-underwriting\DESIGN.md): Earn's direct-pool
 * section opens as its own step, offers live pools only while the keeper is still in them, shows each pool's
 * real result each way it can settle and the visitor's part of it, caps deposits and follows the keeper out.
 * Off: Earn is as it was. Stays off through judging (Dec 15); only the owner turns it on.
 */
export const EARN_POOL_BACKING: boolean = false;
/**
 * A local build can switch it on to test it (`NEXT_PUBLIC_EARN_POOL_BACKING=1 npm run build`), but only a build
 * with no hosted keeper (NEXT_PUBLIC_KEEPER_URL empty: the e2e and dev builds). The deployed site always has
 * one, so a stray variable on Vercel cannot open it there.
 */
export const poolBackingOn = (
  env: { flag?: string; keeperUrl?: string } = {
    flag: process.env.NEXT_PUBLIC_EARN_POOL_BACKING,
    keeperUrl: process.env.NEXT_PUBLIC_KEEPER_URL,
  },
): boolean => EARN_POOL_BACKING || (env.flag === "1" && !(env.keeperUrl ?? "").trim());

/**
 * More wallet connections (LIQBACK_MORE_WALLETS_HANDOFF §6), one flag per phase, all off: with every flag off the
 * wallet picker works as it did at 91f4201. They stay off through judging (Dec 15); only the owner turns one on.
 *  - CATALOG: Phase A, Jupiter Wallet and OKX Wallet under "Get a wallet". Neither documents Solana devnet, so a
 *    hands-on extension test comes before this goes on.
 *  - MWA: Phase B, Solana Mobile Wallet Adapter on Android Chrome. Not built yet; the flag holds its place.
 *  - COINBASE: Phase C, only if a hands-on test shows Coinbase Wallet signs a devnet transaction. Not built yet.
 */
export const MORE_WALLETS = Object.freeze({
  CATALOG: false,
  MWA: false,
  COINBASE: false,
});
/**
 * The CATALOG flag, or a local test build's `NEXT_PUBLIC_MORE_WALLETS_CATALOG=1`, honoured (as with pool backing)
 * only in a build with no hosted keeper: a stray variable on Vercel cannot list the new rows there.
 */
export const moreWalletsCatalogOn = (
  env: { flag?: string; keeperUrl?: string } = {
    flag: process.env.NEXT_PUBLIC_MORE_WALLETS_CATALOG,
    keeperUrl: process.env.NEXT_PUBLIC_KEEPER_URL,
  },
): boolean => MORE_WALLETS.CATALOG || (env.flag === "1" && !(env.keeperUrl ?? "").trim());

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const solscanAccount = (addr: string) =>
  `https://solscan.io/account/${addr}?cluster=devnet`;
export const predictMarketUrl = (marketId: number) =>
  `https://pm-amm-devnet.vercel.app/market/${marketId}`;
