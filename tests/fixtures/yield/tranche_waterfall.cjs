// Safe/Boost waterfall over the per-pool events from tranche.cjs. Written Dec 5 2026 for YIELD_SPEC.md.
// Rule (same as YIELD_SPEC.md §2): daily epoch; Safe is paid first a coupon = kappa x its pro-rata share of gross LP income;
// Boost gets the rest and pays all claims (its surplus first repays any Safe impairment); a Boost shortfall hits reserve -> Boost -> Safe. Exposure is scaled down when
// Boost < bMin of the book (keeper refuses new pools beyond Boost/bMin). Profits are swept, not redeployed (as in the engine).
const fs = require('fs');
const DAY_MIN = 1440, RENT = 2.2;
function waterfall(run, P) {
  const C0 = P.book || 1000, X = C0 / 1000; // engine % results scale with book size; pool rent does not
  let S = C0 * (1 - P.b), J = C0 * P.b, R = 0, Sdebt = 0; const S0 = S, J0 = J;
  let sPeak = S, jPeak = J, sDD = 0, jDD = 0, sLossDays = 0, subsidy = 0, rentPaid = 0, minK = 1, couponTot = 0;
  const days = new Map(); const get = (d) => { let x = days.get(d); if (!x) days.set(d, x = { inc: 0, owe: 0, proj: 0, rent: 0 }); return x; };
  for (const [m, inc, owe, proj] of run.ev) { const x = get(Math.floor(m / DAY_MIN)); x.inc += inc * X; x.owe += owe * X; x.proj += proj * X; }
  for (const m of run.cr) get(Math.floor(m / DAY_MIN)).rent += RENT;
  for (const d of [...days.keys()].sort((a, b) => a - b)) {
    const x = days.get(d);
    // capacity rule: the keeper only deploys up to Boost / bMin (and never more than the book)
    const k = Math.max(0, Math.min(1, (J / P.bMin) / C0, (S + J) / C0)); minK = Math.min(minK, k);
    const inc = x.inc * k, owe = x.owe * k, proj = x.proj * k, rent = x.rent * k; rentPaid += rent;
    // pool rent: the project's 20% creator-fee share pays it first; the rest is a book expense ('lp') or a project subsidy ('project'); 'none' = gross view
    let rentLP = 0;
    if (P.rent !== 'none') { const fromProj = Math.min(proj, rent); const rest = rent - fromProj; if (P.rent === 'lp') rentLP = rest; else subsidy += rest; if (P.reserve) R += proj - fromProj; }
    else if (P.reserve) R += proj;
    // income waterfall: Safe is paid FIRST a coupon = kappa x its pro-rata share of gross LP income (premium kept + LP fee share);
    // Boost gets everything else and pays every claim (and the book's rent share). Boost's surplus first repays any Safe impairment.
    const wS = Math.max(0, Math.min(S, S0)), wJ = Math.max(0, Math.min(J, J0)), tot = wS + wJ;
    const coupon = tot > 0 ? P.kappa * inc * wS / tot : 0; couponTot += coupon;
    S += coupon; let jNet = inc - coupon - owe - rentLP;
    if (jNet > 0 && Sdebt > 0) { const rep = Math.min(Sdebt, jNet); jNet -= rep; S += rep; Sdebt -= rep; }
    if (jNet >= 0) J += jNet;
    else { let loss = -jNet; const r = Math.min(R, loss); R -= r; loss -= r; const j = Math.min(J, loss); J -= j; loss -= j;
      if (loss > 1e-9) { S -= loss; Sdebt += loss; sLossDays++; } }
    sPeak = Math.max(sPeak, S); jPeak = Math.max(jPeak, J); sDD = Math.max(sDD, sPeak > 0 ? (sPeak - S) / sPeak : 0); jDD = Math.max(jDD, jPeak > 0 ? (jPeak - J) / jPeak : 0);
  }
  return { safe: S0 > 0 ? (S / S0 - 1) * 100 : 0, boost: (J / J0 - 1) * 100, book: ((S + J) / C0 - 1) * 100, sDD: sDD * 100, jDD: jDD * 100, sLossDays, subsidyPct: subsidy / C0 * 100, rentPct: rentPaid / C0 * 100, reserve: R, minK };
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length; const f = (x) => (x >= 0 ? '+' : '') + x.toFixed(1);
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const out = []; const p = (s) => out.push(s);
const REC = JSON.parse(process.env.REC || '{"b":0.3333333333,"bMin":0.25,"kappa":0.4,"reserve":true}');
const VIEWS = [ { label: 'gross of pool rent, $1,000 book (comparable to adversarial.md)', book: 1000, rent: 'none' },
                { label: "$5,000 book, pool rent charged to the book after the project fee share pays what it can", book: 5000, rent: "lp" },
                { label: "$20,000 book, pool rent charged to the book after the project fee share pays what it can", book: 20000, rent: "lp" } ];
const designs = []; for (const b of [0.2, 0.25, 1 / 3, 0.4]) for (const kappa of [0.4, 0.5, 0.6, 0.75]) designs.push({ b, bMin: b * 0.75, kappa, reserve: true });
const SINGLE = { b: 1, bMin: 0.01, kappa: 0, reserve: false };
const dname = (P) => P.b === 1 ? 'single pool (today)' : `Boost ${(P.b * 100).toFixed(0)}% / Safe coupon ${(P.kappa * 100).toFixed(0)}%`;
const summary = {};
for (const file of ['tranche-events.json', 'tranche-events-long.json']) {
  if (!fs.existsSync('results/' + file)) continue; const RS = JSON.parse(fs.readFileSync('results/' + file)); const long = file.includes('long');
  p(`\n# ${long ? 'LONG RUNS' : 'REGIME WINDOWS'} — FIX_ALL rules, ${RS[0].runs.length} demand seeds per row, real Binance SOL 1m candles, assumed demand`);
  for (const V of VIEWS) {
    const R = { ...REC, book: V.book, rent: V.rent }, ONE = { ...SINGLE, book: V.book, rent: V.rent };
    p(`\n## Recommended split (Boost ${(REC.b * 100).toFixed(0)}% of book, floor ${(REC.bMin * 100).toFixed(0)}%, Safe coupon ${REC.kappa * 100}% of its pro-rata gross income) — ${V.label}`);
    p('Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).');
    p('| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |');
    p('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of RS) { const ann = 365 / r.days; const w = r.runs.map(x => waterfall(x, R)); const o = r.runs.map(x => waterfall(x, ONE).book);
      const s = w.map(x => x.safe), j = w.map(x => x.boost);
      const row = { name: r.name, days: r.days, single: [mean(o), Math.min(...o)], safe: [mean(s), Math.min(...s)], boost: [mean(j), Math.min(...j)], safeAnn: mean(s) * ann, boostAnn: mean(j) * ann, sDD: Math.max(...w.map(x => x.sDD)), jDD: Math.max(...w.map(x => x.jDD)) };
      summary[`${V.book}|${V.rent}|${r.id}|${r.flow}`] = row;
      const rentLP = V.rent === 'lp' ? mean(w.map(x => x.rentPct)) - 0 : 0;
      p(`| ${r.name} | ${r.days.toFixed(0)} | ${r.flow} | ${f(row.single[0])} (${f(row.single[1])}) | ${f(row.safe[0])} (${f(row.safe[1])}) | ${f(row.safeAnn)}% | ${row.sDD.toFixed(1)}% | ${f(row.boost[0])} (${f(row.boost[1])}) | ${f(row.boostAnn)}% | ${row.jDD.toFixed(1)}% | ${Math.max(...w.map(x => x.sLossDays))} | ${V.rent === 'lp' ? rentLP.toFixed(1) + '%' : '—'} |`); }
    p(`\n### Design sweep — ${V.label}: worst / median over every ${long ? 'long run' : 'regime'} x flow x seed`);
    p('| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |'); p('|---|---|---|---|---|---|---|---|---|');
    for (const P0 of [...designs, SINGLE]) { const P = { ...P0, book: V.book, rent: V.rent }; const sv = [], jv = []; let sdd = 0;
      for (const r of RS) for (const x of r.runs) { const w = waterfall(x, P); sv.push(P.b === 1 ? w.book : w.safe); jv.push(w.boost); sdd = Math.max(sdd, P.b === 1 ? 0 : w.sDD); }
      p(`| ${dname(P)} | ${f(Math.min(...sv))} | ${P.b === 1 ? 'n/a' : sdd.toFixed(1) + '%'} | ${sv.filter(v => v < 0).length}/${sv.length} | ${f(med(sv))} | ${P.b === 1 ? '—' : f(Math.min(...jv))} | ${P.b === 1 ? '—' : f(med(jv))} | ${P.b === 1 ? '—' : jv.filter(v => v <= -99).length + '/' + jv.length} | ${P.b === 1 ? '—' : f(med(jv) - med(sv))} |`); }
  }
}
fs.writeFileSync('results/tranche.md', out.join('\n') + '\n'); fs.writeFileSync('results/tranche-summary.json', JSON.stringify(summary, null, 1)); console.log(out.join('\n'));
