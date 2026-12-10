// LP levers backtest (Dec 10 2026), for docs/yield/lp-levers-backtest.md. Each lever in src/config/lp-levers.ts
// switched on alone, then all together, under honest and bot flow, at launch pace, $20k book, Safe/Boost waterfall.
//
// The engine is docs/pause-study/sim_pause.cjs's pool math and buyer model (pm-AMM closed form, Tier B: $1,000 book,
// $250 seed, $25 max cover, the spec's product menu), with the live keeper's rules as of 87035bf:
//   quote 1.3 x p_model, seed clamped 3%..95%, model floor 0.85 x quote (buy page only), no re-quote,
//   1% halt zone pull, hard-crisis pull at 1.5% in 5 min, 4% in 60 min or 2x base vol (clears after 20 calm min),
//   ELEVATED at 1.5x base vol (half size, 1.5x strike distance), 40% side cap, 60% global cap, 25% cap on 24h seeds.
// The docs/yield/tranche.cjs engine (adversarial.cjs) is not on this machine, so the numbers are not the spec's: the
// comparison that counts is each lever against this file's own baseline.
//
// Bots: each minute, a bot that sees the next 1-minute candle buys every open, unpulled pool that candle will touch,
// up to a 0.9 price or the pool's vault (sim_pause `arb`). It trades the pool on chain, so the buy page's rules do
// not stop it; only a pull does. Honest buyers arrive at 0.2 an hour (about 5 a day), as in the spec's launch pace.
//
// Usage: node docs/yield/lp_levers_sim.cjs [seeds=6]   (reads E:/Claude/scratch/binance-klines/csv, or KLINES=dir)
const fs = require('fs');
const path = require('path');
const { capitalPhi: Phi, phi, phiInv } = require(path.join(__dirname, '../../node_modules/@pm-amm/sdk/dist/math.cjs'));

const DIR = process.env.KLINES || 'E:/Claude/scratch/binance-klines/csv';
const YEAR_MIN = 525600;
const FEE = 0.02, DAO_SHARE = 0.5, LP_FEE_SHARE = 0.8;
const base = (u) => u * Phi(u) + phi(u);
const pModel = (S, K, sig, tauMin) => (tauMin <= 0 ? 0 : Math.min(1, 2 * Phi(-Math.abs(Math.log(S / K)) / (sig * Math.sqrt(tauMin / YEAR_MIN)))));

const TIER = { capital: 1000, seed: 250, maxPayout: 25 };
const PRODUCTS = [
  { E: 5, off: 0.01, w: 0.20 }, { E: 15, off: 0.02, w: 0.10 },
  { E: 60, off: 0.03, w: 0.20 }, { E: 60, off: 0.05, w: 0.10 },
  { E: 1440, off: 0.03, w: 0.10 }, { E: 1440, off: 0.05, w: 0.15 }, { E: 1440, off: 0.08, w: 0.10 }, { E: 1440, off: 0.12, w: 0.05 },
];
const RULES = {
  sigmaBase: 0.85, sigmaEffMult: 1.25, volWinMin: 15, markup: 1.3, seedClamp: [0.03, 0.95], modelFloor: 0.85, tol: 0.002,
  haltZone: 0.01, minStrikeDist: { 5: 0.0025, 15: 0.005, 60: 0.01, 1440: 0.02 }, lastMinFreezeMin: 1,
  utilStop: 0.80, maxPremRatio: 0.35, globalCap: 0.60, sideCap: 0.40, cap24h: 0.25,
  elevX: 1.5, hard: { x5: 0.015, x60: 0.04, volX: 2.0 }, clearMin: 20, elevPayoutMult: 0.5, elevDistMult: 1.5,
  buyerMaxOverpay: 1.5, priceElasticity: 1.0,
  // Today's join rule: strike within 0.15 x the move asked, half the window left (src/lib/engine/strikes.ts).
  joinTol: 0.15, joinRemaining: 0.5,
};
// src/config/lp-levers.ts, as built.
const LEVERS = {
  LEAD_FLOOR: { LEAD_SECS: 60, K: 1, MAX_ADD: 0.05, FAST_MOVE_PCT: 0.5, SURCHARGE: 0.15, SURCHARGE_SECS: 300 },
  CEX_LEAD: { LEAD_MOVE_PCT: 0.3, RACE_WIN: 0.5 },
  FEWER_POOLS: { MOVE_JOIN_TOLERANCE: 0.3, MIN_REMAINING_FRACTION: 0.4 },
  EXIT_FEE: { MIN_HOLD_SECS: 120, FEE_BPS: 300, FEE_DECAY_SECS: 900 },
  CORRELATED_CAPS: { ASSET_SIDE_FRAC_OF_BOOST: 0.5, BOOST_SHARE: 1 / 3 },
};

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function poisson(r, lam) { if (lam <= 0) return 0; const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }

function loadSym(sym, startISO, endISO) {
  const s = Date.parse(startISO), e = Date.parse(endISO); const m = new Map();
  for (const f of fs.readdirSync(DIR).filter((f) => f.startsWith(sym + 'USDT-1m-') && f.endsWith('.csv')).sort()) {
    for (const l of fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/)) {
      const a = l.split(','); if (a.length < 5) continue; let t = +a[0]; if (!Number.isFinite(t)) continue; if (t > 1e14) t = Math.floor(t / 1000);
      if (t >= s && t < e && !m.has(t)) m.set(t, { t, h: +a[2], l: +a[3], c: +a[4] });
    }
  }
  return [...m.values()].sort((a, b) => a.t - b.t);
}

/**
 * One run. lev: which levers are on. flow: { lambdaPerHour, bots }. Returns the book's result plus per-pool events
 * for the waterfall: ev [minute, LP income, owed, project fee share], cr [minute a pool opened].
 */
function run(c, lev, flow, seed) {
  const R = RULES, T = TIER, C0 = T.capital, n = c.length;
  const rnd = rng(seed * 7919 + 13), race = rng(seed * 104729 + 7);
  const close = c.map((x) => x.c), hi = c.map((x) => x.h), lo = c.map((x) => x.l);
  const joinTol = lev.FEWER_POOLS ? LEVERS.FEWER_POOLS.MOVE_JOIN_TOLERANCE : R.joinTol;
  const joinRem = lev.FEWER_POOLS ? LEVERS.FEWER_POOLS.MIN_REMAINING_FRACTION : R.joinRemaining;
  const ev = [], cr = [], refused = {};
  const ref = (k) => { refused[k] = (refused[k] || 0) + 1; };
  let realized = 0, pools = [], poolsCreated = 0, touches = 0, pulls = { halt: 0, crisis: 0, leadFloor: 0, cexLead: 0 };
  let botPaid = 0, botPayout = 0, botBlocked = 0, botTouchBuys = 0, botStaleBuys = 0, botWon = 0, filled = 0, buyers = 0, crisis = false, calm = 0;
  let lastFast = { [-1]: -1e9, [1]: -1e9 };
  const sigR = new Float64Array(n);
  { const w = R.volWinMin; let s2 = 0; const r2 = new Float64Array(n);
    for (let i = 1; i < n; i++) { const r = Math.log(close[i] / close[i - 1]); r2[i] = r * r; s2 += r2[i]; if (i - w >= 1) s2 -= r2[i - w]; sigR[i] = Math.sqrt(Math.max(s2, 0) / Math.min(i, w) * YEAR_MIN); } }
  // The bot's own volatility: realized over the last day (at least 20%), not the keeper's conservative sigma_eff.
  const sigDay = new Float64Array(n);
  { const w = 1440; let s2 = 0; for (let i = 1; i < n; i++) { const r = Math.log(close[i] / close[i - 1]); s2 += r * r; if (i - w >= 1) { const q = Math.log(close[i - w] / close[i - w - 1]); s2 -= q * q; } sigDay[i] = Math.max(0.2, Math.sqrt(Math.max(s2, 0) / Math.min(i, w) * YEAR_MIN)); } }
  const capital = () => C0 + Math.min(0, realized);
  const deployed = (pred) => pools.reduce((s, p) => s + (pred(p) ? p.D : 0), 0);
  const Leff = (p, i) => p.L0 * Math.sqrt(Math.max(p.end - i, 1 / 60));
  const tau = (p, i) => p.end - i;
  const quote = (p, S, sig, i) => Math.min(0.95, R.markup * pModel(S, p.K, sig, tau(p, i)));
  const dist = (p, S) => (p.dir === -1 ? S / p.K - 1 : p.K / S - 1);
  // Lever 1's floor: tp x 0.85 x 1.3 x surcharge + min(MAX_ADD, K x 2 phi(d) sqrt(lead/T)).
  function leadFloor(p, S, sig, i) {
    const L = LEVERS.LEAD_FLOOR; const tMin = tau(p, i); if (tMin <= 0) return 0;
    const tp = pModel(S, p.K, sig, tMin);
    const d = Math.abs(Math.log(S / p.K)) / (sig * Math.sqrt(tMin / YEAR_MIN));
    const add = Math.min(L.MAX_ADD, L.K * 2 * phi(d) * Math.sqrt(L.LEAD_SECS / 60 / tMin));
    const age = (i - lastFast[p.dir]) * 60; const sur = age < L.SURCHARGE_SECS ? 1 + L.SURCHARGE * (1 - age / L.SURCHARGE_SECS) : 1;
    return tp * R.modelFloor * R.markup * sur + add;
  }
  function buyCost(p, i, Y) { const L = Leff(p, i); const u2 = p.u + Y / L; const d = L * (base(u2) - base(p.u)); return { d, usdcIn: d / (1 - FEE), u2 }; }
  function execBuy(p, i, Y, bot) {
    const { d, usdcIn, u2 } = buyCost(p, i, Y); p.u = u2; p.B += Y; p.V += d;
    const creator = usdcIn * FEE * (1 - DAO_SHARE); p.lpPrem += d; p.lpFee += creator * LP_FEE_SHARE; p.proj += creator * (1 - LP_FEE_SHARE);
    if (bot) { botPaid += usdcIn; p.botY += Y; }
  }
  function maxY(want, ok) { if (ok(want)) return want; let a = 0, b = want; for (let k = 0; k < 30; k++) { const m = (a + b) / 2; if (ok(m)) a = m; else b = m; } return a; }
  function settle(p, i, markS, markSig) {
    const pm = markS && !p.touched ? pModel(markS, p.K, markSig, tau(p, i)) : null;
    const owe = p.touched ? p.B : pm != null ? p.B * pm : 0;
    if (p.touched) botWon += p.botY;
    realized += p.lpPrem + p.lpFee - owe;
    ev.push([Math.round(c[Math.min(i, n - 1)].t / 6e4), p.lpPrem + p.lpFee, owe, p.proj]);
  }
  function newPool(dir, prod, i, S, sig) {
    const K = dir === -1 ? S * (1 - prod.off) : S * (1 + prod.off);
    const p0 = Math.min(R.seedClamp[1], Math.max(R.seedClamp[0], R.markup * pModel(S, K, sig, prod.E)));
    const u = phiInv(p0); const L = T.seed / Math.max(base(u) - u, base(u));
    const p = { dir, E: prod.E, off: prod.off, K, D: T.seed, start: i, end: i + prod.E, L0: L / Math.sqrt(prod.E), u, B: 0, V: T.seed, lpPrem: 0, lpFee: 0, proj: 0, touched: false, pulled: false, botY: 0 };
    pools.push(p); poolsCreated++; cr.push(Math.round(c[i].t / 6e4)); return p;
  }
  function canOpen(dir, E) {
    const cap = capital(); if (cap < T.seed) return 'capital';
    if (deployed(() => true) + T.seed > R.globalCap * cap + 1e-9) return 'globalCap';
    if (deployed((p) => p.dir === dir) + T.seed > R.sideCap * cap + 1e-9) return 'sideCap';
    if (E === 1440 && deployed((p) => p.E === 1440) + T.seed > R.cap24h * cap + 1e-9) return 'cap24h';
    return null;
  }
  // Lever 5: payout owed if touched, over unresolved pools on this side, within half of Boost (a third of the book).
  function capRoom(dir) {
    const boost = capital() * LEVERS.CORRELATED_CAPS.BOOST_SHARE * LEVERS.CORRELATED_CAPS.ASSET_SIDE_FRAC_OF_BOOST;
    return boost - pools.reduce((s, p) => s + (p.dir === dir ? p.B : 0), 0);
  }

  function buyer(i, S, sig, regime) {
    buyers++;
    if (crisis) return ref('crisis');
    const dir = rnd() < 0.5 ? -1 : 1;
    let x = rnd(), acc = 0, prod = PRODUCTS[PRODUCTS.length - 1]; for (const pr of PRODUCTS) { acc += pr.w; if (x < acc) { prod = pr; break; } }
    const distMin = R.minStrikeDist[prod.E] * (regime === 'ELEVATED' ? R.elevDistMult : 1);
    const Kwant = dir === -1 ? S * (1 - prod.off) : S * (1 + prod.off);
    let p = pools.find((q) => q.dir === dir && q.E === prod.E && !q.touched && !q.pulled && Math.abs(q.K / Kwant - 1) <= joinTol * prod.off
      && tau(q, i) >= Math.max(R.lastMinFreezeMin + 1, prod.E * joinRem) && Phi(q.u) <= R.buyerMaxOverpay * Math.max(0.03, quote(q, S, sig, i)));
    if (!p) {
      const why = canOpen(dir, prod.E); if (why) return ref(why);
      const pre = Math.min(R.seedClamp[1], Math.max(R.seedClamp[0], R.markup * pModel(S, Kwant, sig, prod.E)));
      if (pre / (1 - FEE) > R.maxPremRatio) return ref('premRatio');
      if (lev.LEAD_FLOOR) { const fake = { dir, K: Kwant, end: i + prod.E }; if (pre < leadFloor(fake, S, sig, i) - R.tol) return ref('leadFloor'); }
      p = newPool(dir, prod, i, S, sig);
    }
    const dd = dist(p, S);
    if (dd <= R.haltZone) return ref('haltZone');
    if (dd < distMin) return ref('minDist');
    if (tau(p, i) <= R.lastMinFreezeMin) return ref('lastMinute');
    const tq = quote(p, S, sig, i);
    if (Phi(p.u) < R.modelFloor * tq) return ref('modelFloor');
    if (lev.LEAD_FLOOR && Phi(p.u) < leadFloor(p, S, sig, i) - R.tol) return ref('leadFloor');
    if (Phi(p.u) > R.buyerMaxOverpay * Math.max(0.03, tq)) return ref('overpriced');
    const ref0 = Math.min(0.95, Math.max(0.03, pModel(S, p.K, sig, tau(p, i)))); const q = Math.max(Phi(p.u), tq);
    if (q > ref0 && rnd() > Math.pow(ref0 / q, R.priceElasticity)) return ref('walked');
    let want = T.maxPayout * (0.25 + 0.75 * rnd()) * (regime === 'ELEVATED' ? R.elevPayoutMult : 1);
    if (lev.CORRELATED_CAPS) { const room = capRoom(dir); if (room < 1) return ref('corrCap'); want = Math.min(want, room); }
    const ok = (Y) => { if (Y <= 0) return true; const k = buyCost(p, i, Y); return k.usdcIn / Y <= R.maxPremRatio && p.B + Y <= R.utilStop * (p.V + k.d); };
    const Y = maxY(want, ok);
    if (Y < 0.05 * want || Y < 0.5) return ref('utilStop');
    execBuy(p, i, Y, false); filled++;
  }

  for (let i = 1; i < n; i++) {
    const gap = c[i].t - c[i - 1].t > 61000;
    for (const p of pools) if (!p.touched && p.start < i && i <= p.end && ((p.dir === -1 && lo[i] <= p.K) || (p.dir === 1 && hi[i] >= p.K))) { p.touched = true; touches++; }
    for (let k = pools.length - 1; k >= 0; k--) if (pools[k].end <= i) { settle(pools[k], i); pools.splice(k, 1); }
    const S = close[i];
    // Lever 1's surcharge: a fast move (>= 0.5% inside one minute's range, from the previous close) toward a side.
    if ((close[i - 1] - lo[i]) / close[i - 1] >= LEVERS.LEAD_FLOOR.FAST_MOVE_PCT / 100) lastFast[-1] = i;
    if ((hi[i] - close[i - 1]) / close[i - 1] >= LEVERS.LEAD_FLOOR.FAST_MOVE_PCT / 100) lastFast[1] = i;
    const j5 = Math.max(0, i - 5); let h5 = -Infinity, l5 = Infinity; for (let k = j5 + 1; k <= i; k++) { h5 = Math.max(h5, hi[k]); l5 = Math.min(l5, lo[k]); }
    const mv5 = Math.max(Math.abs(h5 / close[j5] - 1), Math.abs(l5 / close[j5] - 1));
    const ret60 = S / close[Math.max(0, i - 60)] - 1;
    const hardNow = mv5 >= R.hard.x5 || Math.abs(ret60) >= R.hard.x60 || sigR[i] > R.hard.volX * R.sigmaBase || gap;
    if (hardNow) { crisis = true; calm = 0; } else if (crisis && ++calm >= R.clearMin) crisis = false;
    const regime = crisis ? 'CRISIS' : sigR[i] > R.elevX * R.sigmaBase ? 'ELEVATED' : 'NORMAL';
    const sig = Math.max(R.sigmaBase, R.sigmaEffMult * sigR[i]);
    // Keeper pulls (permanent): halt zone, crisis, then the levers.
    const nextTouch = (p) => i + 1 < n && ((p.dir === -1 && lo[i + 1] <= p.K) || (p.dir === 1 && hi[i + 1] >= p.K));
    const botWants = (p) => flow.bots && !p.touched && !p.pulled && tau(p, i) > 0 && nextTouch(p);
    // What the stale-quote bot would pay up to for this pool (below), or 0 when it has no interest.
    const staleFair = (p) => {
      if (!flow.bots || i + 1 >= n || p.touched || p.pulled || tau(p, i) <= 1 || nextTouch(p)) return 0;
      const fair = pModel(close[i + 1], p.K, sigDay[i], tau(p, i) - 1) * (1 - FEE) - 0.01;
      return fair > Phi(p.u) && fair < 0.95 ? fair : 0;
    };
    const botInterest = (p) => botWants(p) || staleFair(p) > 0;
    for (const p of pools) {
      if (p.pulled || p.touched) continue;
      if (dist(p, S) <= R.haltZone) { p.pulled = true; pulls.halt++; continue; }
      if (crisis) { p.pulled = true; pulls.crisis++; continue; }
      if (lev.LEAD_FLOOR && Phi(p.u) < leadFloor(p, S, sig, i) - R.tol) { p.pulled = true; pulls.leadFloor++; continue; }
      if (lev.CEX_LEAD && i + 1 < n) {
        // The keeper reads Binance inside the next minute: its price at the extreme toward this pool's strike.
        const cex = p.dir === -1 ? lo[i + 1] : hi[i + 1];
        const toward = (a, b) => Math.max(0, p.dir === -1 ? (a - b) / a : (b - a) / a);
        const zone = dist(p, cex) <= R.haltZone;
        const lead = toward(S, cex) - toward(close[i - 1], S) >= LEVERS.CEX_LEAD.LEAD_MOVE_PCT / 100;
        if (zone || lead) {
          // Against a bot that saw the same move, the pull lands first only RACE_WIN of the time.
          const contested = botInterest(p);
          if (!contested || race() < LEVERS.CEX_LEAD.RACE_WIN) { if (contested) botBlocked++; p.pulled = true; pulls.cexLead++; }
        }
      }
    }
    if (flow.bots) for (const p of pools) if (botWants(p)) {
      const L = Leff(p, i); const uMax = phiInv(0.9); if (uMax <= p.u) continue;
      const Y = maxY(L * (uMax - p.u), (Y) => { const k = buyCost(p, i, Y); return p.B + Y <= p.V + k.d; });
      if (Y > 0.01) { execBuy(p, i, Y, true); botTouchBuys++; }
    }
    // The stale-quote bot: with the next minute's close in hand, it buys any pool priced under the touch chance a
    // minute from now at the last day's realized volatility, less the 2% fee and a 1-point margin, up to that price.
    // It is stopped only by a pull.
    if (flow.bots && i + 1 < n) for (const p of pools) {
      const fair = staleFair(p); if (!fair) continue;
      const L = Leff(p, i); const want = L * (phiInv(fair) - p.u);
      const Y = maxY(want, (Y) => { const k = buyCost(p, i, Y); return p.B + Y <= p.V + k.d; });
      if (Y > 0.01) { execBuy(p, i, Y, true); botStaleBuys++; }
    }
    const nb = poisson(rnd, flow.lambdaPerHour / 60);
    for (let b = 0; b < nb; b++) buyer(i, S, sig, regime);
  }
  { const S = close[n - 1]; const sig = Math.max(R.sigmaBase, R.sigmaEffMult * sigR[n - 1]); for (const p of pools) settle(p, n - 1, S, sig); }
  return { pnlPct: realized / C0 * 100, poolsCreated, touches, pulls, botPaid, botPayout: botWon, botBlocked, botTouchBuys, botStaleBuys, buyers, filled, refused, ev, cr };
}

