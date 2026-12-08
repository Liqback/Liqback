
# Safe and Boost tranches over regime windows: 6 demand seeds per row, real Binance SOL 1m candles, assumed demand

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — gross of pool rent, $1,000 book (comparable to adversarial.md)
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FTX crash Nov 2022 | 9 | honest | -0.3 (-6.4) | +1.8 (+1.3) | +74.7% | 0.0% | -4.5 (-21.7) | -183.1% | 22.3% | 0 | — |
| FTX crash Nov 2022 | 9 | bots (preBot1m+sniper) | -8.7 (-22.5) | +10.2 (+1.3) | +414.5% | 0.0% | -45.7 (-100.0) | -1854.4% | 100.0% | 1 | — |
| FTX crash Nov 2022 | 9 | bots + 2m oracle lag | -12.9 (-22.5) | +14.6 (+1.3) | +593.8% | 0.0% | -67.1 (-100.0) | -2721.7% | 100.0% | 1 | — |
| Aug 5 2024 flash crash | 10 | honest | -1.9 (-15.1) | +3.6 (+2.7) | +133.0% | 0.0% | -13.0 (-50.8) | -476.3% | 54.4% | 0 | — |
| Aug 5 2024 flash crash | 10 | bots (preBot1m+sniper) | -5.9 (-28.1) | +3.9 (+2.7) | +141.5% | 0.0% | -26.6 (-100.0) | -972.7% | 100.0% | 1 | — |
| Aug 5 2024 flash crash | 10 | bots + 2m oracle lag | -12.0 (-28.3) | +6.7 (+2.7) | +244.1% | 0.0% | -52.7 (-100.0) | -1922.8% | 100.0% | 1 | — |
| Jan 2025 ATH pump | 16 | honest | +8.1 (+4.7) | +6.6 (+4.8) | +150.7% | 0.0% | +11.3 (+0.3) | +257.5% | 21.3% | 0 | — |
| Jan 2025 ATH pump | 16 | bots (preBot1m+sniper) | +8.1 (+4.7) | +6.6 (+4.8) | +150.7% | 0.0% | +11.3 (+0.3) | +257.5% | 21.3% | 0 | — |
| Jan 2025 ATH pump | 16 | bots + 2m oracle lag | +3.7 (-13.4) | +12.0 (+6.2) | +272.7% | 0.0% | -12.2 (-85.0) | -278.4% | 87.4% | 0 | — |
| Nov 2024 bull run | 30 | honest | +24.8 (+15.3) | +13.8 (+12.0) | +167.9% | 0.0% | +47.0 (+18.5) | +572.2% | 15.8% | 0 | — |
| Nov 2024 bull run | 30 | bots (preBot1m+sniper) | +21.0 (+6.2) | +14.9 (+12.0) | +181.7% | 0.0% | +32.8 (-25.2) | +399.1% | 59.2% | 0 | — |
| Nov 2024 bull run | 30 | bots + 2m oracle lag | +21.0 (+6.0) | +14.9 (+12.0) | +181.8% | 0.0% | +32.6 (-26.2) | +397.1% | 59.7% | 0 | — |
| Oct 2023 bull grind (+80%) | 31 | honest | +18.1 (+8.8) | +14.7 (+13.3) | +173.1% | 0.0% | +25.2 (-3.4) | +296.8% | 43.1% | 0 | — |
| Oct 2023 bull grind (+80%) | 31 | bots (preBot1m+sniper) | -12.8 (-24.3) | +25.7 (+10.2) | +302.3% | 2.7% | -84.7 (-100.0) | -997.4% | 100.0% | 1 | — |
| Oct 2023 bull grind (+80%) | 31 | bots + 2m oracle lag | -18.6 (-36.9) | +24.4 (+9.8) | +286.8% | 3.1% | -97.2 (-100.0) | -1144.8% | 100.0% | 1 | — |
| Jun 2025 sideways | 30 | honest | +28.9 (+20.7) | +17.9 (+17.3) | +218.4% | 0.0% | +50.9 (+27.2) | +619.0% | 22.6% | 0 | — |
| Jun 2025 sideways | 30 | bots (preBot1m+sniper) | +25.0 (+13.4) | +21.0 (+17.3) | +255.1% | 0.0% | +33.5 (-6.3) | +407.1% | 43.0% | 0 | — |
| Jun 2025 sideways | 30 | bots + 2m oracle lag | +11.7 (-7.9) | +28.4 (+17.3) | +345.7% | 0.0% | -29.2 (-88.5) | -355.6% | 92.3% | 0 | — |
| Jan 2026 bear grind | 31 | honest | +38.7 (+31.7) | +20.3 (+18.0) | +239.4% | 0.0% | +75.7 (+55.4) | +891.8% | 13.7% | 0 | — |
| Jan 2026 bear grind | 31 | bots (preBot1m+sniper) | +30.0 (+12.9) | +28.0 (+21.3) | +330.2% | 0.0% | +33.4 (-46.2) | +393.0% | 68.6% | 0 | — |
| Jan 2026 bear grind | 31 | bots + 2m oracle lag | +29.9 (+12.8) | +28.1 (+21.3) | +330.4% | 0.0% | +33.2 (-46.3) | +391.0% | 68.7% | 0 | — |
| Feb 2025 bear selloff (-36%) | 28 | honest | +20.3 (+17.5) | +12.8 (+9.6) | +166.8% | 0.0% | +35.3 (+27.3) | +460.6% | 19.3% | 0 | — |
| Feb 2025 bear selloff (-36%) | 28 | bots (preBot1m+sniper) | +13.5 (-1.2) | +19.9 (+10.0) | +259.2% | 0.0% | -0.2 (-72.6) | -2.8% | 80.8% | 0 | — |
| Feb 2025 bear selloff (-36%) | 28 | bots + 2m oracle lag | +11.9 (-1.2) | +21.3 (+10.0) | +278.1% | 0.0% | -7.9 (-72.7) | -102.6% | 80.8% | 0 | — |
| Last 30 days (to Dec 5 2026) | 30 | honest | +24.8 (+20.0) | +16.1 (+14.3) | +195.6% | 0.0% | +42.5 (+29.4) | +517.1% | 24.9% | 0 | — |
| Last 30 days (to Dec 5 2026) | 30 | bots (preBot1m+sniper) | +17.4 (-0.1) | +25.3 (+16.6) | +307.4% | 0.0% | +1.3 (-82.2) | +16.4% | 88.5% | 0 | — |
| Last 30 days (to Dec 5 2026) | 30 | bots + 2m oracle lag | +8.8 (-1.0) | +33.2 (+27.1) | +404.1% | 0.0% | -45.7 (-90.3) | -556.2% | 91.6% | 0 | — |

