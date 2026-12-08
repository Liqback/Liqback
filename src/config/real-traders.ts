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
 * Recorded 2026-12-07 ~22:13 CST (marks SOL 59.37, BTC 47,053, ETH 1,438.4):
 * 24 with liquidation within 15% of the mark, 20 further away, and the e2e fixture.
 */
export const REAL_TRADERS: readonly string[] = [
  // Liquidation within 15% of the mark when read: cover can be priced at the liquidation line.
  // isolated BTC long, liquidation 46,201 (1.8% away), margin $112
  "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5",
  // isolated BTC short, liquidation 49,145 (4.4% away), margin $1,235
  "HEEwNUFyac34Ey3wg438jDeumQKVE9HJvTZ9bxqt9QyE",
  // isolated ETH long, liquidation 1,302.4 (9.5% away), margin $2; two more with a liquidation price
  "A3PaGjpv7Nz3CB6F5eEds1U4nHXsCc3RQYvZcVCBDCVN",
  // isolated ETH short, liquidation 1,494.3 (3.9% away), margin $316
  "6Dos2yYJiR4LQanb2BFBSg76TLXtbBS2gzzKkr9XKEiY",
  // isolated SOL long, liquidation 56.21 (5.3% away), margin $277
  "HetHjDEXhjjnYMpq2JkDhcb1B2hdrox6QWrhjgdrnrdN",
  // isolated SOL short, liquidation 63.8 (7.5% away), margin $9
  "DnsECsWPqcarEKDMWpafsgcLS2yGZqvCJCUgEHKNJPcY",
  // isolated BTC long, liquidation 45,818 (2.6% away), margin $56
  "cU5PhxMH2q8UkMhPoX3RBTQ3WyoGH8656xbD3VmmXce",
  // isolated BTC short, liquidation 48,253 (2.6% away), margin $226
  "6dhrG4ixKsqHByajE4Ur38by3g3P2GZKMqaZXytSt7ij",
  // isolated SOL long, liquidation 55.78 (6.0% away), margin $277
  "6JU94pZzaGa7ojDr2dzoNSYTFVEtLUfgvzvXDwHHt1P3",
  // isolated SOL short, liquidation 60.54 (2.0% away), margin $1
  "5YWawxMBfnBWUiL8yMjPkYqMyTm22AzxCUjs5Md2A2Ve",
  // isolated BTC long, liquidation 40,148 (15% away), margin $21
  "Bn8kbHhgVt53GZCHr6tzQkDs43LGZU5HViYaHi76MGXn",
  // isolated BTC short, liquidation 48,693 (3.5% away), margin $93
  "BrwRSDWXw9W5NQ7V7tvux43VLvoQGeAR7t65pN119FD6",
  // isolated SOL long, liquidation 53.88 (9.2% away), margin $99
  "CxA4ZbDU5nCUbFqmcGe5qnoYFthuXjRNPssfKVJw9bZX",
  // isolated BTC long, liquidation 43,159 (8.3% away), margin $8
  "3mk7uV9uTj1Nj1EMWsjn8569eymGuoMA1oBZvmLoT8ai",
  // isolated BTC short, liquidation 50,908 (8.2% away), margin $6
  "8qqHtDSa13qjAAAV4VxZ9mgzCzF5x8MHnH56Trgqbskt",
  // isolated SOL long, liquidation 57.91 (2.5% away), margin $36; one more with a liquidation price
  "BGtiGUUcyiNsSw7dB6cwhNVpy5XjDjNL6bgNquoq9AQL",
  // isolated BTC long, liquidation 44,480 (5.5% away), margin $4
  "rFXSSozsTFBZWzpUh4r1LU929JE3bACfREfuL6TVNJK",
  // isolated BTC short, liquidation 53,897 (15% away), margin $2
  "CdUXK8HBjHLq9LPD6zHsVxxaqHSgrPLdjXWs4zAacNyH",
  // isolated SOL long, liquidation 53.94 (9.1% away), margin $11
  "FJ8kac6JtZHot1CVCj2JqqRy4DtJE1Usj16J5tqmoQdN",
  // isolated BTC long, liquidation 45,699 (2.9% away), margin $3
  "71CFTLaXTwbHACop3DxnaPbaDZpjjcFcvKP35FisHdrM",
  // isolated BTC short, liquidation 47,926 (1.9% away), margin $1
  "GUGHScC8r96fgpDXXLo1NLGSog2hZmqhX8a46LXxXSCs",
  // isolated SOL long, liquidation 57.19 (3.7% away), margin $9
  "3k3YVS7yUivt4vNToCYUgmWboFuQJaG99oHaXrW7e8zg",
  // isolated BTC long, liquidation 45,733 (2.8% away), margin $1
  "9H1kQYdmjA9oVfhU3E6BGLLTahh7JmnDbSVP6qDEzEPW",
  // isolated BTC short, liquidation 47,683 (1.3% away), margin $87
  "7RW6dSBUsz7ciWo5gdU3aUWChdYYHNy8CivSisf7QC5L",
  // The backstop. Liquidation further than 15% away when read (price-move cover); longest held and largest margin first.
  // isolated SOL short, liquidation 73.22 (23% away), margin $39,516, open since 2026-10-07
  "TEY5zgBjT247DQ5n9EiHrLmHW6TZmxRFRqLqGf4FQNQ",
  // BTC short sharing collateral with 13 other positions, liquidation 66,771 (42% away), margin $38,332, open since 2026-12-07
  "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH",
  // isolated BTC long, liquidation 24,945 (47% away), margin $3,209, open since 2026-12-08
  "Bcpbh1fnkHHgERGyk6k5B4SVceo76guXEBpA1oP5uZxz",
  // isolated ETH long, liquidation 1,137.1 (21% away), margin $610, open since 2026-12-07; one more with a liquidation price
  "5BojNpqjg8VeHZwvWH7bbw2UdNr5FPocK3AciMnjnawj",
  // isolated SOL long, liquidation 25.78 (57% away), margin $294, open since 2026-12-08
  "6qmpC6JnxSQiEpGyqjhDX9JupB6amm55jBZf2iJrssuv",
  // isolated SOL short, liquidation 69.88 (18% away), margin $124, open since 2026-12-08
  "ApwbK2stN1C9StZtiUZ4aD2uaNaEGciMn7bWbsa6EzPZ",
  // isolated SOL long, liquidation 50.13 (16% away), margin $102, open since 2026-12-07
  "77ve7F8QfvRh6ZHYmwY17fCmQJzQLZZeVxPS5QzVod14",
  // isolated ETH short, liquidation 1,691.2 (18% away), margin $64, open since 2026-12-08
  "2UnY7CyD6cnjqExKqBbVrczUwbHnwmfiKv6E6o3D7gVg",
  // isolated SOL short, liquidation 69.96 (18% away), margin $47, open since 2026-12-08
  "68ddtsuekVjr7Xp5pPuPEVLRAm8rWRKtNuKQs6BGJ2m9",
  // isolated SOL short, liquidation 79.77 (34% away), margin $19, open since 2026-12-01
  "EUVkju9Pcnz565f4nhrYujcC9rmb5nmMtsVXNj7CmgNT",
  // isolated SOL short, liquidation 69.94 (18% away), margin $17, open since 2026-12-08
  "8otZcNN2qfT3FukvLUGX4b7uJA4KjVNrxEdTHndEs7SG",
  // isolated SOL short, liquidation 69.95 (18% away), margin $13, open since 2026-12-08
  "CKXQoaWYzY1UknGe9AHyY3vA584q56MZKUXf9iKXPB9x",
  // isolated SOL short, liquidation 79.98 (35% away), margin $11, open since 2026-12-06; three more with a liquidation price
  "Y2JG5pvn7WMFCSkJwDJrSvxgmPSYSczZ1Po6oenqNWq",
  // isolated BTC short, liquidation 79,312 (69% away), margin $10, open since 2026-12-08
  "A8UaSjHmVm9rP8xYamtphctxaTqt4xeXnD4b7QvMyzqP",
  // isolated SOL long, liquidation 48.39 (18% away), margin $9, open since 2026-12-07
  "98EYoVkJ9iZoSMkQmV5kAaS2sxdkQEA8nWCk4YK1FMQk",
  // isolated SOL short, liquidation 70.05 (18% away), margin $8, open since 2026-12-08
  "2vXBrL2iwApG8SjcbMkn1siqz8naqGUiaZjAmJj6QQLR",
  // isolated SOL short, liquidation 70 (18% away), margin $8, open since 2026-12-08
  "GESGyURXDydi4cxYiXUCT4giB3e8iH26kWMnuxSqvEgk",
  // isolated SOL short, liquidation 70.05 (18% away), margin $7, open since 2026-12-08
  "F4LUUcC9jJ2yf7zhzaGu7wo8mfjWibU292ugRiE9V5od",
  // isolated SOL short, liquidation 70.05 (18% away), margin $5, open since 2026-12-08
  "HJWdDyhLUyNXFJLRapvZ5p4GZVEkppjTxRFS7DdD946r",
  // isolated SOL short, liquidation 70.21 (18% away), margin $5, open since 2026-12-08
  "29zoVJ2r5p9JXbrTdfvzQKixjwvDv39DCPSdtbTd2hXU",
  // the e2e fixture: many positions on shared collateral, kept last whatever it holds
  "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba",
];
