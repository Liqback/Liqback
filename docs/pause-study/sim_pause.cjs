// Airbag regime backtest engine. Real 1m SOLUSDT candles in, assumed buyer flow (seeded RNG), pm-AMM pool math.
// pm-AMM curve: same invariant as solvency-sim/sim.cjs and @pm-amm/sdk math (x = y - L*u, y = L*base(u), base(u)=u*Phi(u)+phi(u),
// L_eff = L0*sqrt(T-t), seed D -> L = D/max(base(u)-u, base(u)), verified vs devnet in MAINNET_READINESS §2).
// Closed form used here (derived from that invariant, unit-checked against sdk estimateSwapOutput in test.cjs):
//   buying Y YES moves u -> u+Y/L and costs d = L*(base(u+Y/L)-base(u)) USDC net of fee; buyer pays d/(1-0.02).
const { capitalPhi: Phi, phi, phiInv } = require('../regime-backtest/../node_modules/@pm-amm/sdk/dist/math.cjs');
let curRegime = 'NORMAL';
const base = (u) => u * Phi(u) + phi(u);
const YEAR_MIN = 525600;
const FEE = 0.02, DAO_SHARE = 0.5;               // 2% swap fee: 1% protocol DAO, 1% market creator (us)
// p_model (spec §2.2): one-touch, driftless reflection principle
function pModel(S, K, sigma, tauMin) { if (tauMin <= 0) return 0; const T = tauMin / YEAR_MIN; return Math.min(1, 2 * Phi(-Math.abs(Math.log(S / K)) / (sigma * Math.sqrt(T)))); }

// ---- tiers (MAINNET_READINESS §2) ----
const TIERS = {
  A: { capital: 250, seed: 125, maxPayout: 10 },
  B: { capital: 1000, seed: 250, maxPayout: 25 },
  C: { capital: 5000, seed: 1250, maxPayout: 125 },
};
// ---- product menu (spec §3.2 ladders + 5m/15m fast covers). weight = share of buyer demand ----
const PRODUCTS = [
  { E: 5, off: 0.01, w: 0.20 }, { E: 15, off: 0.02, w: 0.10 },
  { E: 60, off: 0.03, w: 0.20 }, { E: 60, off: 0.05, w: 0.10 },
  { E: 1440, off: 0.03, w: 0.10 }, { E: 1440, off: 0.05, w: 0.15 }, { E: 1440, off: 0.08, w: 0.10 }, { E: 1440, off: 0.12, w: 0.05 },
];
// ---- spec rule set (SOLVENCY_ANTIGAMING_SPEC §2 RISK) ----
const SPEC_RULES = {
  name: 'V0 spec as written',
  sigmaDefault: 0.85, sigmaEffMult: 1.25, volWinMin: 15,
  seedClamp: [0.03, 0.95], minQuote: 0,            // R-PRICE-2: 3%..95% clamp applies to the SEED price only; guardian/floor use raw p_model
  markup: 1.0,                                     // quote = markup x p_model (spec: none)
  haltZone: 0.005, pullOnHalt: true,               // R-HALT-1, R-GUARD-2 (pull keeper liquidity on halt/touch/crisis)
  minStrikeDist: { 5: 0.0025, 15: 0.005, 60: 0.01, 1440: 0.02 },
  lastMinFreezeMin: 1,                              // R-HALT-3
  utilStop: 0.80, maxPremRatio: 0.35,               // R-SOLV-3, R-CAP-1
  globalCap: 0.80, sideCap: 0.50,                   // R-SOLV-1/2 (seeds of unresolved pools vs current capital)
  elevX: 1.5, crisisX: 2.5, crisisMove5m: 0.025, hysteresisMin: 5, // R-VOL-1
  crisisMove60m: null, cooldownMin: 0,
  elevPayoutMult: 0.5, elevDistMult: 1.5,
  lpFeeShare: 0.8,                                  // the owner: LPs get 80% of the 1% creator half; 100% of premium
  reserveFrac: 0,                                   // share of premium diverted to a first-loss reserve
  balance: null,                                    // direction balancing {kImb, kMom, cap}
  cap24hFrac: null, no24hWhenElevated: false,
  requoteMode: 'spec',                             // 'spec' = R-GUARD-1 guardian: lift price to model only when pool < 0.90 x model; 'every' = two-sided re-quote on every sale
  guardianTrigger: 0.90, modelFloor: 0.85, guardBudgetFrac: 0.10, // R-GUARD-1: per-pool guardian spend cap (spec: <=25% of a $100 budget per pool) -> 10% of seed
  buyerMaxOverpay: 1.5,
  priceElasticity: 1.0,                            // ASSUMPTION: P(buy) = min(1, (spec quote / our quote)^e); only bites when a variant marks prices up                            // ASSUMPTION: buyers walk if quote > 1.5 x the keeper's own model quote
  seedFrac: null, payoutFracOfSeed: null,
  saleWindowMin: null,                             // if set: keeper pulls its liquidity this many minutes after pool creation (just-in-time pools; needs probe V5)          // optional pool sizing override
  rentUsd: 2.2,                                     // ~0.04 SOL per pool at ~$55 (MAINNET_READINESS §1/§3); NOT charged to LP P&L
};