### Design sweep — gross of pool rent, $1,000 book (comparable to adversarial.md): worst / median over every regime x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | -13.1 | 13.5% | 5/162 | +14.0 | -100.0 | +8.6 | 33/162 | -5.4 |
| Boost 20% / Safe coupon 50% | -13.1 | 13.6% | 5/162 | +17.3 | -100.0 | -1.1 | 35/162 | -18.4 |
| Boost 20% / Safe coupon 60% | -13.1 | 13.7% | 5/162 | +19.2 | -100.0 | -9.3 | 42/162 | -28.5 |
| Boost 20% / Safe coupon 75% | -13.1 | 13.9% | 5/162 | +23.3 | -100.0 | -31.1 | 51/162 | -54.4 |
| Boost 25% / Safe coupon 40% | -7.3 | 7.8% | 2/162 | +15.4 | -100.0 | +7.7 | 26/162 | -7.7 |
| Boost 25% / Safe coupon 50% | -7.3 | 7.9% | 2/162 | +18.3 | -100.0 | +2.4 | 32/162 | -15.9 |
| Boost 25% / Safe coupon 60% | -7.3 | 8.0% | 2/162 | +21.0 | -100.0 | -4.8 | 33/162 | -25.9 |
| Boost 25% / Safe coupon 75% | -7.3 | 8.2% | 2/162 | +25.7 | -100.0 | -17.9 | 43/162 | -43.6 |
| Boost 33% / Safe coupon 40% | +1.3 | 3.1% | 0/162 | +15.8 | -100.0 | +7.3 | 11/162 | -8.5 |
| Boost 33% / Safe coupon 50% | +1.6 | 2.5% | 0/162 | +19.4 | -100.0 | +4.8 | 11/162 | -14.6 |
| Boost 33% / Safe coupon 60% | +1.9 | 2.1% | 0/162 | +23.2 | -100.0 | -0.7 | 23/162 | -23.9 |
| Boost 33% / Safe coupon 75% | +2.4 | 1.5% | 0/162 | +29.0 | -100.0 | -7.0 | 29/162 | -36.0 |
| Boost 40% / Safe coupon 40% | +1.3 | 0.0% | 0/162 | +16.6 | -100.0 | +6.9 | 6/162 | -9.7 |
| Boost 40% / Safe coupon 50% | +1.6 | 0.0% | 0/162 | +20.6 | -100.0 | +4.8 | 9/162 | -15.8 |
| Boost 40% / Safe coupon 60% | +1.9 | 0.0% | 0/162 | +24.4 | -100.0 | +3.2 | 11/162 | -21.1 |
| Boost 40% / Safe coupon 75% | +2.4 | 0.0% | 0/162 | +29.5 | -100.0 | -3.0 | 11/162 | -32.5 |
| single pool (today) | -36.9 | n/a | 47/162 | +12.8 | — | — | — | — |

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — $5,000 book, pool rent charged to the book after the project fee share pays what it can
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FTX crash Nov 2022 | 9 | honest | -2.1 (-8.2) | +1.8 (+1.3) | +74.9% | 0.0% | -10.0 (-27.2) | -407.0% | 27.3% | 0 | 1.9% |
| FTX crash Nov 2022 | 9 | bots (preBot1m+sniper) | -10.4 (-24.0) | +10.0 (+1.3) | +403.7% | 0.0% | -49.8 (-100.0) | -2020.9% | 100.0% | 1 | 1.6% |
| FTX crash Nov 2022 | 9 | bots + 2m oracle lag | -14.5 (-24.0) | +14.3 (+1.3) | +581.9% | 0.0% | -70.6 (-100.0) | -2864.7% | 100.0% | 1 | 1.5% |
| Aug 5 2024 flash crash | 10 | honest | -4.1 (-16.4) | +3.6 (+2.6) | +132.8% | 0.0% | -19.4 (-53.8) | -708.1% | 56.2% | 0 | 2.1% |
| Aug 5 2024 flash crash | 10 | bots (preBot1m+sniper) | -7.9 (-29.7) | +3.6 (+2.6) | +130.0% | 0.0% | -31.7 (-100.0) | -1156.4% | 100.0% | 1 | 1.9% |
| Aug 5 2024 flash crash | 10 | bots + 2m oracle lag | -13.8 (-29.9) | +6.3 (+2.5) | +231.1% | 0.0% | -57.1 (-100.0) | -2083.0% | 100.0% | 1 | 1.7% |
| Jan 2025 ATH pump | 16 | honest | +4.8 (+1.1) | +6.6 (+4.9) | +151.3% | 0.0% | +1.1 (-10.7) | +26.2% | 25.3% | 0 | 3.4% |
| Jan 2025 ATH pump | 16 | bots (preBot1m+sniper) | +4.8 (+1.1) | +6.6 (+4.9) | +151.3% | 0.0% | +1.1 (-10.7) | +26.2% | 25.3% | 0 | 3.4% |
| Jan 2025 ATH pump | 16 | bots + 2m oracle lag | +0.4 (-16.0) | +11.9 (+6.2) | +271.3% | 0.0% | -21.7 (-89.4) | -494.1% | 90.8% | 0 | 3.1% |
| Nov 2024 bull run | 30 | honest | +18.8 (+9.3) | +13.8 (+12.0) | +168.1% | 0.0% | +28.7 (+0.0) | +349.1% | 20.9% | 0 | 6.1% |
| Nov 2024 bull run | 30 | bots (preBot1m+sniper) | +14.9 (-0.4) | +14.8 (+12.0) | +180.3% | 0.0% | +13.9 (-47.8) | +169.3% | 66.2% | 0 | 6.0% |
| Nov 2024 bull run | 30 | bots + 2m oracle lag | +14.9 (-0.7) | +14.8 (+12.0) | +180.4% | 0.0% | +13.8 (-48.7) | +167.5% | 66.8% | 0 | 6.0% |
| Oct 2023 bull grind (+80%) | 31 | honest | +11.4 (+1.5) | +14.7 (+13.3) | +173.4% | 0.0% | +4.5 (-26.9) | +52.7% | 50.6% | 0 | 6.7% |
| Oct 2023 bull grind (+80%) | 31 | bots (preBot1m+sniper) | -18.4 (-28.7) | +23.3 (+10.0) | +274.8% | 2.5% | -89.4 (-100.0) | -1052.9% | 100.0% | 1 | 4.1% |
| Oct 2023 bull grind (+80%) | 31 | bots + 2m oracle lag | -23.7 (-40.3) | +21.9 (+9.7) | +258.1% | 2.8% | -98.4 (-100.0) | -1158.2% | 100.0% | 1 | 3.2% |
| Jun 2025 sideways | 30 | honest | +22.6 (+14.5) | +18.0 (+17.3) | +218.5% | 0.0% | +31.9 (+8.3) | +388.0% | 27.9% | 0 | 6.4% |
| Jun 2025 sideways | 30 | bots (preBot1m+sniper) | +18.8 (+7.2) | +20.9 (+17.3) | +254.9% | 0.0% | +14.0 (-27.5) | +170.7% | 50.3% | 0 | 6.3% |
| Jun 2025 sideways | 30 | bots + 2m oracle lag | +5.5 (-13.8) | +27.3 (+17.3) | +332.4% | 0.0% | -44.1 (-91.9) | -536.3% | 94.3% | 0 | 5.1% |
| Jan 2026 bear grind | 31 | honest | +32.1 (+25.4) | +20.3 (+18.0) | +239.4% | 0.0% | +55.6 (+36.3) | +654.5% | 16.0% | 0 | 6.7% |
| Jan 2026 bear grind | 31 | bots (preBot1m+sniper) | +23.4 (+6.7) | +28.0 (+21.3) | +330.2% | 0.0% | +12.7 (-68.0) | +150.1% | 79.4% | 0 | 6.7% |
| Jan 2026 bear grind | 31 | bots + 2m oracle lag | +23.3 (+6.7) | +28.1 (+21.3) | +330.4% | 0.0% | +12.6 (-68.1) | +148.0% | 79.5% | 0 | 6.7% |
| Feb 2025 bear selloff (-36%) | 28 | honest | +14.3 (+11.1) | +12.8 (+9.6) | +167.1% | 0.0% | +17.3 (+7.8) | +225.1% | 20.8% | 0 | 6.0% |
| Feb 2025 bear selloff (-36%) | 28 | bots (preBot1m+sniper) | +7.6 (-6.8) | +19.8 (+10.0) | +258.6% | 0.0% | -18.4 (-90.2) | -240.1% | 92.6% | 0 | 5.9% |
| Feb 2025 bear selloff (-36%) | 28 | bots + 2m oracle lag | +6.0 (-6.9) | +21.1 (+10.0) | +275.3% | 0.0% | -25.0 (-90.2) | -325.3% | 92.6% | 0 | 5.9% |
| Last 30 days (to Dec 5 2026) | 30 | honest | +18.6 (+14.3) | +16.1 (+14.3) | +196.1% | 0.0% | +23.4 (+11.8) | +285.3% | 27.0% | 0 | 6.3% |
| Last 30 days (to Dec 5 2026) | 30 | bots (preBot1m+sniper) | +11.1 (-6.0) | +24.8 (+16.6) | +302.3% | 0.0% | -16.3 (-90.8) | -197.9% | 93.6% | 0 | 6.1% |
| Last 30 days (to Dec 5 2026) | 30 | bots + 2m oracle lag | +2.5 (-7.8) | +31.7 (+27.2) | +385.2% | 0.0% | -58.7 (-93.6) | -713.9% | 94.3% | 0 | 5.2% |

