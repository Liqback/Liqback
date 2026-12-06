// Builds sim_pause.cjs from ../regime-backtest/sim.cjs: regime comes from a precomputed per-minute mode array (modes.cjs),
// and a SURGE mode keeps selling cover with wider strikes, a wider halt/pull zone, a price multiplier, smaller size and no 5m/24h.
const fs=require('fs'); let s=fs.readFileSync(__dirname+'/../regime-backtest/sim.cjs','utf8');
const rep=(a,b)=>{ if(!s.includes(a)) throw new Error('missing: '+a); s=s.split(a).join(b); };
rep("const { capitalPhi: Phi, phi, phiInv } = require('../node_modules/@pm-amm/sdk/dist/math.cjs');","const { capitalPhi: Phi, phi, phiInv } = require('../node_modules/@pm-amm/sdk/dist/math.cjs');\nlet curRegime = 'NORMAL';");
rep("let pm = pModel(S, p.K, sigEff, tau(p, i)); let m = R.markup;","let pm = pModel(S, p.K, sigEff, tau(p, i)); let m = R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1);");
rep("R.markup * pModel(S, K, sigEff, E)));","R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1) * pModel(S, K, sigEff, E)));");
rep("pModel(S, Kwant, sigEff, prod.E) * R.markup));","pModel(S, Kwant, sigEff, prod.E) * R.markup * (curRegime === 'SURGE' ? R.surge.priceMult : 1)));");
rep("    if (R.no24hWhenElevated && regime === 'ELEVATED' && prod.E === 1440) return ref('no24hElevated');\n    const distMin = R.minStrikeDist[prod.E] * (regime === 'ELEVATED' ? R.elevDistMult : 1);",
"    if (R.no24hWhenElevated && regime === 'ELEVATED' && prod.E === 1440) return ref('no24hElevated');\n    if (regime === 'SURGE' && R.surge.noProducts.includes(prod.E)) return ref('surgeProduct');\n    let distMin = R.minStrikeDist[prod.E] * (regime === 'ELEVATED' ? R.elevDistMult : 1);\n    if (regime === 'SURGE') { distMin = Math.max(distMin * R.surge.distMult, R.surge.minDist); if (prod.off < distMin) return ref('surgeStrike'); }");
rep("if (dist <= R.haltZone) return ref('haltZone');","if (dist <= (regime === 'SURGE' ? R.surge.haltZone : regime === 'ELEVATED' && R.elevHalt ? R.elevHalt : R.haltZone)) return ref('haltZone');");
rep("(regime === 'ELEVATED' ? R.elevPayoutMult : 1);","(regime === 'ELEVATED' ? R.elevPayoutMult : regime === 'SURGE' ? R.surge.sizeMult : 1);");
rep("    const crisisNow = sr > R.crisisX * sd","    const md = R.modes[i];\n    const crisisNow = false && sr > R.crisisX * sd");
rep("    if (crisisNow) { if (!crisis) crisisEpisodes++; crisis = true; calmCount = 0; }\n    else if (crisis) {","    { const was = crisis; crisis = md === 3; if (crisis && !was) crisisEpisodes++; }\n    if (false) {");
rep("    const regime = crisis ? 'CRISIS' : elevNow ? 'ELEVATED' : 'NORMAL';","    const regime = md === 3 ? 'CRISIS' : md === 2 ? 'SURGE' : md === 1 ? 'ELEVATED' : 'NORMAL'; curRegime = regime;");
rep("if (crisis) crisisMin++; else if (elevNow) elevMin++;","if (crisis) crisisMin++; else if (md === 1) elevMin++;");
rep("if (dist <= R.haltZone || crisis) { p.pulled = true; pullCount++; }","if (dist <= (regime === 'SURGE' ? R.surge.haltZone : regime === 'ELEVATED' && R.elevHalt ? R.elevHalt : R.haltZone) || crisis) { p.pulled = true; pullCount++; }");
fs.writeFileSync(__dirname+'/sim_pause.cjs',s.replace("require('../node_modules/","require('../regime-backtest/../node_modules/")); console.log('ok');
