/**
 * "Try a liquidated trader" chips on /replay: public Phoenix mainnet wallets
 * that had SOL/BTC/ETH liquidations recently. The page shows only a truncated
 * address, never a name. Phoenix keeps recent history only, so refresh this
 * list from the wick tape when these age out; when it is empty the chips hide.
 */
export interface ReplayExample {
  /** Phoenix trader authority (a mainnet wallet address). */
  wallet: string;
}

export const REPLAY_EXAMPLES: readonly ReplayExample[] = [
  // Seeded 2026-12-05: 3 SOL liquidations (two shorts, one long) that day.
  { wallet: "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU" },
  // 1 SOL short liquidation, 85.37 SOL.
  { wallet: "EHxXnewGRhgC5EXWKSSuSXwGMNhmKqkdeX2hNVZfnkRH" },
  // BTC long liquidations.
  { wallet: "FqyPPkAgcbkeX1PVdMSzPbHeMUF6CYyzTViUnum296DF" },
];