### Design sweep — $5,000 book, pool rent charged to the book after the project fee share pays what it can: worst / median over every regime x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | -14.6 | 15.1% | 5/162 | +13.6 | -100.0 | -9.5 | 35/162 | -23.2 |
| Boost 20% / Safe coupon 50% | -14.6 | 15.2% | 5/162 | +16.0 | -100.0 | -21.2 | 42/162 | -37.2 |
| Boost 20% / Safe coupon 60% | -14.6 | 15.3% | 5/162 | +18.5 | -100.0 | -37.3 | 47/162 | -55.9 |
| Boost 20% / Safe coupon 75% | -14.6 | 15.4% | 5/162 | +22.5 | -100.0 | -54.6 | 52/162 | -77.1 |
| Boost 25% / Safe coupon 40% | -8.9 | 9.4% | 3/162 | +14.8 | -100.0 | -4.5 | 29/162 | -19.3 |
| Boost 25% / Safe coupon 50% | -8.9 | 9.5% | 3/162 | +17.6 | -100.0 | -14.3 | 33/162 | -31.9 |
| Boost 25% / Safe coupon 60% | -8.9 | 9.6% | 2/162 | +20.6 | -100.0 | -22.9 | 41/162 | -43.5 |
| Boost 25% / Safe coupon 75% | -8.9 | 9.8% | 2/162 | +24.5 | -100.0 | -39.9 | 45/162 | -64.4 |
| Boost 33% / Safe coupon 40% | +1.3 | 2.8% | 0/162 | +15.7 | -100.0 | -1.0 | 11/162 | -16.7 |
| Boost 33% / Safe coupon 50% | +1.6 | 2.3% | 0/162 | +19.6 | -100.0 | -7.2 | 17/162 | -26.8 |
| Boost 33% / Safe coupon 60% | +1.9 | 1.9% | 0/162 | +23.2 | -100.0 | -12.7 | 28/162 | -35.9 |
| Boost 33% / Safe coupon 75% | +2.4 | 1.3% | 0/162 | +28.5 | -100.0 | -23.3 | 29/162 | -51.8 |
| Boost 40% / Safe coupon 40% | +1.3 | 0.0% | 0/162 | +16.5 | -100.0 | +0.6 | 8/162 | -16.0 |
| Boost 40% / Safe coupon 50% | +1.6 | 0.0% | 0/162 | +20.5 | -100.0 | -2.8 | 11/162 | -23.2 |
| Boost 40% / Safe coupon 60% | +1.9 | 0.0% | 0/162 | +23.9 | -100.0 | -6.7 | 11/162 | -30.6 |
| Boost 40% / Safe coupon 75% | +2.4 | 0.0% | 0/162 | +29.6 | -100.0 | -14.2 | 22/162 | -43.7 |
| single pool (today) | -40.3 | n/a | 52/162 | +7.2 | — | — | — | — |

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — $20,000 book, pool rent charged to the book after the project fee share pays what it can
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FTX crash Nov 2022 | 9 | honest | -0.7 (-6.9) | +1.8 (+1.3) | +74.7% | 0.0% | -5.9 (-23.1) | -238.9% | 23.5% | 0 | 0.5% |
| FTX crash Nov 2022 | 9 | bots (preBot1m+sniper) | -9.1 (-22.9) | +10.2 (+1.3) | +411.8% | 0.0% | -46.8 (-100.0) | -1896.5% | 100.0% | 1 | 0.4% |
| FTX crash Nov 2022 | 9 | bots + 2m oracle lag | -13.2 (-22.9) | +14.6 (+1.3) | +591.0% | 0.0% | -68.0 (-100.0) | -2758.2% | 100.0% | 1 | 0.4% |
| Aug 5 2024 flash crash | 10 | honest | -2.4 (-15.4) | +3.6 (+2.6) | +133.0% | 0.0% | -14.6 (-51.6) | -533.6% | 54.8% | 0 | 0.5% |
| Aug 5 2024 flash crash | 10 | bots (preBot1m+sniper) | -6.4 (-28.4) | +3.8 (+2.6) | +138.6% | 0.0% | -27.9 (-100.0) | -1018.0% | 100.0% | 1 | 0.5% |
| Aug 5 2024 flash crash | 10 | bots + 2m oracle lag | -12.4 (-28.6) | +6.6 (+2.6) | +241.0% | 0.0% | -53.8 (-100.0) | -1963.8% | 100.0% | 1 | 0.4% |
| Jan 2025 ATH pump | 16 | honest | +7.3 (+3.8) | +6.6 (+4.8) | +150.8% | 0.0% | +8.8 (-2.4) | +200.2% | 22.3% | 0 | 0.8% |
| Jan 2025 ATH pump | 16 | bots (preBot1m+sniper) | +7.3 (+3.8) | +6.6 (+4.8) | +150.8% | 0.0% | +8.8 (-2.4) | +200.2% | 22.3% | 0 | 0.8% |
| Jan 2025 ATH pump | 16 | bots + 2m oracle lag | +2.9 (-14.0) | +11.9 (+6.2) | +272.3% | 0.0% | -14.6 (-86.1) | -332.5% | 88.3% | 0 | 0.8% |
| Nov 2024 bull run | 30 | honest | +23.4 (+13.8) | +13.8 (+12.0) | +167.9% | 0.0% | +42.5 (+13.9) | +517.2% | 16.3% | 0 | 1.5% |
| Nov 2024 bull run | 30 | bots (preBot1m+sniper) | +19.6 (+4.7) | +14.9 (+12.0) | +181.3% | 0.0% | +28.1 (-31.1) | +341.8% | 60.8% | 0 | 1.5% |
| Nov 2024 bull run | 30 | bots + 2m oracle lag | +19.5 (+4.5) | +14.9 (+12.0) | +181.4% | 0.0% | +27.9 (-32.1) | +339.9% | 61.3% | 0 | 1.5% |
| Oct 2023 bull grind (+80%) | 31 | honest | +16.5 (+7.0) | +14.7 (+13.3) | +173.4% | 0.0% | +20.1 (-8.9) | +236.7% | 44.9% | 0 | 1.7% |
| Oct 2023 bull grind (+80%) | 31 | bots (preBot1m+sniper) | -14.1 (-25.3) | +25.1 (+10.1) | +295.0% | 2.7% | -86.0 (-100.0) | -1012.4% | 100.0% | 1 | 1.1% |
| Oct 2023 bull grind (+80%) | 31 | bots + 2m oracle lag | -19.8 (-37.7) | +23.7 (+9.7) | +279.2% | 3.0% | -97.6 (-100.0) | -1148.8% | 100.0% | 1 | 0.9% |
| Jun 2025 sideways | 30 | honest | +27.4 (+19.2) | +17.9 (+17.3) | +218.4% | 0.0% | +46.2 (+22.5) | +562.0% | 23.7% | 0 | 1.6% |
| Jun 2025 sideways | 30 | bots (preBot1m+sniper) | +23.6 (+12.0) | +21.0 (+17.3) | +255.2% | 0.0% | +28.7 (-11.3) | +349.3% | 44.7% | 0 | 1.6% |
| Jun 2025 sideways | 30 | bots + 2m oracle lag | +10.2 (-9.2) | +28.1 (+17.3) | +342.4% | 0.0% | -32.9 (-89.5) | -400.2% | 92.8% | 0 | 1.3% |
| Jan 2026 bear grind | 31 | honest | +37.1 (+30.2) | +20.3 (+18.0) | +239.4% | 0.0% | +70.7 (+50.6) | +832.7% | 14.4% | 0 | 1.7% |
| Jan 2026 bear grind | 31 | bots (preBot1m+sniper) | +28.4 (+11.4) | +28.0 (+21.3) | +330.0% | 0.0% | +28.3 (-51.4) | +332.8% | 71.0% | 0 | 1.7% |
| Jan 2026 bear grind | 31 | bots + 2m oracle lag | +28.4 (+11.4) | +28.0 (+21.3) | +330.2% | 0.0% | +28.1 (-51.5) | +330.8% | 71.1% | 0 | 1.7% |
| Feb 2025 bear selloff (-36%) | 28 | honest | +18.8 (+16.0) | +12.8 (+9.6) | +166.8% | 0.0% | +30.9 (+22.4) | +402.2% | 19.7% | 0 | 1.5% |
| Feb 2025 bear selloff (-36%) | 28 | bots (preBot1m+sniper) | +12.1 (-2.5) | +19.9 (+10.0) | +259.1% | 0.0% | -4.8 (-77.1) | -62.0% | 83.6% | 0 | 1.5% |
| Feb 2025 bear selloff (-36%) | 28 | bots + 2m oracle lag | +10.5 (-2.5) | +21.3 (+10.0) | +278.1% | 0.0% | -12.4 (-77.1) | -161.5% | 83.6% | 0 | 1.5% |
| Last 30 days (to Dec 5 2026) | 30 | honest | +23.3 (+18.6) | +16.1 (+14.3) | +195.7% | 0.0% | +37.8 (+25.0) | +459.5% | 25.5% | 0 | 1.6% |
| Last 30 days (to Dec 5 2026) | 30 | bots (preBot1m+sniper) | +15.9 (-1.5) | +25.2 (+16.6) | +306.1% | 0.0% | -3.0 (-84.5) | -37.1% | 89.8% | 0 | 1.5% |
| Last 30 days (to Dec 5 2026) | 30 | bots + 2m oracle lag | +7.3 (-2.6) | +32.8 (+27.1) | +399.2% | 0.0% | -49.0 (-91.3) | -596.8% | 92.3% | 0 | 1.3% |