// Safe/Boost waterfall: docs/yield/tranche_waterfall.cjs `waterfall`, verbatim in effect (daily epochs, Boost 1/3,
// floor 0.25, Safe coupon 40% of its pro-rata gross income, reserve on). `rentPerPool` replaces its RENT constant.
function waterfall(run, P) {
  const DAY_MIN = 1440, RENT = P.rentPerPool;
  const C0 = P.book || 1000, X = C0 / 1000;
  let S = C0 * (1 - P.b), J = C0 * P.b, R = 0, Sdebt = 0; const S0 = S, J0 = J;
  let sPeak = S, jPeak = J, sDD = 0, jDD = 0, sLossDays = 0, subsidy = 0, rentPaid = 0, minK = 1;
  const days = new Map(); const get = (d) => { let x = days.get(d); if (!x) days.set(d, x = { inc: 0, owe: 0, proj: 0, rent: 0 }); return x; };
  for (const [m, inc, owe, proj] of run.ev) { const x = get(Math.floor(m / DAY_MIN)); x.inc += inc * X; x.owe += owe * X; x.proj += proj * X; }
  for (const m of run.cr) get(Math.floor(m / DAY_MIN)).rent += RENT;
  for (const m of run.extraRent || []) get(Math.floor(m / DAY_MIN)).rent += RENT;
  for (const d of [...days.keys()].sort((a, b) => a - b)) {
    const x = days.get(d);
    const k = Math.max(0, Math.min(1, (J / P.bMin) / C0, (S + J) / C0)); minK = Math.min(minK, k);
    const inc = x.inc * k, owe = x.owe * k, proj = x.proj * k, rent = x.rent; rentPaid += rent;
    let rentLP = 0;
    if (P.rent !== 'none') { const fromProj = Math.min(proj, rent); const rest = rent - fromProj; if (P.rent === 'lp') rentLP = rest; else subsidy += rest; if (P.reserve) R += proj - fromProj; }
    else if (P.reserve) R += proj;
    const wS = Math.max(0, Math.min(S, S0)), wJ = Math.max(0, Math.min(J, J0)), tot = wS + wJ;
    const coupon = tot > 0 ? P.kappa * inc * wS / tot : 0;
    S += coupon; let jNet = inc - coupon - owe - rentLP;
    if (jNet > 0 && Sdebt > 0) { const rep = Math.min(Sdebt, jNet); jNet -= rep; S += rep; Sdebt -= rep; }
    if (jNet >= 0) J += jNet;
    else { let loss = -jNet; const r = Math.min(R, loss); R -= r; loss -= r; const j = Math.min(J, loss); J -= j; loss -= j; if (loss > 1e-9) { S -= loss; Sdebt += loss; sLossDays++; } }
    sPeak = Math.max(sPeak, S); jPeak = Math.max(jPeak, J); sDD = Math.max(sDD, sPeak > 0 ? (sPeak - S) / sPeak : 0); jDD = Math.max(jDD, jPeak > 0 ? (jPeak - J) / jPeak : 0);
  }
  return { safe: S0 > 0 ? (S / S0 - 1) * 100 : 0, boost: (J / J0 - 1) * 100, book: ((S + J) / C0 - 1) * 100, sDD: sDD * 100, jDD: jDD * 100, sLossDays, rentPct: rentPaid / C0 * 100 };
}

