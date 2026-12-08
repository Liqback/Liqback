import json, math, csv, os
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
BONE, INK, OR, GREY = "#F4F1EA", "#111111", "#FF4D00", "#8A857C"
plt.rcParams.update({"figure.facecolor": BONE, "axes.facecolor": BONE, "savefig.facecolor": BONE, "text.color": INK,
  "axes.labelcolor": INK, "xtick.color": INK, "ytick.color": INK, "axes.edgecolor": INK, "font.size": 11, "font.family": "DejaVu Sans"})
OUT = os.environ.get("OUT", "../why-liqback-charts/")  # run from docs/why-liqback-verify/
def Phi(x): return 0.5 * math.erfc(-x / math.sqrt(2))
# 1. pricing curve (formula = src/lib/engine/barrier.ts touchProbability + seedPriceBps with PRICE_MULT 1.3, floor 300 bps)
ex = json.load(open("example-24h.json"))
S, sig, T = ex["spot"], ex["sigma"], ex["secs"] / (365 * 24 * 3600)
ds = [i / 10 for i in range(15, 151)]
p = [min(1, 2 * Phi(-abs(math.log(1 / (1 - d / 100))) / (sig * math.sqrt(T)))) for d in ds]
seed = [max(0.03, min(0.95, round(x * 1.3 * 10000) / 10000)) for x in p]
fig, ax = plt.subplots(figsize=(8, 4.2))
ax.plot(ds, [x * 100 for x in p], color=GREY, lw=2, label="Touch probability (model), σ = 0.85, 24h")
ax.plot(ds, [x * 100 for x in seed], color=OR, lw=2.5, label="Pool opening price = 1.3 × model, min 3%")
ax.axhline(3, color=INK, lw=0.8, ls=":")
ax.scatter([ex["distToStrikePct"]], [ex["seedBps"] / 100], color=INK, zorder=5)
ax.annotate(f"Worked example: trigger {ex['distToStrikePct']:.2f}% away\nopens at {ex['seedBps']/100:.2f}%", (ex["distToStrikePct"], ex["seedBps"] / 100),
  xytext=(10.2, 22), arrowprops=dict(arrowstyle="->", color=INK), fontsize=10)
ax.set_xlabel("How far the trigger is below the price (%)"); ax.set_ylabel("Price of $1 of cover (%)")
ax.set_ylim(0, 100); ax.set_title("SOL long cover, 24-hour window: price vs distance", loc="left", fontweight="bold")
ax.legend(frameon=False, fontsize=9.5); ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout(); fig.savefig(OUT + "pricing-curve.png", dpi=180); plt.close(fig)
# 2. pause % (docs/pause-study/results-modes-final.tsv, last 12 months). Three rule sets from docs/pause-study/rules.cjs:
#    current = the keeper's rules at e2ac717 (base sigma BTC 0.55 / ETH 0.65), calOnly = the same rules on the calibrated
#    bases (BTC 0.75 / ETH 0.80, live since Dec 6 2026), P3e = calibrated bases + the SURGE tier (RISK_MODES_V2, off).
rows = [r for r in csv.reader(open("pause-results-modes.tsv"), delimiter="	")]
def get(per, rs, a): return next(float(r[3]) for r in rows if r[0] == per and r[1] == rs and r[2] == a)
assets = ["SOL", "BTC", "ETH", "any/all"]
old = [get("last12", "current", a) for a in assets]; cur = [get("last12", "calOnly", a) for a in assets]; new = [get("last12", "P3e", a) for a in assets]
fig, ax = plt.subplots(figsize=(8, 4.1)); x = range(len(assets)); w = 0.27
b0 = ax.bar([i - w for i in x], old, w, color=GREY, label="Rules on the morning of Dec 6 (BTC 0.55 / ETH 0.65 base σ)")
b1 = ax.bar([i for i in x], cur, w, color=INK, label="Live rules (calibrated bases: BTC 0.75 / ETH 0.80)")
b2 = ax.bar([i + w for i in x], new, w, color=OR, label="With the SURGE tier (built behind RISK_MODES_V2, not live)")
for b, v in list(zip(b0, old)) + list(zip(b1, cur)) + list(zip(b2, new)): ax.text(b.get_x() + b.get_width() / 2, v + 0.15, f"{v:.2f}%", ha="center", fontsize=8.5)
ax.set_xticks(list(x)); ax.set_xticklabels(["SOL", "BTC", "ETH", "Any asset"])
ax.set_ylabel("% of minutes new cover is paused"); ax.set_title("SIMULATED: replay of 12 months of Binance 1-minute prices", loc="left", fontweight="bold")
ax.legend(frameon=False, fontsize=8.5); ax.spines[["top", "right"]].set_visible(False); ax.set_ylim(0, max(old) * 1.45)
fig.tight_layout(); fig.savefig(OUT + "pause-rates.png", dpi=180); plt.close(fig)
# 3. simulated Safe/Boost (yield-backtest.json rerun)
y = json.load(open("../yield/yield-backtest.json"))["annual"]
cases = [("Honest buyers\nbefore pool rent", y["gross_1k"]["full2025_launch_honest"]), ("Honest buyers\n$20k book, rent charged", y["afterRent_20k"]["full2025_launch_honest"]),
         ("Fast bots (stress)\nbefore pool rent", y["gross_1k"]["full2025_launch_bots"])]
fig, ax = plt.subplots(figsize=(8, 3.9)); x = range(len(cases))
s = [c[1]["safeAprPct"] for c in cases]; j = [c[1]["boostAprPct"] for c in cases]
b1 = ax.bar([i - w / 2 for i in x], s, w, color=INK, label="Safe (paid first, loses last)")
b2 = ax.bar([i + w / 2 for i in x], j, w, color=OR, label="Boost (first loss)")
for b, v in list(zip(b1, s)) + list(zip(b2, j)): ax.text(b.get_x() + b.get_width() / 2, v + (3 if v >= 0 else -9), f"{v:+.1f}%", ha="center", fontsize=9)
ax.axhline(0, color=INK, lw=0.8); ax.set_xticks(list(x)); ax.set_xticklabels([c[0] for c in cases], fontsize=9.5)
ax.set_ylabel("Simulated return, full 2025"); ax.set_ylim(-115, 110)
ax.set_title("SIMULATED: real 2025 SOL prices, assumed demand (~5 covers/day). Not a promise.", loc="left", fontweight="bold", fontsize=10.5)
ax.legend(frameon=False, fontsize=9, loc="lower left"); ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout(); fig.savefig(OUT + "safe-boost-simulated.png", dpi=180); plt.close(fig)
print("ok")