### Design sweep — $20,000 book, pool rent charged to the book after the project fee share pays what it can: worst / median over every regime x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | -13.4 | 13.9% | 5/162 | +14.0 | -100.0 | +5.2 | 33/162 | -8.8 |
| Boost 20% / Safe coupon 50% | -13.4 | 14.0% | 5/162 | +17.0 | -100.0 | -4.7 | 37/162 | -21.7 |
| Boost 20% / Safe coupon 60% | -13.4 | 14.1% | 5/162 | +19.2 | -100.0 | -14.9 | 43/162 | -34.1 |
| Boost 20% / Safe coupon 75% | -13.4 | 14.3% | 5/162 | +22.5 | -100.0 | -37.0 | 51/162 | -59.5 |
| Boost 25% / Safe coupon 40% | -7.7 | 8.2% | 3/162 | +15.4 | -100.0 | +5.1 | 26/162 | -10.3 |
| Boost 25% / Safe coupon 50% | -7.7 | 8.3% | 3/162 | +18.0 | -100.0 | -1.7 | 33/162 | -19.6 |
| Boost 25% / Safe coupon 60% | -7.7 | 8.4% | 3/162 | +20.9 | -100.0 | -7.5 | 33/162 | -28.4 |
| Boost 25% / Safe coupon 75% | -7.7 | 8.6% | 2/162 | +25.1 | -100.0 | -25.0 | 43/162 | -50.2 |
| Boost 33% / Safe coupon 40% | +1.3 | 3.0% | 0/162 | +15.8 | -100.0 | +5.3 | 11/162 | -10.5 |
| Boost 33% / Safe coupon 50% | +1.6 | 2.5% | 0/162 | +19.4 | -100.0 | +2.6 | 11/162 | -16.7 |
| Boost 33% / Safe coupon 60% | +1.9 | 2.1% | 0/162 | +23.3 | -100.0 | -2.8 | 23/162 | -26.2 |
| Boost 33% / Safe coupon 75% | +2.4 | 1.5% | 0/162 | +29.0 | -100.0 | -11.2 | 29/162 | -40.2 |
| Boost 40% / Safe coupon 40% | +1.3 | 0.0% | 0/162 | +16.6 | -100.0 | +5.1 | 7/162 | -11.5 |
| Boost 40% / Safe coupon 50% | +1.6 | 0.0% | 0/162 | +20.6 | -100.0 | +3.2 | 9/162 | -17.4 |
| Boost 40% / Safe coupon 60% | +1.9 | 0.0% | 0/162 | +24.1 | -100.0 | -0.1 | 11/162 | -24.1 |
| Boost 40% / Safe coupon 75% | +2.4 | 0.0% | 0/162 | +29.5 | -100.0 | -4.7 | 16/162 | -34.2 |
| single pool (today) | -37.7 | n/a | 47/162 | +11.4 | — | — | — | — |

