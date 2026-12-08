/**
 * "Try a real trader": public Phoenix mainnet accounts the judge path reads, read-only, when a
 * visitor has no perp of their own. Found by `npx tsx scripts/find-real-traders.ts` (the signers of
 * recent Phoenix fills, each then read through the Phoenix `trader/state` API) on 2026-12-07 because
 * each then held an open SOL, BTC or ETH perp with a real liquidation price. Nothing here is a
 * position: the page reads the accounts live, in this order, and takes the first one whose position
 * has a real liquidation price (Phoenix's `-1` means "no boundary" and does not count). Positions
 * close and get liquidated, so the list is long and is found again with the same command; when none
 * is open the page says so and stays on the simulated position. It never invents one.
 *
 * Recorded 2026-12-07 ~21:44 CST (marks SOL 59.4, BTC 47,092, ETH 1,439):
 * 14 with liquidation within 15% of the mark, 21 further away, and the e2e fixture.
 */
export const REAL_TRADERS: readonly string[] = [
  // Liquidation within 15% of the mark when read: cover can be priced at the liquidation line.
  // isolated BTC long, liquidation 46,248 (1.8% away)
  "2YyvgaMe6HFtVezwCor6FztMNTt2fAerHZ9wNK8eseZv",
  // isolated BTC short, liquidation 48,252 (2.5% away)
  "6dhrG4ixKsqHByajE4Ur38by3g3P2GZKMqaZXytSt7ij",
  // isolated ETH long, liquidation 1,302 (9.5% away); two more with a liquidation price
  "A3PaGjpv7Nz3CB6F5eEds1U4nHXsCc3RQYvZcVCBDCVN",
  // isolated ETH short, liquidation 1,494 (3.9% away)
  "6Dos2yYJiR4LQanb2BFBSg76TLXtbBS2gzzKkr9XKEiY",
  // isolated SOL long, liquidation 57.91 (2.5% away); one more with a liquidation price
  "BGtiGUUcyiNsSw7dB6cwhNVpy5XjDjNL6bgNquoq9AQL",
  // isolated SOL short, liquidation 60.54 (1.9% away)
  "5YWawxMBfnBWUiL8yMjPkYqMyTm22AzxCUjs5Md2A2Ve",
  // isolated BTC long, liquidation 45,698 (3.0% away)
  "71CFTLaXTwbHACop3DxnaPbaDZpjjcFcvKP35FisHdrM",
  // isolated BTC short, liquidation 53,897 (14% away)
  "CdUXK8HBjHLq9LPD6zHsVxxaqHSgrPLdjXWs4zAacNyH",
  // isolated SOL long, liquidation 57.79 (2.7% away)
  "B6a5Tg2G53SHy56j77QtNLnNabSJ9H63ynWNiM1SLPH4",
  // isolated SOL short, liquidation 63.8 (7.4% away)
  "DnsECsWPqcarEKDMWpafsgcLS2yGZqvCJCUgEHKNJPcY",
  // isolated BTC long, liquidation 43,158 (8.4% away)
  "3mk7uV9uTj1Nj1EMWsjn8569eymGuoMA1oBZvmLoT8ai",
  // isolated SOL long, liquidation 57.11 (3.9% away)
  "4z34DtfREYqhyqr4sPBv4jaXc7p5WDFhvVqHUz3SGHLm",
  // isolated BTC long, liquidation 46,458 (1.3% away)
  "7RW6dSBUsz7ciWo5gdU3aUWChdYYHNy8CivSisf7QC5L",
  // isolated SOL long, liquidation 56.21 (5.4% away)
  "HetHjDEXhjjnYMpq2JkDhcb1B2hdrox6QWrhjgdrnrdN",
  // Liquidation further than 15% away when read: price-move cover.
  // isolated BTC long, liquidation 34,327 (27% away)
  "9kJd9wTGb1sm2ybNczxsjcGAsoFD1uW44RJf5bWHVYFL",
  // isolated BTC short, liquidation 55,962 (19% away)
  "GANqCy2sbEVVnMmXwqpYRbN3Q38pT8ZwsKGM3oupcark",
  // isolated ETH short, liquidation 1,691 (18% away)
  "2UnY7CyD6cnjqExKqBbVrczUwbHnwmfiKv6E6o3D7gVg",
  // isolated SOL short, liquidation 69.88 (18% away)
  "ApwbK2stN1C9StZtiUZ4aD2uaNaEGciMn7bWbsa6EzPZ",
  // isolated BTC short, liquidation 56,223 (19% away)
  "7ibECTHfjZp8KfZqoS7vNTtNSwKaKMgteXMnvSf9eYAZ",
  // isolated SOL short, liquidation 69.91 (18% away)
  "Bs3W7VJt8dgXTwPRSbBVG6XyDnGKkyTND9wGNuoNo7HX",
  // isolated SOL short, liquidation 69.93 (18% away)
  "F1X5vhhT5v6UPiB4GYJAS2PS2BdVSBZdS7LDwjYagfmE",
  // isolated SOL short, liquidation 69.94 (18% away)
  "8otZcNN2qfT3FukvLUGX4b7uJA4KjVNrxEdTHndEs7SG",
  // isolated SOL short, liquidation 69.95 (18% away)
  "CKXQoaWYzY1UknGe9AHyY3vA584q56MZKUXf9iKXPB9x",
  // isolated SOL short, liquidation 69.96 (18% away)
  "68ddtsuekVjr7Xp5pPuPEVLRAm8rWRKtNuKQs6BGJ2m9",
  // isolated SOL short, liquidation 70 (18% away)
  "GESGyURXDydi4cxYiXUCT4giB3e8iH26kWMnuxSqvEgk",
  // isolated SOL short, liquidation 70.05 (18% away)
  "2vXBrL2iwApG8SjcbMkn1siqz8naqGUiaZjAmJj6QQLR",
  // isolated SOL short, liquidation 70.05 (18% away)
  "6AYvoNEhfeqmrZtKxc8FDJG4398NxhHx4CrTtGyWrzZu",
  // isolated SOL short, liquidation 70.05 (18% away)
  "F4LUUcC9jJ2yf7zhzaGu7wo8mfjWibU292ugRiE9V5od",
  // isolated SOL short, liquidation 70.05 (18% away)
  "Gu6K56HfK1Pr581qmHLYWJkULHzQ3VovFapBo5zZHvx8",
  // isolated SOL short, liquidation 70.05 (18% away)
  "HJWdDyhLUyNXFJLRapvZ5p4GZVEkppjTxRFS7DdD946r",
  // isolated SOL short, liquidation 70.09 (18% away)
  "7Dgxsu8J5HVd7S71CHen2JSfEvvY2bdQtom4kocfCMei",
  // isolated SOL short, liquidation 70.21 (18% away)
  "29zoVJ2r5p9JXbrTdfvzQKixjwvDv39DCPSdtbTd2hXU",
  // isolated SOL short, liquidation 79.98 (35% away); three more with a liquidation price
  "Y2JG5pvn7WMFCSkJwDJrSvxgmPSYSczZ1Po6oenqNWq",
  // isolated SOL short, liquidation 81.87 (38% away)
  "DFNLiV8XYY8UwfJuU1YMsue3DY5mj1wmLC8j7yaiUjq7",
  // BTC short sharing collateral with 13 other positions, liquidation 66,670 (42% away)
  "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH",
  // the e2e fixture: many positions on shared collateral, kept last whatever it holds
  "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba",
];

