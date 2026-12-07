/**
 * Safe/Boost tranche settings (YIELD_SPEC §0.3, §2.4). One place for the waterfall (Y1), the
 * house-book ledger (Y2) and the Earn panel (Y3). Changing any of these needs the §5.5 backtest
 * gate re-run: Safe 0 runs ending below principal, honest-flow Boost 0 wipes.
 */

/** Safe coupon: Safe is paid first, this share of its pro-rata part of gross LP income. */
export const KAPPA = 0.4;
/** Display target: Boost is a third of the book (Boost = 50% of Safe). */
export const BOOST_TARGET = 1 / 3;
/** Hard floor: capacity = min(book, Boost / BOOST_FLOOR); at Boost = 0, no new pools. */
export const BOOST_FLOOR = 0.25;
/** Safe deposits are open while Boost ≥ this × Safe (Boost ≥ ⅓ of the book). */
export const SAFE_DEPOSIT_MIN_BOOST_RATIO = 0.5;
/** LPs (through the book) get this share of the creator fee; the project keeps the rest. */
export const LP_FEE_SHARE = 0.8;
/** Who pays pool rent the project share doesn't cover: the project on devnet. */
export const RENT_PAYER: "project" | "lp" = "project";
/** Epochs close at 00:00 UTC (6 PM CST). */
export const EPOCH_SECS = 86_400;
/** At most this share of a tranche's NAV is paid out per epoch (§2.5.5). */
export const MAX_PAYOUT_FRAC_PER_EPOCH = 0.5;
/** Minimum deposit, USDC (§2.5.6). */
export const MIN_DEPOSIT_USDC = 10;
/** Mainnet only: below this book, rent eats Boost (§1.2). */
export const MIN_BOOK_FOR_OUTSIDE_LP = 20_000;
