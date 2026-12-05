/**
 * Block E: the profile's caps (keeper/limits.ts).
 * U13: each cap holds exactly at its boundary and refuses one micro-unit (0.000001 USDC) past it.
 * P5:  a random sequence of create, buy, resolve and recycle never breaks I7 (global, per side,
 *      per policy, open pools), and no wallet is ever paid more than the 24 h cap in any 24 h (I13).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  DAY,
  deployRefusal,
  fracOf,
  MICRO,
  saleRefusal,
  toMicro,
  walletExposure,
  type DeployCaps,
  type PoolSeed,
  type SaleCaps,
  type SaleRecord,
} from "../keeper/limits";

const ONE_MICRO = 1 / MICRO;
const NOW = 1_796_320_000;

const DEPLOY: DeployCaps = { seedPerPoolUsdc: 100, globalDeployedFrac: 0.8, perSideFrac: 0.5, maxOpenPools: 16 };
const SALE: SaleCaps = { maxPayoutPerPolicyUsdc: 25, maxOpenPayoutPerWalletUsdc: 100, maxPayoutPerWallet24hUsdc: 250 };
const pool = (dir: "UP" | "DN", seedUsdc: number, symbol = "SOL"): PoolSeed => ({ symbol, dir, seedUsdc });

describe("micro-unit arithmetic", () => {
  it("fracOf is exact where floats drift", () => {
    expect(fracOf(1_000_000_000, 0.8)).toBe(800_000_000);
    expect(fracOf(3, 0.5)).toBe(1);
    expect(fracOf(toMicro(0.3) * 10, 0.7)).toBe(2_100_000);
    expect(fracOf(1234, 1)).toBe(1234);
    // Larger than 2^53 / 10_000 still exact.
    expect(fracOf(9_000_000_000_000, 0.8)).toBe(7_200_000_000_000);
  });
  it("toMicro rounds to the nearest micro-unit and leaves Infinity alone", () => {
    expect(toMicro(0.1 + 0.2)).toBe(300_000);
    expect(toMicro(Infinity)).toBe(Infinity);
  });
});

describe("U13: deployment caps refuse one micro-unit past the boundary", () => {
  it("per pool: the seed may equal SEED_PER_POOL_USDC, not exceed it", () => {
    expect(deployRefusal({ freeUsdc: 10_000, open: [], next: pool("DN", 100), caps: DEPLOY })).toBeNull();
    expect(deployRefusal({ freeUsdc: 10_000, open: [], next: pool("DN", 100 + ONE_MICRO), caps: DEPLOY })).toBe("the seed is above the per-pool cap");
  });

  it("open pools: the MAX_OPEN_POOLS-th pool opens, the next does not", () => {
    const open = Array.from({ length: 15 }, (_, i) => pool(i % 2 ? "UP" : "DN", 1));
    expect(deployRefusal({ freeUsdc: 10_000, open, next: pool("DN", 1), caps: DEPLOY })).toBeNull();
    expect(deployRefusal({ freeUsdc: 10_000, open: [...open, pool("UP", 1)], next: pool("DN", 1), caps: DEPLOY })).toBe("the open-pool cap is reached");
  });

  it("global: deployed + new = 80% of capital opens; one micro more does not", () => {
    // Capital = 200 free + 700 deployed = 900; 80% = 720. 700 is split so no side cap binds.
    const open = [pool("DN", 350), pool("UP", 350)];
    const caps = { ...DEPLOY, perSideFrac: 1 };
    expect(deployRefusal({ freeUsdc: 200, open, next: pool("DN", 20), caps })).toBeNull();
    expect(deployRefusal({ freeUsdc: 200, open, next: pool("DN", 20 + ONE_MICRO), caps })).toBe("keeper mUSDC is at its deployed cap");
  });

  it("per side: one side may hold 50% of capital, one micro more is refused, the other side is unaffected", () => {
    // Capital = 600 free + 400 deployed = 1000; 50% = 500 per side.
    const open = [pool("DN", 400)];
    expect(deployRefusal({ freeUsdc: 600, open, next: pool("DN", 100), caps: { ...DEPLOY, seedPerPoolUsdc: 200 } })).toBeNull();
    expect(deployRefusal({ freeUsdc: 600, open, next: pool("DN", 100 + ONE_MICRO), caps: { ...DEPLOY, seedPerPoolUsdc: 200 } })).toBe("keeper mUSDC is at its cap for DN pools");
    expect(deployRefusal({ freeUsdc: 600, open, next: pool("UP", 100 + ONE_MICRO), caps: { ...DEPLOY, seedPerPoolUsdc: 200 } })).toBeNull();
  });

  it("the devnet defaults (no side cap, 80% global) never refuse what today's seed cap allows", () => {
    const devnet: DeployCaps = { seedPerPoolUsdc: 5000, globalDeployedFrac: 0.8, perSideFrac: 1, maxOpenPools: 16 };
    const open = Array.from({ length: 10 }, () => pool("DN", 5000));
    expect(deployRefusal({ freeUsdc: 50_000, open, next: pool("DN", 5000), caps: devnet })).toBeNull();
  });
});

describe("U13: sale caps refuse one micro-unit past the boundary", () => {
  const none = { openMicro: 0, window24hMicro: 0 };
  it("per policy", () => {
    expect(saleRefusal({ payoutUsdc: 25, exposure: none, caps: SALE })).toBeNull();
    expect(saleRefusal({ payoutUsdc: 25 + ONE_MICRO, exposure: none, caps: SALE })).toMatch(/One policy pays at most \$25/);
    expect(saleRefusal({ payoutUsdc: 0, exposure: none, caps: SALE })).toMatch(/above zero/);
  });
  it("per wallet, open payout", () => {
    const exposure = { openMicro: toMicro(80), window24hMicro: toMicro(80) };
    expect(saleRefusal({ payoutUsdc: 20, exposure, caps: SALE })).toBeNull();
    expect(saleRefusal({ payoutUsdc: 20 + ONE_MICRO, exposure, caps: SALE })).toMatch(/open cover/);
  });
  it("per wallet, 24 h", () => {
    const exposure = { openMicro: 0, window24hMicro: toMicro(230) };
    expect(saleRefusal({ payoutUsdc: 20, exposure, caps: SALE })).toBeNull();
    expect(saleRefusal({ payoutUsdc: 20 + ONE_MICRO, exposure, caps: SALE })).toMatch(/24 hours/);
  });
  it("off (Infinity) caps never refuse", () => {
    const off: SaleCaps = { maxPayoutPerPolicyUsdc: 500, maxOpenPayoutPerWalletUsdc: Infinity, maxPayoutPerWallet24hUsdc: Infinity };
    expect(saleRefusal({ payoutUsdc: 500, exposure: { openMicro: 1e15, window24hMicro: 1e15 }, caps: off })).toBeNull();
  });
});

describe("walletExposure: what a wallet holds, from sales let through and buys indexed from chain", () => {
  const W = "Wallet1111111111111111111111111111111111111";
  const markets = {
    open: { resolved: null },
    yesRecent: { resolved: { side: "yes" as const, ts: NOW - 3600 } },
    yesOld: { resolved: { side: "yes" as const, ts: NOW - DAY - 1 } },
    no: { resolved: { side: "no" as const, ts: NOW - 60 } },
  };
  it("per pool, the larger of the sale let through and the net YES bought on chain", () => {
    const sales: SaleRecord[] = [{ wallet: W, pda: "open", payoutUsdc: 10, ts: NOW }];
    const events = [
      { wallet: W, market: "open", kind: "buy", yes: 12 },
      { wallet: W, market: "open", kind: "sell", yes: 4 },
      { wallet: "someone-else", market: "open", kind: "buy", yes: 1000 },
    ];
    expect(walletExposure({ wallet: W, now: NOW, markets, events, sales })).toEqual({ openMicro: toMicro(10), window24hMicro: toMicro(10) });
    const more = [...events, { wallet: W, market: "open", kind: "buy", yes: 5 }];
    expect(walletExposure({ wallet: W, now: NOW, markets, events: more, sales }).openMicro).toBe(toMicro(13));
  });
  it("open counts unresolved (and unknown) pools; 24 h adds pools resolved YES in the last day; NO pays nothing", () => {
    const sales: SaleRecord[] = ["open", "yesRecent", "yesOld", "no", "unknown"].map((pda) => ({ wallet: W, pda, payoutUsdc: 1, ts: NOW - 7200 }));
    expect(walletExposure({ wallet: W, now: NOW, markets, events: [], sales })).toEqual({ openMicro: toMicro(2), window24hMicro: toMicro(3) });
  });
});

// ---- P5 ----------------------------------------------------------------------

/** mulberry32: a small seeded PRNG, so a failing run can be replayed from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ModelPool {
  pda: string;
  symbol: string;
  dir: "UP" | "DN";
  seed: number;
  premiums: number;
  resolved: { side: "yes" | "no"; ts: number } | null;
  recycled: boolean;
}

describe("P5: random create / buy / resolve / recycle sequences never break I7 or I13", () => {
  it("holds over 300 seeded runs of 150 steps", () => {
    const wallets = ["A", "B", "C"].map((c) => c.repeat(43));
    for (let run = 0; run < 300; run++) {
      const r = rng(1000 + run);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
      const deploy: DeployCaps = {
        seedPerPoolUsdc: pick([5, 50, 100, 250]),
        globalDeployedFrac: pick([0.5, 0.75, 0.8]),
        perSideFrac: pick([0.3, 0.5]),
        maxOpenPools: pick([2, 4, 16]),
      };
      const sale: SaleCaps = { maxPayoutPerPolicyUsdc: pick([2, 25]), maxOpenPayoutPerWalletUsdc: pick([4, 100]), maxPayoutPerWallet24hUsdc: pick([10, 250]) };
      if (sale.maxOpenPayoutPerWalletUsdc > sale.maxPayoutPerWallet24hUsdc) sale.maxOpenPayoutPerWalletUsdc = sale.maxPayoutPerWallet24hUsdc;
      let free = pick([20, 1000, 5000]);
      let now = NOW;
      const pools: ModelPool[] = [];
      const sales: SaleRecord[] = [];
      const events: { wallet: string; market: string; kind: string; yes: number; ts: number }[] = [];
      const payouts: { wallet: string; usdc: number; ts: number }[] = [];
      const ctx = () => `run ${run} (seed ${1000 + run})`;

      for (let step = 0; step < 150; step++) {
        const open = pools.filter((p) => !p.resolved);
        const op = r();
        if (op < 0.25) {
          // create, sized the way the keeper sizes a seed
          const seed = Math.floor(Math.min(deploy.seedPerPoolUsdc, free * 0.5));
          const next: ModelPool = { pda: `p${pools.length}`, symbol: pick(["SOL", "BTC", "ETH"]), dir: pick(["UP", "DN"] as const), seed, premiums: 0, resolved: null, recycled: false };
          const refused = seed > 0 ? deployRefusal({ freeUsdc: free, open: open.map((p) => ({ symbol: p.symbol, dir: p.dir, seedUsdc: p.seed })), next: { symbol: next.symbol, dir: next.dir, seedUsdc: seed }, caps: deploy }) : "no seed";
          if (!refused) {
            const capitalBefore = toMicro(free) + open.reduce((s, p) => s + toMicro(p.seed), 0);
            free -= seed;
            pools.push(next);
            const after = pools.filter((p) => !p.resolved);
            const deployed = after.reduce((s, p) => s + toMicro(p.seed), 0);
            const capital = toMicro(free) + deployed;
            // A create moves mUSDC from free to deployed: capital is unchanged, so it cannot push the
            // other side over its share (only a loss can, and then that side opens nothing new).
            // (±1 micro: the model keeps its float balance in USDC.)
            expect(Math.abs(capital - capitalBefore), `${ctx()}: capital`).toBeLessThanOrEqual(1);
            expect(toMicro(seed), `${ctx()}: per pool`).toBeLessThanOrEqual(toMicro(deploy.seedPerPoolUsdc));
            expect(deployed, `${ctx()}: global`).toBeLessThanOrEqual(fracOf(capital, deploy.globalDeployedFrac));
            const side = after.filter((p) => p.dir === next.dir).reduce((s, p) => s + toMicro(p.seed), 0);
            expect(side, `${ctx()}: side ${next.dir}`).toBeLessThanOrEqual(fracOf(capital, deploy.perSideFrac));
            expect(after.length, `${ctx()}: open pools`).toBeLessThanOrEqual(deploy.maxOpenPools);
          }
        } else if (op < 0.6 && open.length) {
          // a sale through the app: the gate, then the buy lands on chain
          const p = pick(open);
          const wallet = pick(wallets);
          const payout = Math.round((0.01 + r() * sale.maxPayoutPerPolicyUsdc * 1.5) * MICRO) / MICRO;
          const exposure = walletExposure({ wallet, now, markets: Object.fromEntries(pools.map((x) => [x.pda, x])), events, sales });
          if (!saleRefusal({ payoutUsdc: payout, exposure, caps: sale })) {
            expect(toMicro(payout), `${ctx()}: per policy`).toBeLessThanOrEqual(toMicro(sale.maxPayoutPerPolicyUsdc));
            sales.push({ wallet, pda: p.pda, payoutUsdc: payout, ts: now });
            if (r() < 0.9) {
              events.push({ wallet, market: p.pda, kind: "buy", yes: payout, ts: now });
              p.premiums += payout * 0.1;
            }
            // Ground truth, computed apart from walletExposure: what the wallet holds open.
            const held = (pda: string) =>
              Math.max(
                events.filter((e) => e.wallet === wallet && e.market === pda).reduce((s, e) => s + toMicro(e.yes) * (e.kind === "buy" ? 1 : -1), 0),
                sales.filter((s) => s.wallet === wallet && s.pda === pda).reduce((s, x) => s + toMicro(x.payoutUsdc), 0),
              );
            const openHeld = pools.filter((x) => !x.resolved).reduce((s, x) => s + held(x.pda), 0);
            expect(openHeld, `${ctx()}: open per wallet`).toBeLessThanOrEqual(toMicro(sale.maxOpenPayoutPerWalletUsdc));
          }
        } else if (op < 0.8 && open.length) {
          const p = pick(open);
          p.resolved = { side: r() < 0.4 ? "yes" : "no", ts: now };
          if (p.resolved.side === "yes") {
            for (const w of wallets) {
              const yes = events.filter((e) => e.wallet === w && e.market === p.pda).reduce((s, e) => s + e.yes * (e.kind === "buy" ? 1 : -1), 0);
              if (yes > 0) payouts.push({ wallet: w, usdc: yes, ts: now });
            }
          }
        } else if (op < 0.9) {
          const done = pools.find((p) => p.resolved && !p.recycled);
          if (done) {
            const paid = done.resolved!.side === "yes" ? events.filter((e) => e.market === done.pda).reduce((s, e) => s + e.yes * (e.kind === "buy" ? 1 : -1), 0) : 0;
            free += Math.max(0, done.seed + done.premiums - paid);
            done.recycled = true;
          }
        } else {
          now += Math.floor(r() * 6 * 3600);
        }
      }

      // I13: in every 24 h window ending at a payout, a wallet is paid at most the 24 h cap.
      for (const w of wallets) {
        const mine = payouts.filter((p) => p.wallet === w);
        for (const end of mine) {
          const inWindow = mine.filter((p) => p.ts > end.ts - DAY && p.ts <= end.ts).reduce((s, p) => s + toMicro(p.usdc), 0);
          expect(inWindow, `${ctx()}: I13 for ${w.slice(0, 1)}`).toBeLessThanOrEqual(toMicro(sale.maxPayoutPerWallet24hUsdc));
        }
      }
    }
  });
});

describe("the sale gate (keeper/sales.ts): a sale reserves one full policy, and no client size is read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airbag-sales-"));
  const saved = { ...process.env };
  const STAGE2 = {
    PROFILE: "mainnet-beta",
    SEED_PER_POOL_USDC: "100",
    MAX_PAYOUT_PER_POLICY: "25",
    MAX_OPEN_PAYOUT_PER_WALLET: "100",
    MAX_PAYOUT_PER_WALLET_24H: "250",
    GLOBAL_DEPLOYED_PCT: "80",
    PER_ASSET_PCT: "40",
    PER_SIDE_PCT: "50",
    MAX_OPEN_POOLS: "16",
    DAILY_LOSS_STOP_PCT: "10",
  };
  const BUYER = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";

  const load = async () => {
    vi.resetModules();
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    for (const k of ["DEMO_SIM_ENABLED", "BURNERS_ENABLED", "KEEPER_AUTO_FAUCET", "NEXT_PUBLIC_SOLANA_CLUSTER", "NEXT_PUBLIC_USDC_MINT", "KEEPER_SECRET_KEY"]) delete process.env[k];
    Object.assign(process.env, STAGE2, { KEEPER_STORE_PATH: path.join(dir, `store-${Math.random()}.json`) });
    return import("../keeper/sales");
  };
  afterAll(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("under mainnet-beta a sale must name its buyer", async () => {
    const s = await load();
    expect(s.saleGate({}, NOW)).toMatch(/must name the buying wallet/);
  }, 60_000);

  it("each sale reserves MAX_PAYOUT_PER_POLICY: four $25 sales fill a $100 open cap, the fifth is refused", async () => {
    const s = await load();
    expect(s.saleReserveUsdc()).toBe(25);
    for (let i = 0; i < 4; i++) {
      expect(s.saleGate({ buyer: BUYER }, NOW + i), `sale ${i + 1}`).toBeNull();
      s.recordSale({ buyer: BUYER }, `pool-${i}`, NOW + i);
    }
    expect(s.saleGate({ buyer: BUYER }, NOW + 5)).toMatch(/open cover/);
    // Another wallet is not held up by this one.
    expect(s.saleGate({ buyer: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y" }, NOW + 5)).toBeNull();
  }, 60_000);
});