module.exports = { run, waterfall, loadSym, LEVERS, RULES, TIER, PRODUCTS };

if (require.main === module) {
  const SEEDS = +(process.argv[2] || 6);
  const BOOK = 20000, RENT = 2.2;
  const SPLIT = { b: 1 / 3, bMin: 0.25, kappa: 0.4, reserve: true, book: BOOK, rent: 'lp', rentPerPool: RENT };
  const SINGLE = { b: 1, bMin: 0.01, kappa: 0, reserve: false, book: BOOK, rent: 'lp', rentPerPool: RENT };
  const WINDOWS = [
    { id: 'y12', name: 'Last 12 months (Dec 1 2025 - Dec 1 2026)', s: '2025-12-01', e: '2026-12-01' },
    { id: 'ftx', name: 'FTX crash (Nov 6-15 2022)', s: '2022-11-06', e: '2022-11-15' },
    { id: 'aug24', name: 'Aug 5 2024 flash crash (Aug 1-11)', s: '2024-08-01', e: '2024-08-11' },
    { id: 'feb25', name: 'Feb 2025 selloff', s: '2025-02-01', e: '2025-03-01' },
  ];
  const FLOWS = [['honest', { lambdaPerHour: 0.2, bots: false }], ['bots', { lambdaPerHour: 0.2, bots: true }]];
  const MEDIUM = ['medium 6/h, honest', { lambdaPerHour: 6, bots: false }];
  const ALL = { LEAD_FLOOR: true, CEX_LEAD: true, FEWER_POOLS: true, EXIT_FEE: true, CORRELATED_CAPS: true };
  const VARIANTS = [['all off (today)', {}], ['1 lead floor', { LEAD_FLOOR: true }], ['2 CEX lead', { CEX_LEAD: true }], ['3 fewer pools', { FEWER_POOLS: true }],
    ['4 exit fee', { EXIT_FEE: true }], ['5 correlated caps', { CORRELATED_CAPS: true }], ['all on', ALL]];
  // Standing pools (keeper/standing.ts) are not in the engine; only their rent is added, spread evenly over the days:
  // 8 a day measured on the live keeper Dec 7-9 2026 (scripts/rent-measure.ts) with six slots, a third of that with two.
  const STANDING = [['all off (today) + standing rent, 6 slots', 'all off (today)', 8], ['3 fewer pools + standing rent, 2 slots', '3 fewer pools', 8 / 3], ['all on + standing rent, 2 slots', 'all on', 8 / 3]];
  const standingRent = (ser, perDay) => { const out = []; let carry = 0; const d0 = Math.floor(ser[0].t / 864e5), d1 = Math.floor(ser[ser.length - 1].t / 864e5);
    for (let d = d0; d <= d1; d++) { carry += perDay; while (carry >= 1) { out.push(d * 1440 + 720); carry -= 1; } } return out; };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const out = {};
  const summarise = (W, days, fk, vk, rs) => {
    const w = rs.map((r) => waterfall(r, SPLIT)), o = rs.map((r) => waterfall(r, SINGLE));
    const row = {
      window: W.name, id: W.id, days, flow: fk, variant: vk,
      single: mean(o.map((x) => x.book)), singleMin: Math.min(...o.map((x) => x.book)),
      safe: mean(w.map((x) => x.safe)), safeMin: Math.min(...w.map((x) => x.safe)),
      boost: mean(w.map((x) => x.boost)), boostMin: Math.min(...w.map((x) => x.boost)), boostDD: Math.max(...w.map((x) => x.jDD)),
      pools: mean(rs.map((r) => r.poolsCreated + (r.extraRent ? r.extraRent.length : 0))), filled: mean(rs.map((r) => r.filled)), buyers: mean(rs.map((r) => r.buyers)),
      botPaid: mean(rs.map((r) => r.botPaid)), botWon: mean(rs.map((r) => r.botPayout)), botBlocked: mean(rs.map((r) => r.botBlocked)),
      botTouchBuys: mean(rs.map((r) => r.botTouchBuys)), botStaleBuys: mean(rs.map((r) => r.botStaleBuys)),
      pulls: Object.fromEntries(Object.keys(rs[0].pulls).map((k) => [k, mean(rs.map((r) => r.pulls[k]))])),
      refused: Object.fromEntries([...new Set(rs.flatMap((r) => Object.keys(r.refused)))].map((k) => [k, mean(rs.map((r) => r.refused[k] || 0))])),
      rentPct: mean(w.map((x) => x.rentPct)),
    };
    out[`${W.id}|${fk}|${vk}`] = row;
    console.error(`${W.id} ${fk.padEnd(6)} ${vk.padEnd(40)} single ${row.single.toFixed(1)} safe ${row.safe.toFixed(1)} boost ${row.boost.toFixed(1)} (min ${row.boostMin.toFixed(1)}) pools ${row.pools.toFixed(0)} sold ${row.filled.toFixed(0)}/${row.buyers.toFixed(0)} bot paid ${row.botPaid.toFixed(0)} won ${row.botWon.toFixed(0)}`);
  };
  for (const W of WINDOWS) {
    const ser = loadSym('SOL', W.s, W.e); if (!ser.length) { console.error('no data', W.id); continue; }
    const days = ser.length / 1440;
    const flows = W.id === 'y12' ? FLOWS : [...FLOWS, MEDIUM];
    for (const [fk, fl] of flows) {
      const cache = {};
      for (const [vk, lev] of VARIANTS) { const rs = []; for (let s = 1; s <= SEEDS; s++) rs.push(run(ser, lev, fl, s)); cache[vk] = rs; summarise(W, days, fk, vk, rs); }
      if (W.id === 'y12') for (const [vk, key, perDay] of STANDING) {
        const extra = standingRent(ser, perDay);
        summarise(W, days, fk, vk, cache[key].map((r) => ({ ...r, extraRent: extra })));
      }
    }
  }
  fs.writeFileSync(path.join(__dirname, 'lp-levers-backtest.json'), JSON.stringify({ seeds: SEEDS, book: BOOK, rentPerPool: RENT, rows: out }, null, 1));
}