# Safe and Boost tranches over long runs: 4 demand seeds per row, real Binance SOL 1m candles, assumed demand

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — gross of pool rent, $1,000 book (comparable to adversarial.md)
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Full 2025 | 365 | medium 6/h, honest | +319.7 (+285.1) | +201.0 (+184.7) | +201.0% | 0.0% | +559.9 (+488.6) | +559.9% | 33.6% | 0 | — |
| Full 2025 | 365 | medium 6/h, bots | +248.5 (+206.6) | +105.0 (+23.3) | +105.0% | 0.0% | -3.5 (-100.0) | -3.5% | 100.0% | 1 | — |
| Full 2025 | 365 | launch ~5 covers/day, honest | +53.8 (+42.7) | +39.4 (+37.9) | +39.4% | 0.0% | +83.1 (+46.9) | +83.1% | 18.9% | 0 | — |
| Full 2025 | 365 | launch ~5 covers/day, bots | -20.6 (-38.5) | +37.5 (+23.6) | +37.5% | 0.0% | -100.0 (-100.0) | -100.0% | 100.0% | 1 | — |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, honest | +1238.3 (+1193.2) | +777.4 (+768.0) | +202.7% | 0.0% | +2171.2 (+2055.1) | +566.1% | 39.0% | 0 | — |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, bots | +681.3 (-37.6) | +67.6 (+14.3) | +17.6% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | — |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, honest | +209.2 (+188.1) | +151.9 (+144.9) | +39.6% | 0.0% | +325.9 (+276.5) | +85.0% | 26.3% | 0 | — |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, bots | -36.6 (-41.2) | +28.5 (+13.1) | +7.4% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | — |

### Design sweep — gross of pool rent, $1,000 book (comparable to adversarial.md): worst / median over every long run x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | +3.8 | 5.9% | 0/32 | +40.1 | -100.0 | +89.3 | 15/32 | +49.2 |
| Boost 20% / Safe coupon 50% | +3.8 | 5.1% | 0/32 | +48.0 | -100.0 | +0.6 | 16/32 | -47.4 |
| Boost 20% / Safe coupon 60% | +3.8 | 6.1% | 0/32 | +54.7 | -100.0 | -98.8 | 16/32 | -153.5 |
| Boost 20% / Safe coupon 75% | +3.8 | 4.5% | 0/32 | +41.9 | -100.0 | -100.0 | 25/32 | -141.9 |
| Boost 25% / Safe coupon 40% | +6.3 | 1.6% | 0/32 | +40.1 | -100.0 | +79.8 | 15/32 | +39.7 |
| Boost 25% / Safe coupon 50% | +8.1 | 1.8% | 0/32 | +50.2 | -100.0 | +16.2 | 16/32 | -33.9 |
| Boost 25% / Safe coupon 60% | +9.8 | 1.3% | 0/32 | +58.5 | -100.0 | -28.3 | 16/32 | -86.8 |
| Boost 25% / Safe coupon 75% | +10.7 | 2.4% | 0/32 | +63.6 | -100.0 | -100.0 | 21/32 | -163.6 |
| Boost 33% / Safe coupon 40% | +13.1 | 0.0% | 0/32 | +59.9 | -100.0 | +69.7 | 15/32 | +9.8 |
| Boost 33% / Safe coupon 50% | +14.8 | 0.0% | 0/32 | +51.4 | -100.0 | +49.9 | 15/32 | -1.5 |
| Boost 33% / Safe coupon 60% | +16.4 | 0.0% | 0/32 | +62.9 | -100.0 | +3.1 | 16/32 | -59.8 |
| Boost 33% / Safe coupon 75% | +18.7 | 0.0% | 0/32 | +75.4 | -100.0 | -100.0 | 17/32 | -175.4 |
| Boost 40% / Safe coupon 40% | +21.5 | 0.0% | 0/32 | +137.4 | -100.0 | +91.8 | 12/32 | -45.6 |
| Boost 40% / Safe coupon 50% | +23.1 | 0.0% | 0/32 | +81.6 | -100.0 | +49.9 | 15/32 | -31.8 |
| Boost 40% / Safe coupon 60% | +24.6 | 0.0% | 0/32 | +66.1 | -100.0 | +34.8 | 15/32 | -31.2 |
| Boost 40% / Safe coupon 75% | +26.8 | 0.0% | 0/32 | +80.2 | -100.0 | -14.5 | 16/32 | -94.7 |
| single pool (today) | -41.2 | n/a | 8/32 | +214.8 | — | — | — | — |

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — $5,000 book, pool rent charged to the book after the project fee share pays what it can
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Full 2025 | 365 | medium 6/h, honest | +245.4 (+211.2) | +200.2 (+185.1) | +200.2% | 0.0% | +321.5 (+252.4) | +321.5% | 69.1% | 0 | 74.1% |
| Full 2025 | 365 | medium 6/h, bots | +175.3 (+131.7) | +83.4 (+21.7) | +83.4% | 0.0% | -81.0 (-100.0) | -81.0% | 100.0% | 1 | 23.6% |
| Full 2025 | 365 | launch ~5 covers/day, honest | +15.0 (+3.0) | +37.7 (+32.5) | +37.7% | 0.0% | -36.7 (-69.0) | -36.7% | 72.2% | 0 | 34.0% |
| Full 2025 | 365 | launch ~5 covers/day, bots | -44.1 (-52.0) | +25.0 (+16.9) | +25.0% | 0.0% | -100.0 (-100.0) | -100.0% | 100.0% | 1 | 14.0% |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, honest | +956.2 (+913.3) | +776.7 (+768.5) | +202.5% | 0.0% | +1310.2 (+1202.9) | +341.6% | 50.0% | 0 | 285.2% |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, bots | +466.6 (-42.5) | +34.7 (+13.7) | +9.0% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | 5.0% |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, honest | +61.6 (+38.7) | +64.7 (+51.8) | +16.9% | 0.0% | -93.1 (-97.9) | -24.3% | 98.0% | 0 | 55.4% |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, bots | -49.0 (-57.6) | +23.0 (+12.6) | +6.0% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | 5.9% |