// deterministic RNG
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function poisson(r, lam) { if (lam <= 0) return 0; let L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }

/**
 * flow: { lambdaPerHour, skew:{tilt, intensity}|null, informedFrac, informedHorizonMin, arb:bool }
 */
function run(candles, tierKey, rules, flow, seed = 1) {
  const R = { ...SPEC_RULES, ...rules }; const tier = { ...TIERS[tierKey] }; if (R.seedFrac) { tier.seed = tier.capital * R.seedFrac; tier.maxPayout = tier.seed * R.payoutFracOfSeed; }
  if (R.autoShrinkSeed && tier.seed > R.sideCap * tier.capital) { const k = R.sideCap * tier.capital / tier.seed; tier.seed *= k; tier.maxPayout *= k; } /* e.g. Tier A under a 40% side cap: $100 seed, $8 cover */
  const rnd = rng(seed * 7919 + 13);
  const n = candles.length; const C0 = tier.capital;
  const close = candles.map(c => c.c), hi = candles.map(c => c.h), lo = candles.map(c => c.l);
  let realized = 0, reserve = 0, lpFees = 0, projFees = 0, daoFees = 0, premiums = 0, payouts = 0, rent = 0;
  let lossBeyondSeed = 0, noArbPaid = 0, noArbPayout = 0;
  let poolsCreated = 0, pullCount = 0, touches = 0, maxUtil = 0, invariantBreaches = 0, worstPoolLossFrac = 0;
  let sold = 0, buyers = 0, filled = 0; const refused = {};
  const ref = (k) => { refused[k] = (refused[k] || 0) + 1; };
  let crisis = false, calmCount = 0, crisisMin = 0, elevMin = 0, crisisEpisodes = 0, cooldown = 0;
  const pools = []; // open pools
  const byProd = {}; const bp = (p) => (byProd[(p.dir === -1 ? 'L' : 'S') + p.E + 'm' + Math.round(p.off * 100) + '%'] ||= { pools: 0, sold: 0, prem: 0, payout: 0, pnl: 0, touched: 0 });
  let peak = C0, maxDD = 0, minEq = C0; const dayEq = new Map();
  let arbPaid = 0, arbPayout = 0, informedBuys = 0;

  const sigmaReal = new Float64Array(n);
  { const w = R.volWinMin; let s2 = 0; const r2 = new Float64Array(n);
    for (let i = 1; i < n; i++) { const r = Math.log(close[i] / close[i - 1]); r2[i] = r * r; s2 += r2[i]; if (i - w >= 1) s2 -= r2[i - w]; const cnt = Math.min(i, w); sigmaReal[i] = Math.sqrt(Math.max(s2, 0) / cnt * YEAR_MIN); } }

  // profits are swept to LPs (no compounding); losses shrink the capital that caps are measured against
  function capital() { return C0 + Math.min(0, realized); }
  function deployed(dir) { let s = 0; for (const p of pools) if (dir === undefined || p.dir === dir) s += p.D; return s; }
  function deployed24h() { let s = 0; for (const p of pools) if (p.E === 1440) s += p.D; return s; }
  function Leff(p, i) { return p.L0 * Math.sqrt(Math.max(p.end - i, 1 / 60)); } // minutes; floor 1s
  function tau(p, i) { return p.end - i; }
  function sideB(dir) { let s = 0; for (const p of pools) if (p.dir === dir && !p.touched) s += p.B; return s; }

  function quoteP(p, i, S, sigEff, ret60) {
    let pm = pModel(S, p.K, sigEff, tau(p, i)); let m = R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1);
    if (R.balance) {
      const bs = sideB(p.dir), bo = sideB(-p.dir); const imb = Math.max(0, (bs - bo) / Math.max(bs + bo, tier.seed));
      const towards = p.dir === -1 ? Math.max(0, -ret60) : Math.max(0, ret60); // recent move toward this side's barrier
      m *= Math.min(R.balance.cap, 1 + R.balance.kImb * imb + R.balance.kMom * towards / 0.01);
    }
    return Math.min(0.95, Math.max(R.minQuote, m * pm));
  }
  // keeper re-quote to target price via a self-trade (YES buy to move up, NO buy to move down); costs the 1% DAO half of the 2% fee
  let requoteFees = 0;
  function requote(p, i, pTarget) {
    const L = Leff(p, i); const u2 = phiInv(pTarget);
    const vol = u2 > p.u ? L * (base(u2) - base(p.u)) : L * (base(-u2) - base(-p.u));
    if (R.requoteMode === 'spec') { if (p.gSpent + vol > R.guardBudgetFrac * p.D) return false; p.gSpent += vol; }
    const f = vol / (1 - FEE) * FEE * DAO_SHARE; requoteFees += f; p.lpFee -= f; daoFees += f; p.u = u2; return true;
  }
  function buyCost(p, i, Y) { const L = Leff(p, i); const u2 = p.u + Y / L; const d = L * (base(u2) - base(p.u)); return { d, usdcIn: d / (1 - FEE), u2 }; }
  function execBuy(p, i, Y, isArb) {
    const { d, usdcIn, u2 } = buyCost(p, i, Y); p.u = u2; p.B += Y; p.V += d; p.prem += usdcIn;
    const creator = usdcIn * FEE * (1 - DAO_SHARE); daoFees += usdcIn * FEE * DAO_SHARE;
    const toRes = d * R.reserveFrac; reserve += toRes; p.lpPrem += d - toRes; p.lpFee += creator * R.lpFeeShare; projFees += creator * (1 - R.lpFeeShare); if (R.reserveFrac > 0) reserve += creator * (1 - R.lpFeeShare);
    premiums += usdcIn; sold += Y; if (isArb) arbPaid += usdcIn;
    if (p.B > p.V + 1e-9 || p.Bno > p.V + 1e-9) invariantBreaches++; // a claim not backed by the pool's own vault
    maxUtil = Math.max(maxUtil, p.B / p.V);
  }
  // largest Y <= want satisfying predicate (monotone), bisection
  function maxY(p, i, want, ok) { if (ok(want)) return want; let a = 0, b = want; for (let k = 0; k < 30; k++) { const m = (a + b) / 2; if (ok(m)) a = m; else b = m; } return a; }
  let reserveUsed = 0;
  function settle(p, i, markS, markSig) {
    const pm = markS && !p.touched ? pModel(markS, p.K, markSig, tau(p, i)) : null;
    const owe = p.touched ? p.B : (pm != null ? p.B * pm + p.Bno * (1 - pm) : p.Bno);
    const lpPnl = p.lpPrem + p.lpFee - owe;
    let pnl = lpPnl;
    if (pnl < 0 && reserve > 0) { const use = Math.min(reserve, -pnl); reserve -= use; pnl += use; reserveUsed += use; }
    realized += pnl; if (p.touched) payouts += p.B;
    { const b = bp(p); b.pools++; b.sold += p.B; b.prem += p.prem; b.payout += owe; b.pnl += lpPnl; if (p.touched) b.touched++; }
    worstPoolLossFrac = Math.max(worstPoolLossFrac, -lpPnl / p.D);
    if (-lpPnl > p.D + 1e-6) lossBeyondSeed++; // only possible via off-pool costs charged to LP (keeper re-quote fees, reserve skim)
  }
  function newPool(dir, E, off, i, S, sigEff) {
    const K = dir === -1 ? S * (1 - off) : S * (1 + off);
    const p0 = Math.min(R.seedClamp[1], Math.max(R.seedClamp[0], R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1) * pModel(S, K, sigEff, E)));
    const u = phiInv(p0); const Lstart = tier.seed / Math.max(base(u) - u, base(u));
    const p = { dir, E, off, K, D: tier.seed, start: i, end: i + E, L0: Lstart / Math.sqrt(E), u, B: 0, Bno: 0, V: tier.seed, prem: 0, lpPrem: 0, lpFee: 0, touched: false, pulled: false, gSpent: 0 };
    pools.push(p); poolsCreated++; rent += R.rentUsd; return p;
  }
  function canOpen(dir, E) {
    const cap = capital(); if (cap < tier.seed) return 'capital';
    if (deployed() + tier.seed > R.globalCap * cap + 1e-9) return 'globalCap';
    if (deployed(dir) + tier.seed > R.sideCap * cap + 1e-9) return 'sideCap';
    if (E === 1440 && R.cap24hFrac != null && deployed24h() + tier.seed > R.cap24hFrac * cap + 1e-9) return 'cap24h';
    return null;
  }
  function future(i, w, dir) { let x = dir === -1 ? Infinity : -Infinity; for (let k = i + 1; k <= Math.min(n - 1, i + w); k++) x = dir === -1 ? Math.min(x, lo[k]) : Math.max(x, hi[k]); return x; }

  // Buyer attempt. informed: only buys a product that will touch (perfect foresight up to horizon).
  function buyer(i, S, sigEff, regime, ret60, kind) {
    buyers++;
    if (crisis) return ref('crisisPause');
    let dir, prod;
    if (kind === 'informed') {
      // pick nearest strike that the future path will touch within min(expiry, horizon)
      let best = null;
      for (const d of [-1, 1]) for (const pr of PRODUCTS) {
        const h = Math.min(pr.E, flow.informedHorizonMin); const K = d === -1 ? S * (1 - pr.off) : S * (1 + pr.off); const f = future(i, h, d);
        if ((d === -1 && f <= K) || (d === 1 && f >= K)) { if (!best || pr.off < best.pr.off) best = { d, pr }; }
      }
      if (!best) { buyers--; return; } // no edge -> no trade (not counted as a buyer)
      dir = best.d; prod = best.pr; informedBuys++;
    } else {
      let pDn = 0.5;
      if (flow.skew) pDn = 0.5 + flow.skew.tilt * Math.tanh(-ret60 / 0.02); // after drops -> more long (down-barrier) cover
      dir = rnd() < pDn ? -1 : 1;
      let x = rnd(), acc = 0; prod = PRODUCTS[PRODUCTS.length - 1]; for (const pr of PRODUCTS) { acc += pr.w; if (x < acc) { prod = pr; break; } }
    }
    if (R.no24hWhenElevated && regime === 'ELEVATED' && prod.E === 1440) return ref('no24hElevated');
    if (regime === 'SURGE' && R.surge.noProducts.includes(prod.E)) return ref('surgeProduct');
    let distMin = R.minStrikeDist[prod.E] * (regime === 'ELEVATED' ? R.elevDistMult : 1);
    if (regime === 'SURGE') { distMin = Math.max(distMin * R.surge.distMult, R.surge.minDist); if (prod.off < distMin) return ref('surgeStrike'); }
    const Kwant = dir === -1 ? S * (1 - prod.off) : S * (1 + prod.off);
    // find a joinable open pool: same series, strike within tolerance, >= half its life left
    const tol = Math.min(0.015, prod.off / 3);
    const target = (q) => quoteP(q, i, S, sigEff, ret60);
    let p = pools.find(q => q.dir === dir && q.E === prod.E && !q.touched && !q.pulled && Math.abs(q.K / Kwant - 1) <= tol && tau(q, i) >= Math.max(R.lastMinFreezeMin + 1, prod.E / 2)
      && (R.requoteMode === 'every' || Phi(q.u) <= R.buyerMaxOverpay * Math.max(0.03, target(q))));
    if (!p) {
      const why = canOpen(dir, prod.E); if (why) return ref(why);
      // don't burn rent/capital on a pool whose fair quote already breaks the 35% premium cap (e.g. 24h at 3%)
      const pre = Math.min(R.seedClamp[1], Math.max(R.seedClamp[0], pModel(S, Kwant, sigEff, prod.E) * R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1)));
      if (pre / (1 - FEE) > R.maxPremRatio) return ref('premRatio');
      p = newPool(dir, prod.E, prod.off, i, S, sigEff);
    }
    const dist = dir === -1 ? S / p.K - 1 : p.K / S - 1;
    if (dist <= (regime === 'SURGE' ? R.surge.haltZone : regime === 'ELEVATED' && R.elevHalt ? R.elevHalt : R.haltZone)) return ref('haltZone');
    if (dist < distMin) return ref('minDist');
    if (tau(p, i) <= R.lastMinFreezeMin) return ref('lastMinute');
    // re-quote pool to the model price (keeper guardian, two-sided; ASSUMPTION)
    const tq = quoteP(p, i, S, sigEff, ret60);
    if (R.requoteMode === 'every' || Phi(p.u) < R.guardianTrigger * tq) requote(p, i, tq);
    if (Phi(p.u) < R.modelFloor * tq) return ref('modelFloor');
    if (Phi(p.u) > R.buyerMaxOverpay * Math.max(0.03, tq)) return ref('overpriced');
    if (kind !== 'informed') { const ref0 = Math.min(0.95, Math.max(0.03, pModel(S, p.K, sigEff, tau(p, i)))); const q = Math.max(Phi(p.u), tq); if (q > ref0 && rnd() > Math.pow(ref0 / q, R.priceElasticity)) return ref('walkedOnPrice'); }
    let want = tier.maxPayout * (kind === 'informed' ? 1 : (0.25 + 0.75 * rnd())) * (regime === 'ELEVATED' ? R.elevPayoutMult : regime === 'SURGE' ? R.surge.sizeMult : 1);
    const ok = (Y) => { if (Y <= 0) return true; const c = buyCost(p, i, Y); return c.usdcIn / Y <= R.maxPremRatio && (p.B + Y) <= R.utilStop * (p.V + c.d); };
    const Y = maxY(p, i, want, ok);
    if (Y < 0.05 * want || Y < 0.5) return ref(!ok(want) && buyCost(p, i, want).usdcIn / want > R.maxPremRatio ? 'premRatio' : 'utilStop');
    execBuy(p, i, Y, false); filled++;
  }

  for (let i = 1; i < n; i++) {
    const gap = candles[i].t - candles[i - 1].t > 61000; // stale feed
    // 1) touches during candle i for pools created at or before close i-1
    for (const p of pools) if (!p.touched && p.start < i && i <= p.end) {
      if ((p.dir === -1 && lo[i] <= p.K) || (p.dir === 1 && hi[i] >= p.K)) { p.touched = true; touches++; }
    }
    // 2) settle expired pools
    for (let k = pools.length - 1; k >= 0; k--) if (pools[k].end <= i) { settle(pools[k], i); pools.splice(k, 1); }
    // 3) regime (R-VOL-1) from data up to close i
    const S = close[i]; const sr = sigmaReal[i];
    const j5 = Math.max(0, i - 5); let h5 = -Infinity, l5 = Infinity; for (let k = j5 + 1; k <= i; k++) { h5 = Math.max(h5, hi[k]); l5 = Math.min(l5, lo[k]); }
    const mv5 = Math.max(Math.abs(h5 / close[j5] - 1), Math.abs(l5 / close[j5] - 1));
    const j60 = Math.max(0, i - 60); const ret60 = S / close[j60] - 1;
    const sd = R.sigmaDefault;
    const md = R.modes[i];
    const crisisNow = false && sr > R.crisisX * sd || mv5 >= R.crisisMove5m || gap || (R.crisisMove60m != null && Math.abs(ret60) >= R.crisisMove60m);
    const elevNow = sr > R.elevX * sd;
    { const was = crisis; crisis = md === 3; if (crisis && !was) crisisEpisodes++; }
    if (false) { if (!elevNow && mv5 < R.crisisMove5m) calmCount++; else calmCount = 0; if (calmCount >= R.hysteresisMin + R.cooldownMin) crisis = false; }
    const regime = md === 3 ? 'CRISIS' : md === 2 ? 'SURGE' : md === 1 ? 'ELEVATED' : 'NORMAL'; curRegime = regime;
    if (crisis) crisisMin++; else if (md === 1) elevMin++;
    const sigEff = Math.max(sd, R.sigmaEffMult * sr);
    // 4) keeper pulls liquidity (R-GUARD-2) on halt zone / crisis
    if (R.pullOnHalt && !(flow.arb === 'nopull')) for (const p of pools) if (!p.pulled && !p.touched) {
      const dist = p.dir === -1 ? S / p.K - 1 : p.K / S - 1;
      if (dist <= (regime === 'SURGE' ? R.surge.haltZone : regime === 'ELEVATED' && R.elevHalt ? R.elevHalt : R.haltZone) || crisis) { p.pulled = true; pullCount++; }
    }
    if (R.saleWindowMin != null && flow.arb !== 'nopull') for (const p of pools) if (!p.pulled && i - p.start >= R.saleWindowMin) { p.pulled = true; pullCount++; }
    // 5) on-chain latency arb (bypasses every UI rule): knows candle i+1 will touch, buys at keeper's quote until price ~0.9 or vault exhausted
    if (flow.arb && i + 1 < n) for (const p of pools) if (!p.touched && !p.pulled && tau(p, i) > 0) {
      const will = (p.dir === -1 && lo[i + 1] <= p.K) || (p.dir === 1 && hi[i + 1] >= p.K);
      if (!will) continue;
      { const tq = quoteP(p, i, S, sigEff, ret60); if (R.requoteMode === 'every' || Phi(p.u) < R.guardianTrigger * tq) requote(p, i, tq); }
      const L = Leff(p, i); const uMax = phiInv(0.9); if (uMax <= p.u) continue;
      const want = L * (uMax - p.u);
      const Y = maxY(p, i, want, (Y) => { const c = buyCost(p, i, Y); return p.B + Y <= p.V + c.d; });
      if (Y > 0.01) { const before = p.prem; execBuy(p, i, Y, true); arbPayout += Y; }
    }
    // 5b) NO-side arbitrage (competitive market): if YES is quoted above the arb's fair value + fee band, buy NO down to that band.
    if (flow.noArb) for (const p of pools) if (!p.touched && !p.pulled && tau(p, i) > 1) {
      const fair = pModel(S, p.K, Math.max(0.5, sr), tau(p, i)); const band = 1 - (1 - FEE) * (1 - fair - 0.002);
      if (Phi(p.u) <= band || band <= 0) continue;
      const L = Leff(p, i); const u2 = phiInv(band); const d = L * (base(-u2) - base(-p.u)); const out = L * (p.u - u2);
      if (d <= 0 || p.Bno + out > p.V + d) continue;
      const usdcIn = d / (1 - FEE); p.u = u2; p.Bno += out; p.V += d; p.prem += usdcIn;
      const creator = usdcIn * FEE * (1 - DAO_SHARE); daoFees += usdcIn * FEE * DAO_SHARE; p.lpPrem += d; p.lpFee += creator * R.lpFeeShare; projFees += creator * (1 - R.lpFeeShare);
      noArbPaid += usdcIn; noArbPayout += out;
    }
    // 6) buyers during this minute trade at close i
    let lam = flow.lambdaPerHour / 60;
    if (flow.skew) lam *= Math.min(flow.skew.maxMult, 1 + flow.skew.intensity * Math.abs(ret60) / 0.01);
    const nb = poisson(rnd, lam);
    for (let b = 0; b < nb; b++) buyer(i, S, sigEff, regime, ret60, flow.informedFrac && rnd() < flow.informedFrac ? 'informed' : 'fair');
    // 7) mark-to-market LP equity
    let mtm = 0; for (const p of pools) { const pr = p.touched ? 1 : pModel(S, p.K, sigEff, tau(p, i)); mtm += p.lpPrem + p.lpFee - p.B * pr - p.Bno * (1 - pr); }
    const eq = C0 + realized + mtm;
    peak = Math.max(peak, eq); maxDD = Math.max(maxDD, (peak - eq) / peak); minEq = Math.min(minEq, eq);
    const day = Math.floor(candles[i].t / 86400000); if (!dayEq.has(day)) dayEq.set(day, { first: eq, last: eq }); else dayEq.get(day).last = eq;
  }
  // settle anything still open at end at its true outcome so far is unknown -> force-settle at final mark (touched => payout; else expire worthless)
  { const S = close[n - 1]; const sigEff = Math.max(R.sigmaDefault, R.sigmaEffMult * sigmaReal[n - 1]); for (const p of pools) settle(p, n - 1, S, sigEff); }
  // reserve (if any) is project-owned first-loss money: not part of LP P&L
  // worst day
  let worstDay = 0, prevLast = C0; for (const [, v] of [...dayEq.entries()].sort((a, b) => a[0] - b[0])) { worstDay = Math.min(worstDay, v.last - prevLast); prevLast = v.last; }
  const days = n / 1440;
  return {
    tier: tierKey, days, lpPnl: realized, lpPnlPct: realized / C0, apr: realized / C0 * 365 / days, maxDD, worstDay, worstDayPct: worstDay / C0, minEqPct: minEq / C0 - 1,
    premiums, payouts, lpFees, projFees, daoFees, rent, lpAfterRent: realized - rent, poolsCreated, touches, pullCount, sold, buyers, filled,
    fillRate: buyers ? filled / buyers : 0, refused, crisisPct: crisisMin / n, elevPct: elevMin / n, crisisEpisodes, maxUtil, worstPoolLossFrac, invariantBreaches,
    arbPaid, arbPayout, informedBuys, lossBeyondSeed, noArbPaid, noArbPayout, requoteFees, reserveEnd: reserve, reserveUsed, byProd,
  };
}
module.exports = { run, TIERS, PRODUCTS, SPEC_RULES, pModel, base };
