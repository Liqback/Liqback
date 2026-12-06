/**
 * The response of GET /api/yield/state: the devnet house book (YIELD_SPEC §2.6, §4.2 "Live house
 * book"). The ledger (Y2) produces it and the Earn panel (Y3) reads it. Read-only, no user money.
 * Fields may be added; none may be removed or change meaning without updating both sides.
 * All amounts are USDC (devnet mUSDC); times are unix seconds.
 */

export interface YieldTrancheState {
  /** Net asset value. */
  nav: number;
  /** Principal: net deposits (S0 / J0 in §2.2). */
  principal: number;
  shares: number;
  /** nav / shares; 1 at the start. */
  sharePrice: number;
}

/** One closed epoch (§2.2), newest first in `epochs`. */
export interface YieldEpochRecord {
  /** Epoch close, 00:00 UTC. */
  closeTs: number;
  /** Pools settled in the epoch. */
  pools: number;
  /** Σ inc_p: LP income (net premium + LP_FEE_SHARE × creator fee). */
  inc: number;
  /** Σ owe_p: claims paid to YES holders. */
  owe: number;
  /** Safe coupon paid this epoch. */
  coupon: number;
  /** Boost's net for the epoch (negative when it paid claims beyond its income). */
  boostNet: number;
  /** Σ rent_p of pools created this epoch, USDC at creation-time SOL price. */
  rent: number;
  /** Project share (1 − LP_FEE_SHARE of the creator fee) that went to the reserve after rent. */
  reserveIn: number;
  /** sha256 of the canonical epoch record (inputs with tx signatures, outputs, NAVs). */
  hash: string;
  /** The memo transaction that published `hash`; null until it lands. */
  memoSig: string | null;
  /** Closed early by an operator test (the smoke), not at 00:00 UTC. Absent on a normal close. */
  forced?: boolean;
}

/**
 * The ledger against the book wallet at an epoch close (YIELD_SPEC T-I3):
 * `ledgerUsdc` = Safe + Boost + reserve + projectHeld + pending + unbooked inflows,
 * `diff` = ledgerUsdc − (walletUsdc + inPoolsUsdc); within ±0.01 when the books agree.
 */
export interface YieldReconciliation {
  ts: number;
  walletUsdc: number;
  inPoolsUsdc: number;
  unbookedInflowsUsdc: number;
  pendingUsdc: number;
  ledgerUsdc: number;
  diff: number;
}

export interface YieldState {
  /** Devnet: the keeper's own capital, labelled ⅔ Safe / ⅓ Boost. No outside deposits. */
  mode: "house-book";
  /** When the state was read. */
  asOf: number;
  safe: YieldTrancheState;
  boost: YieldTrancheState;
  /** First-loss reserve R. */
  reserve: number;
  /** Safe impairment Boost must repay first (Sdebt). */
  safeDebt: number;
  capacity: {
    /** min(Safe + Boost active, Boost active / BOOST_FLOOR). */
    capacityUsdc: number;
    /**
     * Seed in open pools, at cost. With `basis` "open-seed", only pools the keeper still has its liquidity
     * in (a pulled pool holds none), as /api/health and /api/safety count it; "at-cost" (or absent, from an
     * older keeper) keeps a pool's seed until the pool settles, pulled or not.
     */
    deployedUsdc: number;
    /** deployedUsdc / capacityUsdc, 0 when capacity is 0. */
    usedFrac: number;
    basis?: "open-seed" | "at-cost";
  };
  /** Boost ≥ 50% of Safe. */
  safeDepositsOpen: boolean;
  params: {
    kappa: number;
    boostFloor: number;
    boostTarget: number;
    lpFeeShare: number;
    rentPayer: "project" | "lp";
  };
  /** Newest first, at most 7. Empty before the first close. */
  epochs: YieldEpochRecord[];
  /** The next 00:00 UTC close. */
  nextCloseTs: number;
  // ---- added by the ledger (Y2); optional, the panel need not read them ----
  /** Names this book in every epoch memo (first 16 hex of the genesis record's sha256). */
  bookId?: string;
  /** When the house book started. */
  genesisTs?: number;
  /** The project's share of creator fees that paid pool rent, held in the book wallet (not LP money). */
  projectHeld?: number;
  /**
   * The keeper's own top-ups waiting for the next close, net: book-wallet changes no pool caused (devnet
   * faucet claims, test funds coming back). Not outside deposits: those are switched off.
   */
  pendingTopUpsUsdc?: number;
  /** Every book-wallet transaction before this unix second is in the ledger. */
  scanCaughtUpTs?: number;
  /** The last close's check of the ledger against the book wallet. */
  reconciliation?: YieldReconciliation | null;
}
