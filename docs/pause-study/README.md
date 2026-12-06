# Pause study (Grok Bot, Dec 6 2026) — reproduces PAUSE_REDUCTION_SPEC.md
Data: Binance spot 1m klines. data.binance.vision monthly zips (sha256 verified, data/checks.txt) for BTC/ETH Dec 2025–Oct 2026,
SOL from ../regime-backtest/data, crash months 2022-11 and 2024-08 symlinked; Nov 1–Dec 6 13:25 UTC 2026 from data-api.binance.vision (data/fetch_dec.cjs).
  node calib.cjs / calib2.cjs     # sigma quantiles and base-sigma calibration (results-calib*.json)
  SETS=current,calOnly,P3e node run_modes.cjs   # pause % per asset/period (results-modes.json/.tsv)
  node mksim.cjs                  # builds sim_pause.cjs from ../regime-backtest/sim.cjs (REC engine + modes + SURGE)
  SETS=current,P3e OUT=x.json node lpgrid.cjs   # LP solvency grid (5 periods x 3 assets x 2 tiers x 7 flows x 4 seeds)
Files: modes.cjs (keeper state machine), rules.cjs (rule sets), load.cjs.
