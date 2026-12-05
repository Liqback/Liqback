/**
 * "Try a real trader": public Phoenix mainnet accounts the judge path reads, read-only, when a
 * visitor has no perp of their own. Picked by hand from the Phoenix `trader/state` API on
 * 2026-12-05 because each then held an open SOL, BTC or ETH perp. Nothing here is a position: the
 * page reads each account live, in this order, and takes the first one whose position has a real
 * liquidation price (Phoenix's `-1` means "no boundary" and does not count). Positions close and
 * get liquidated, so the list is several deep; when none is open the page says so and stays on the
 * simulated position. It never invents one.
 *
 * Recorded 2026-12-05 ~14:20 CST (marks SOL 56.53, BTC 43,497, ETH 1,317.2):
 */
export const REAL_TRADERS: readonly string[] = [
  // isolated SOL short, liquidation 57.97 (2.5% away)
  "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU",
  // isolated BTC short, liquidation 44,003 (1.2% away)
  "FqyPPkAgcbkeX1PVdMSzPbHeMUF6CYyzTViUnum296DF",
  // isolated SOL, BTC and ETH longs, liquidations 21.8% / 33.9% / 32.4% away
  "AixPZpMYww7CffA6Zb9jc97YNK6r3GxjfinPnhkDJZNH",
  // isolated SOL short, liquidation 46% away
  "3ctHNWw9NtU2Vwnx2fAhLpcgHHqjEV4nY9BQvxSrtuFr",
  // SOL short sharing collateral with one other position, liquidation 87% away
  "DLwkVqaTFqsWFqA3m2ptuMFibTcyx54AzKuF2P1gGcr7",
  // SOL short sharing collateral with two others, liquidation 84% away
  "Gotk7LFnfYmSpEUei9MD5Yoi6tpnSA5F3vqhvN8QKGZ3",
  // the e2e fixture: 70 positions on shared collateral, BTC and ETH with no liquidation price
  "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba",
];
