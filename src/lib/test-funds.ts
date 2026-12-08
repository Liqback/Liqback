/**
 * Liqback's test funds: the amounts, limits and words both the keeper (keeper/test-funds.ts) and the
 * page (./funding) use. Pure, no I/O. DEV_PROMPT_TONIGHT Session 2 / DECLUTTER_SPEC §0.1, §4.6.
 *
 * Every claim comes out of a separate test-funds wallet the keeper derives from its own key
 * (keeper/test-funds-wallet.ts), never out of the keeper's wallet: claims cannot touch the keeper's SOL
 * runway or the mUSDC it seeds pools with. When that wallet is short, a claim is refused.
 *
 * The limits, and why:
 *   - one claim per wallet per rolling 24 hours: a visitor who spends their 100 mUSDC can come back
 *     tomorrow; a fresh burner (every private window is one) is held by the next two limits;
 *   - TEST_FUNDS_PER_IP_DAY per network per 24 hours: judges in one room share one public IP, so this
 *     must let a room of people (or about half that, each with a phone and a laptop) claim, while one
 *     script on one connection gets 15 claims and stops;
 *   - TEST_FUNDS_GLOBAL_DAY across everyone per 24 hours: the wallet holds about 100 claims, so a full
 *     day of abuse from rotating addresses still leaves it at least two and a half days, and health
 *     turns amber (TEST_FUNDS_WARN_CLAIMS) days before it is empty.
 * The network a request comes from is only as good as the forwarded IP the site route passes on, which
 * a VPN, a phone carrier's shared address or IPv6 rotation can change: the global cap is the backstop.
 */

/** Test mUSDC per claim. */
export const TEST_FUNDS_USDC = 100;
/** Devnet SOL per claim, for fees: sent only to a wallet holding less than this. */
export const TEST_FUNDS_SOL = 0.02;
/** Claims per wallet: one per this many seconds (24 hours, rolling). */
export const TEST_FUNDS_WALLET_SECS = 86_400;
/** Claims per network (hashed IP; an IPv6 /64) per 24 hours. */
export const TEST_FUNDS_PER_IP_DAY = 15;
/** Claims across all wallets per 24 hours. */
export const TEST_FUNDS_GLOBAL_DAY = 40;
/** Health warns (amber) when the test-funds wallet can serve fewer claims than this. */
export const TEST_FUNDS_WARN_CLAIMS = 20;
/** A wallet holding at least this much test mUSDC needs no claim. */
export const TEST_FUNDS_FUNDED_USDC = TEST_FUNDS_USDC;

/** Rent-exempt minimum of an SPL token account (165 bytes): paid when the wallet has none yet. */
export const TOKEN_ACCOUNT_RENT_SOL = 0.00203928;
/** One signature's fee (5,000 lamports). */
export const TX_FEE_SOL = 0.000005;
/** The most SOL one claim takes out of the test-funds wallet: the fee grant, a new token account and the fee. */
export const CLAIM_MAX_SOL = TEST_FUNDS_SOL + TOKEN_ACCOUNT_RENT_SOL + TX_FEE_SOL;
/**
 * SOL the test-funds wallet always keeps: the rent-exempt minimum of a plain account (890,880 lamports).
 * Solana refuses a transaction that would leave the paying wallet between 0 and this, so a claim that
 * would dip into it is refused as "empty" instead of failing on the way.
 */
export const TEST_FUNDS_RESERVE_SOL = 0.00089088;

/** SOL one claim spends from the test-funds wallet, before it is sent. */
export function claimSolCost(opts: { sendsSol: boolean; hasTokenAccount: boolean }): number {
  return (opts.sendsSol ? TEST_FUNDS_SOL : 0) + (opts.hasTokenAccount ? 0 : TOKEN_ACCOUNT_RENT_SOL) + TX_FEE_SOL;
}

/**
 * Full claims a wallet holding `usdc` mUSDC and `sol` SOL can still serve (each at its most costly, above
 * TEST_FUNDS_RESERVE_SOL), or null when either balance is not known: an unread balance is never 0 claims.
 */
export function claimsLeft(usdc: number | null | undefined, sol: number | null | undefined): number | null {
  if (usdc == null || sol == null || !Number.isFinite(usdc) || !Number.isFinite(sol)) return null;
  const byUsdc = Math.floor(usdc / TEST_FUNDS_USDC + 1e-9);
  const bySol = Math.floor((sol - TEST_FUNDS_RESERVE_SOL) / CLAIM_MAX_SOL + 1e-9);
  return Math.max(0, Math.min(byUsdc, bySol));
}

/** The one button label, in the cover card and the wallet menu. */
export const TEST_FUNDS_LABEL = "Get test funds from Liqback";

/** "about 5 hours", "about 12 minutes": how long until a limit frees up. */
export function waitWords(secs: number): string {
  if (secs < 90) return `about ${Math.max(1, Math.round(secs))} second${Math.round(secs) === 1 ? "" : "s"}`;
  if (secs < 90 * 60) {
    const m = Math.ceil(secs / 60);
    return `about ${m} minute${m === 1 ? "" : "s"}`;
  }
  const h = Math.round(secs / 3600);
  return `about ${h} hour${h === 1 ? "" : "s"}`;
}

/** The keeper's refusals, word for word (the unit tests pin each). */
export const TEST_FUNDS_COPY = {
  alreadyClaimed: (waitSecs: number) => `This wallet already claimed its test funds today. Come back in ${waitWords(waitSecs)}.`,
  perIp: (waitSecs: number) =>
    `This network has claimed test funds ${TEST_FUNDS_PER_IP_DAY} times in the last 24 hours, its limit. Try again in ${waitWords(waitSecs)}.`,
  dailyLimit: (waitSecs: number) =>
    `Daily limit reached: Liqback has sent its ${TEST_FUNDS_GLOBAL_DAY} test-fund claims for the last 24 hours. Try again in ${waitWords(waitSecs)}.`,
  walletShort: "Liqback's test-funds wallet is empty right now, so it cannot send test funds until it is refilled.",
  alreadyFunded: `This wallet already holds ${TEST_FUNDS_FUNDED_USDC} test mUSDC or more: enough for cover.`,
  off: "Liqback's test funds are for devnet wallets, which are off on this deployment.",
  notConfigured: "Liqback's test-funds wallet is not configured on this deployment.",
  ownWallet: "That is one of Liqback's own wallets.",
  rpc: "Devnet RPC is rate-limiting; try again in a few seconds.",
} as const;