### Design sweep — $5,000 book, pool rent charged to the book after the project fee share pays what it can: worst / median over every long run x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | +3.2 | 3.8% | 0/32 | +21.2 | -100.0 | -99.9 | 19/32 | -121.2 |
| Boost 20% / Safe coupon 50% | +3.2 | 3.1% | 0/32 | +22.9 | -100.0 | -100.0 | 24/32 | -122.9 |
| Boost 20% / Safe coupon 60% | +3.2 | 2.5% | 0/32 | +25.2 | -100.0 | -100.0 | 26/32 | -125.2 |
| Boost 20% / Safe coupon 75% | +3.2 | 1.8% | 0/32 | +24.7 | -100.0 | -100.0 | 29/32 | -124.7 |
| Boost 25% / Safe coupon 40% | +6.3 | 2.1% | 0/32 | +27.6 | -100.0 | -99.7 | 19/32 | -127.3 |
| Boost 25% / Safe coupon 50% | +8.0 | 1.8% | 0/32 | +29.1 | -100.0 | -100.0 | 21/32 | -129.0 |
| Boost 25% / Safe coupon 60% | +9.6 | 1.5% | 0/32 | +30.7 | -100.0 | -100.0 | 25/32 | -130.7 |
| Boost 25% / Safe coupon 75% | +10.1 | 1.2% | 0/32 | +33.7 | -100.0 | -100.0 | 28/32 | -133.7 |
| Boost 33% / Safe coupon 40% | +12.6 | 0.0% | 0/32 | +40.0 | -100.0 | -97.0 | 15/32 | -137.0 |
| Boost 33% / Safe coupon 50% | +14.3 | 0.0% | 0/32 | +47.0 | -100.0 | -99.5 | 19/32 | -146.5 |
| Boost 33% / Safe coupon 60% | +15.9 | 0.0% | 0/32 | +43.8 | -100.0 | -100.0 | 24/32 | -143.8 |
| Boost 33% / Safe coupon 75% | +18.2 | 0.0% | 0/32 | +47.4 | -100.0 | -100.0 | 26/32 | -147.4 |
| Boost 40% / Safe coupon 40% | +20.6 | 0.0% | 0/32 | +44.5 | -100.0 | -92.3 | 15/32 | -136.8 |
| Boost 40% / Safe coupon 50% | +22.3 | 0.0% | 0/32 | +52.8 | -100.0 | -98.4 | 16/32 | -151.1 |
| Boost 40% / Safe coupon 60% | +23.8 | 0.0% | 0/32 | +57.9 | -100.0 | -99.7 | 20/32 | -157.6 |
| Boost 40% / Safe coupon 75% | +25.9 | 0.0% | 0/32 | +60.2 | -100.0 | -100.0 | 24/32 | -160.2 |
| single pool (today) | -57.6 | n/a | 9/32 | +89.0 | — | — | — | — |

