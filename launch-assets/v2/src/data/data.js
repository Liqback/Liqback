// Written by lib.mjs (render.mjs / record.mjs). Do not edit: change the sources and render again.
window.__DATA__ = {
 "config": {
  "name": "Liqback",
  "wordmark": "LIQBACK",
  "tagline": "Liqback, liquidation cover for Phoenix perps.",
  "displayName": "Liqback for Phoenix",
  "handle": "@LiqbackTrade",
  "siteUrl": "liqback.fun",
  "liveBase": "https://liqback.fun"
 },
 "brand": {
  "mark": "<svg width=\"128\" height=\"128\" viewBox=\"0 0 128 128\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"128\" height=\"128\" rx=\"22\" fill=\"#FF4D00\"/><path d=\"M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z\" fill=\"#FFFFFF\"/></svg>",
  "lockup": null
 },
 "theme": {
  "light": {
   "--bone": "#F4F1EA",
   "--grid": "#E5E0D5",
   "--card": "#FAF8F3",
   "--ink": "#111111",
   "--ink-2": "#525252",
   "--ink-3": "#6B645F",
   "--orange": "#FF4D00",
   "--orange-hover": "#E04300",
   "--green": "#059669",
   "--green-tint": "#ECFDF5",
   "--red": "#DC2626",
   "--hatch": "rgba(255, 77, 0, 0.14)",
   "--on-orange": "#111111",
   "--line": "color-mix(in srgb, var(--ink) 14%, var(--bone))",
   "--edge": "var(--ink)",
   "--edge-soft": "color-mix(in srgb, var(--ink) 50%, var(--bone))",
   "--card-edge": "var(--ink)",
   "--card-edge-w": "1.5px",
   "--card-radius": "12px",
   "--pill-on": "var(--orange)",
   "--chart-grid": "var(--grid)",
   "--scroll-thumb": "color-mix(in srgb, var(--ink) 50%, var(--bone))",
   "--corner-marks": "block"
  },
  "dark": {
   "--bone": "#1C1B19",
   "--grid": "#23221F",
   "--card": "#252420",
   "--ink": "#F4F1EA",
   "--ink-2": "#C8C2B6",
   "--ink-3": "#A8A196",
   "--orange": "#FF4D00",
   "--orange-hover": "#E04300",
   "--green": "#34D399",
   "--green-tint": "#0F2A21",
   "--red": "#F87171",
   "--hatch": "rgba(255, 77, 0, 0.2)",
   "--on-orange": "#111111",
   "--line": "#3A3733",
   "--edge": "#A8A196",
   "--edge-soft": "#6B665E",
   "--card-edge": "#4A4640",
   "--card-edge-w": "1px",
   "--card-radius": "16px",
   "--pill-on": "#F4F1EA",
   "--chart-grid": "#34322E",
   "--scroll-thumb": "color-mix(in srgb, var(--ink) 40%, var(--bone))",
   "--corner-marks": "block"
  }
 },
 "repo": {
  "brand": {
   "name": "Liqback for Phoenix",
   "tagline": "One tap and your liquidation pays you.",
   "subtitle": "Pay a small premium. If you get liquidated, Liqback pays you.",
   "release": "Public Beta · Devnet"
  },
  "logo": {
   "orange": "#FF4D00",
   "rx": 22,
   "mark": "M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z",
   "bar": null,
   "dome": null
  },
  "story": {
   "title": "How a payout happens",
   "exampleLabel": "Illustration · example values",
   "beats": [
    {
     "step": 1,
     "n": "01",
     "word": "Arm",
     "line": "Cover at your exact liquidation price.",
     "ticket": "Cover ticket",
     "rows": [
      {
       "label": "Trigger",
       "value": "your liquidation price"
      },
      {
       "label": "Payout if touched",
       "value": "$400"
      },
      {
       "label": "Cover lasts",
       "value": "1 hour"
      }
     ]
    },
    {
     "step": 2,
     "n": "02",
     "word": "Wick",
     "line": "Price touches your line.",
     "ticket": "Touch recorded",
     "rows": [
      {
       "label": "Price read",
       "value": "Phoenix mark and oracle"
      },
      {
       "label": "Proof",
       "value": "on-chain memo"
      },
      {
       "label": "Payout",
       "value": "locked at $400"
      }
     ]
    },
    {
     "step": 3,
     "n": "03",
     "word": "Paid",
     "line": "Payout locks the second it's touched.",
     "note": "Cash at expiry, from 5 minutes.",
     "ticket": "Payout receipt",
     "rows": [
      {
       "label": "Payout locked",
       "value": "$400"
      },
      {
       "label": "Claimable",
       "value": "at expiry, from 5 min"
      }
     ]
    }
   ],
   "candles": {
    "1": [
     {
      "hi": 80,
      "lo": 94,
      "top": 84,
      "h": 6,
      "up": true
     },
     {
      "hi": 71,
      "lo": 93,
      "top": 78,
      "h": 6,
      "up": true
     },
     {
      "hi": 74,
      "lo": 99,
      "top": 78,
      "h": 14,
      "up": false
     },
     {
      "hi": 77,
      "lo": 97,
      "top": 84,
      "h": 8,
      "up": true
     },
     {
      "hi": 80,
      "lo": 110,
      "top": 84,
      "h": 16,
      "up": false
     },
     {
      "hi": 87,
      "lo": 108,
      "top": 94,
      "h": 6,
      "up": true
     },
     {
      "hi": 90,
      "lo": 118,
      "top": 94,
      "h": 18,
      "up": false
     },
     {
      "hi": 99,
      "lo": 116,
      "top": 106,
      "h": 6,
      "up": true
     },
     {
      "hi": 102,
      "lo": 127,
      "top": 106,
      "h": 12,
      "up": false
     },
     {
      "hi": 105,
      "lo": 125,
      "top": 112,
      "h": 6,
      "up": true
     }
    ],
    "2": [
     {
      "hi": 108,
      "lo": 133,
      "top": 112,
      "h": 16,
      "up": false
     },
     {
      "hi": 115,
      "lo": 138,
      "top": 122,
      "h": 6,
      "up": true
     },
     {
      "hi": 118,
      "lo": 148,
      "top": 122,
      "h": 18,
      "up": false
     },
     {
      "hi": 127,
      "lo": 146,
      "top": 134,
      "h": 6,
      "up": true
     },
     {
      "hi": 130,
      "lo": 154,
      "top": 134,
      "h": 16,
      "up": false
     },
     {
      "hi": 137,
      "lo": 159,
      "top": 144,
      "h": 6,
      "up": true
     },
     {
      "hi": 140,
      "lo": 165,
      "top": 144,
      "h": 14,
      "up": false
     },
     {
      "hi": 154,
      "lo": null,
      "top": 158,
      "h": 6,
      "up": false
     }
    ],
    "3": [
     {
      "hi": 154,
      "lo": 174,
      "top": 158,
      "h": 6,
      "up": true
     },
     {
      "hi": 151,
      "lo": 174,
      "top": 158,
      "h": 8,
      "up": false
     },
     {
      "hi": 148,
      "lo": 172,
      "top": 152,
      "h": 14,
      "up": true
     },
     {
      "hi": 145,
      "lo": 162,
      "top": 152,
      "h": 6,
      "up": false
     },
     {
      "hi": 142,
      "lo": 167,
      "top": 146,
      "h": 12,
      "up": true
     },
     {
      "hi": 139,
      "lo": 157,
      "top": 146,
      "h": 4,
      "up": false
     },
     {
      "hi": 136,
      "lo": 155,
      "top": 140,
      "h": 10,
      "up": true
     },
     {
      "hi": 133,
      "lo": 156,
      "top": 140,
      "h": 6,
      "up": false
     },
     {
      "hi": 132,
      "lo": 154,
      "top": 136,
      "h": 10,
      "up": true
     }
    ]
   },
   "chart": {
    "id": "wide",
    "w": 820,
    "h": 320,
    "x0": 20,
    "dx": 29,
    "body": 13,
    "gridY": [
     40,
     110,
     180,
     290
    ],
    "liqY": 220,
    "liqLabelY": 242,
    "wickLow": 238,
    "ringR": 15,
    "font": 12,
    "liqLabel": "YOUR LIQUIDATION PRICE · COVER ARMED",
    "marks": {
     "1": {
      "at": 4,
      "y1": 42,
      "y2": 72,
      "textY": 32,
      "text": "01 ARM"
     },
     "2": {
      "at": 17,
      "y1": 0,
      "y2": 0,
      "textY": 270,
      "text": "02 WICK · PAYOUT LOCKED"
     },
     "3": {
      "at": 23,
      "y1": 92,
      "y2": 128,
      "textY": 82,
      "text": "03 PAID"
     }
    }
   }
  },
  "face": {
   "youGet": "You get if touched",
   "underKey": "Test money. You claim your payout when the window ends.",
   "defaultWindow": "5 min"
  },
  "testFunds": {
   "usdc": 100,
   "sol": 0.02
  },
  "sim": {
   "headline": "0 underfunded pools, 0 losses beyond seed in 840 runs per rule set",
   "scope": "Not a test of the rules live today. The grid covers 2 rule sets, named in the table, and neither is the keeper's current rule set (base volatility SOL 0.85 · BTC 0.75 · ETH 0.80, since Dec 6 2026): “Planned rules (not shipped)” has the same base volatility, but other rules differ.",
   "sets": [
    {
     "id": "current",
     "label": "Earlier rules (morning of Dec 6 2026)",
     "runs": 840,
     "underfunded": 0,
     "lossBeyondSeed": 0,
     "shipped": true
    },
    {
     "id": "P3e",
     "label": "Planned rules (not shipped)",
     "runs": 840,
     "underfunded": 0,
     "lossBeyondSeed": 0,
     "shipped": false
    }
   ],
   "data": "docs/pause-study/results-final-lp.txt",
   "doc": "docs/WHY_LIQBACK_WORKS.md"
  },
  "example": {
   "inputs": {
    "symbol": "SOL",
    "side": "long",
    "spot": 60,
    "liqPctBelow": 5,
    "marginUsd": 400,
    "notionalUsd": 4000,
    "duration": "1h",
    "seedUsdc": 5000,
    "liqPrice": 57,
    "sigma": 0.85,
    "priceMult": 1.3,
    "seedBpsMin": 300
   },
   "window": "1 hour",
   "strike": 57.29,
   "touchProbability": 3.6021434013377984e-7,
   "seedPriceBps": 300,
   "marginUsd": 400,
   "payoutUsd": 400,
   "premiumUsd": 14.56,
   "functions": "chooseStrike, seedPriceBps, syntheticMarket, quoteCover (src/lib/engine)"
  }
 },
 "live": {
  "readAt": 1796712004,
  "stats": {
   "source": "https://liqback.fun/api/stats",
   "now": 1796711989,
   "scope": "all-time",
   "pools": {
    "created": 382,
    "demo": 321,
    "open": 6,
    "settled": 376,
    "settledYes": 216,
    "settledNo": 160,
    "avgSettleLagSecs": 24.7,
    "lagSamples": 376
   },
   "traction": {
    "wallets": 0,
    "policies": 0
   },
   "allSwaps": 599
  },
  "health": {
   "source": "https://liqback.fun/api/health",
   "httpStatus": 200,
   "now": 1796712004,
   "status": "green",
   "mode": "normal",
   "tape": {
    "asOf": 1796711407,
    "fills": 118,
    "notionalUsd": 164024.74
   }
  }
 }
};
