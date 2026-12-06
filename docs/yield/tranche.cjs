// Tranche (Safe senior / Boost junior) yield backtest for YIELD_SPEC.md. Written Dec 5 2026.
// Reuses the adversarial.cjs engine verbatim (FIX_ALL = pull-on-touch + 1% halt zone + crisis pull + 0.85x model floor
// + 40% side cap + windowed candles). Real Binance 1m candles; buyer demand is ASSUMED (Poisson).
// The engine's settle() is instrumented to emit per-pool income/payout events; a daily-epoch waterfall then splits them.
// Usage: node tranche.cjs (short regimes) | LONG=1 SEEDS=4 node tranche.cjs (multi-month). Then: node tranche_waterfall.cjs
const fs = require('fs'); const Module = require('module'); const path = require('path');
const SRC = fs.readFileSync(__dirname + '/adversarial.cjs', 'utf8');
let eng = SRC.slice(0, SRC.indexOf('const REG = ['));
eng = eng.replace('realized += pnl;', 'realized += pnl; if (flows.onSettle) flows.onSettle({ t: series[assets[0]][Math.min(i, n - 1)].t, inc: p.lpPrem + p.lpFee, owe, proj: p.lpFee / 4, seed: p.D });');
eng = eng.replace('pools.push(p); st.pools++;', 'pools.push(p); st.pools++; if (flows.onCreate) flows.onCreate(series[a][i].t);');
if (!eng.includes('flows.onSettle') || !eng.includes('flows.onCreate')) throw new Error('engine patch failed');
eng += '\nmodule.exports = { run, CONFIGS, TIERS, loadSym };\n';
const m = new Module(path.join(__dirname, '_engine.cjs'), module); m.filename = path.join(__dirname, '_engine.cjs'); m.paths = module.paths; m._compile(eng, m.filename);
const { run, CONFIGS, TIERS, loadSym } = m.exports;

function runOne(series, flows, seed) {
  const events = [], creates = [];
  const r = run(series, TIERS.B, CONFIGS.FIX_ALL, { ...flows, onSettle: (e) => events.push(e), onCreate: (t) => creates.push(t) }, seed);
  return { r, events, creates };
}
const SHORT = [
  { id: 'ftx', name: 'FTX crash Nov 2022', s: '2022-11-06', e: '2022-11-15' }, { id: 'aug5', name: 'Aug 5 2024 flash crash', s: '2024-08-01', e: '2024-08-11' },
  { id: 'jan25', name: 'Jan 2025 ATH pump', s: '2025-01-10', e: '2025-01-26' }, { id: 'nov24', name: 'Nov 2024 bull run', s: '2024-11-01', e: '2024-12-01' },
  { id: 'oct23', name: 'Oct 2023 bull grind (+80%)', s: '2023-10-01', e: '2023-11-01' }, { id: 'jun25', name: 'Jun 2025 sideways', s: '2025-06-01', e: '2025-07-01' },
  { id: 'jan26', name: 'Jan 2026 bear grind', s: '2026-01-01', e: '2026-02-01' }, { id: 'feb25', name: 'Feb 2025 bear selloff (-36%)', s: '2025-02-01', e: '2025-03-01' },
  { id: 'recent30', name: 'Last 30 days (to Dec 5 2026)', s: '2026-11-05T19:08:00Z', e: '2026-12-05T19:00:00Z' },
];
const LONG = [ { id: 'y2025', name: 'Full 2025', s: '2025-01-01', e: '2026-01-01' }, { id: 'y23_26', name: 'Jan 2023 - Oct 2026', s: '2023-01-01', e: '2026-11-01' } ];
const FLOWS = process.env.LONG ? [
  ['medium 6/h, honest', { lambda: 6 }], ['medium 6/h, bots', { lambda: 6, preBot: 1, sniper: true }],
  ['launch ~5 covers/day, honest', { lambda: 0.2 }], ['launch ~5 covers/day, bots', { lambda: 0.2, preBot: 1, sniper: true }],
] : [
  ['honest', { lambda: 6 }], ['bots (preBot1m+sniper)', { lambda: 6, preBot: 1, sniper: true }], ['bots + 2m oracle lag', { lambda: 6, preBot: 2, sniper: true }],
];
const SEEDS = +(process.env.SEEDS || 6);
const regs = process.env.LONG ? LONG : SHORT;
const results = [];
for (const R of regs) {
  const ser = { SOLUSDT: loadSym('SOLUSDT', R.s, R.e) }; if (!ser.SOLUSDT.length) { console.error('no data', R.id); continue; }
  const days = ser.SOLUSDT.length / 1440;
  for (const [fk, fl] of FLOWS) {
    const runs = []; for (let s = 1; s <= SEEDS; s++) { const x = runOne(ser, fl, s);
      runs.push({ seed: s, pnlPct: x.r.pnlPct, mtmDD: x.r.maxDDPct, worstDayPct: x.r.worstDayPct, pools: x.r.pools, touched: x.r.touched, prem: x.r.prem, payout: x.r.payout, preBotProfit: x.r.preBotProfit,
        ev: x.events.map(e => [Math.round(e.t / 6e4), +e.inc.toFixed(4), +e.owe.toFixed(4), +e.proj.toFixed(4)]), cr: x.creates.map(t => Math.round(t / 6e4)) }); }
    results.push({ id: R.id, name: R.name, days, flow: fk, runs });
    console.error(R.id, fk, 'book', (runs.reduce((a, b) => a + b.pnlPct, 0) / SEEDS).toFixed(2));
  }
}
fs.writeFileSync(__dirname + '/results/tranche-events' + (process.env.LONG ? '-long' : '') + '.json', JSON.stringify(results));