## Recommended split (Boost 33% of book, floor 25%, Safe coupon 40% of its pro-rata gross income) — $20,000 book, pool rent charged to the book after the project fee share pays what it can
Window return, mean (worst seed). Run-rate = mean x 365/days, simple, not a forecast (short crash windows annualise to silly numbers).
| window | days | flow | single pool (today) | Safe | Safe run-rate | Safe worst DD | Boost | Boost run-rate | Boost worst DD | days Safe took a loss (max) | pool rent, % of book (gross; project fee share pays part first) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Full 2025 | 365 | medium 6/h, honest | +301.9 (+267.4) | +201.2 (+184.9) | +201.2% | 0.0% | +503.3 (+432.3) | +503.3% | 37.2% | 0 | 18.8% |
| Full 2025 | 365 | medium 6/h, bots | +231.2 (+188.8) | +93.7 (+22.8) | +93.7% | 0.0% | -19.1 (-100.0) | -19.1% | 100.0% | 1 | 6.5% |
| Full 2025 | 365 | launch ~5 covers/day, honest | +44.3 (+33.0) | +39.6 (+37.9) | +39.6% | 0.0% | +53.7 (+16.5) | +53.7% | 21.8% | 0 | 9.7% |
| Full 2025 | 365 | launch ~5 covers/day, bots | -27.3 (-41.0) | +34.1 (+22.2) | +34.1% | 0.0% | -100.0 (-100.0) | -100.0% | 100.0% | 1 | 3.9% |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, honest | +1170.8 (+1126.1) | +777.4 (+768.1) | +202.7% | 0.0% | +1956.2 (+1842.2) | +510.0% | 41.2% | 0 | 71.4% |
| Jan 2023 - Oct 2026 | 1400 | medium 6/h, bots | +631.2 (-38.8) | +61.8 (+14.1) | +16.1% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | 2.9% |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, honest | +172.9 (+151.3) | +152.1 (+145.0) | +39.6% | 0.0% | +214.6 (+164.0) | +55.9% | 42.7% | 0 | 37.0% |
| Jan 2023 - Oct 2026 | 1400 | launch ~5 covers/day, bots | -40.1 (-45.7) | +26.9 (+13.0) | +7.0% | 0.0% | -100.0 (-100.0) | -26.1% | 100.0% | 1 | 1.8% |

### Design sweep — $20,000 book, pool rent charged to the book after the project fee share pays what it can: worst / median over every long run x flow x seed
| design | Safe worst | Safe worst DD | runs Safe lost money | Safe median | Boost worst | Boost median | Boost wiped (>=99% loss) | Boost median − Safe median |
|---|---|---|---|---|---|---|---|---|
| Boost 20% / Safe coupon 40% | +3.7 | 6.2% | 0/32 | +39.5 | -100.0 | -10.9 | 16/32 | -50.4 |
| Boost 20% / Safe coupon 50% | +3.7 | 6.0% | 0/32 | +45.5 | -100.0 | -77.2 | 16/32 | -122.6 |
| Boost 20% / Safe coupon 60% | +3.7 | 4.9% | 0/32 | +43.2 | -100.0 | -100.0 | 17/32 | -143.1 |
| Boost 20% / Safe coupon 75% | +3.7 | 3.6% | 0/32 | +35.5 | -100.0 | -100.0 | 27/32 | -135.5 |
| Boost 25% / Safe coupon 40% | +6.3 | 2.4% | 0/32 | +40.1 | -100.0 | +39.4 | 15/32 | -0.7 |
| Boost 25% / Safe coupon 50% | +8.1 | 2.5% | 0/32 | +48.8 | -100.0 | -39.1 | 16/32 | -87.9 |
| Boost 25% / Safe coupon 60% | +9.8 | 2.5% | 0/32 | +54.5 | -100.0 | -98.1 | 16/32 | -152.6 |
| Boost 25% / Safe coupon 75% | +10.6 | 2.0% | 0/32 | +50.7 | -100.0 | -100.0 | 24/32 | -150.7 |
| Boost 33% / Safe coupon 40% | +13.0 | 0.0% | 0/32 | +44.2 | -100.0 | +39.9 | 15/32 | -4.3 |
| Boost 33% / Safe coupon 50% | +14.6 | 0.0% | 0/32 | +53.3 | -100.0 | +19.4 | 15/32 | -33.9 |
| Boost 33% / Safe coupon 60% | +16.3 | 0.0% | 0/32 | +60.3 | -100.0 | -56.9 | 16/32 | -117.2 |
| Boost 33% / Safe coupon 75% | +18.6 | 0.0% | 0/32 | +69.9 | -100.0 | -100.0 | 20/32 | -169.9 |
| Boost 40% / Safe coupon 40% | +21.3 | 0.0% | 0/32 | +95.1 | -100.0 | +39.9 | 12/32 | -55.2 |
| Boost 40% / Safe coupon 50% | +22.9 | 0.0% | 0/32 | +65.1 | -100.0 | +24.8 | 15/32 | -40.3 |
| Boost 40% / Safe coupon 60% | +24.4 | 0.0% | 0/32 | +65.1 | -100.0 | -15.2 | 15/32 | -80.3 |
| Boost 40% / Safe coupon 75% | +26.6 | 0.0% | 0/32 | +76.9 | -100.0 | -89.7 | 16/32 | -166.6 |
| single pool (today) | -45.7 | n/a | 9/32 | +188.8 | — | — | — | — |
