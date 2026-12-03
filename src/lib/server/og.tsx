/**
 * Link-preview images (next/og), drawn in the same Option D receipt language
 * as the in-browser share card: bone paper, ink frame, corner crosshairs,
 * rescue-orange stamp, emerald payout.
 *
 * Everything that makes a claim on the payout card (asset, strike, touched or
 * not, demo or real) comes from the keeper's own state, never from the URL.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { CLUSTER_LABEL, TAGLINE } from "@/lib/config";
import type { KeeperMarket } from "@/lib/types";

export const OG_SIZE = { width: 1200, height: 630 };

const C = {
  bone: "#F4F1EA",
  grid: "#E5E0D5",
  card: "#FAF8F3",
  ink: "#111111",
  ink2: "#525252",
  ink3: "#78716C",
  orange: "#FF4D00",
  green: "#059669",
  red: "#DC2626",
};

const DISPLAY = "Space Grotesk";
const SANS = "Inter";
const MONO = "JetBrains Mono";

type OgFont = { name: string; data: Buffer; weight: 500 | 700; style: "normal" };

let fontCache: Promise<OgFont[]> | null = null;

/** The three brand faces, read once per server instance. */
export function ogFonts(): Promise<OgFont[]> {
  const load = (file: string) => readFile(join(process.cwd(), "src", "assets", "fonts", file));
  fontCache ??= Promise.all([
    load("space-grotesk-latin-700-normal.woff"),
    load("inter-latin-500-normal.woff"),
    load("jetbrains-mono-latin-500-normal.woff"),
    load("jetbrains-mono-latin-700-normal.woff"),
  ]).then(([display, sans, mono, monoBold]) => [
    { name: DISPLAY, data: display, weight: 700, style: "normal" },
    { name: SANS, data: sans, weight: 500, style: "normal" },
    { name: MONO, data: mono, weight: 500, style: "normal" },
    { name: MONO, data: monoBold, weight: 700, style: "normal" },
  ]);
  return fontCache;
}

const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="128" height="128" rx="20" fill={C.orange} />
      <polygon fill="#FFFFFF" points="64,16 20,110 40,110 64,48" />
      <polygon fill="#FFFFFF" points="64,16 108,110 88,110 64,48" />
      <polygon fill="#FFFFFF" points="48,58 80,58 82,70 46,70" />
      <circle cx="64" cy="88" r="18" fill="#FFFFFF" />
      <circle cx="64" cy="88" r="10" fill="none" stroke={C.orange} strokeWidth="3.5" />
    </svg>
  );
}

function Crosshair({ x, y }: { x: "left" | "right"; y: "top" | "bottom" }) {
  return (
    <div style={{ position: "absolute", [x]: 16, [y]: 16, width: 20, height: 20, display: "flex" }}>
      <div style={{ position: "absolute", left: 0, top: 9, width: 20, height: 2.5, background: C.ink }} />
      <div style={{ position: "absolute", left: 9, top: 0, width: 2.5, height: 20, background: C.ink }} />
    </div>
  );
}

function Pill({ children }: { children: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        height: 36,
        padding: "0 16px",
        border: `2px solid ${C.ink}`,
        borderRadius: 18,
        fontFamily: MONO,
        fontWeight: 500,
        fontSize: 17,
        color: C.ink,
      }}
    >
      {children}
    </div>
  );
}

/** Paper, grid, ink frame, crosshairs, lockup row and footer shared by both cards. */
function Frame({
  right,
  children,
  footerLeft,
  footerRight,
}: {
  right: ReactNode;
  children: ReactNode;
  footerLeft?: string;
  footerRight: string;
}) {
  return (
    <div
      style={{
        width: OG_SIZE.width,
        height: OG_SIZE.height,
        display: "flex",
        background: C.bone,
        backgroundImage: `linear-gradient(to right, ${C.grid} 1px, transparent 1px), linear-gradient(to bottom, ${C.grid} 1px, transparent 1px)`,
        backgroundSize: "24px 24px",
        padding: 24,
      }}
    >
      <div
        style={{
          position: "relative",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          background: C.card,
          border: `3px solid ${C.ink}`,
          borderRadius: 18,
          padding: "46px 62px 34px",
        }}
      >
        <Crosshair x="left" y="top" />
        <Crosshair x="right" y="top" />
        <Crosshair x="left" y="bottom" />
        <Crosshair x="right" y="bottom" />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <Logo size={64} />
            <div style={{ display: "flex", marginLeft: 20, fontFamily: DISPLAY, fontWeight: 700, fontSize: 38, letterSpacing: 3, color: C.ink }}>
              AIRBAG
            </div>
          </div>
          {right}
        </div>

        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>{children}</div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "2px solid rgba(17,17,17,0.16)",
            paddingTop: 20,
          }}
        >
          {footerLeft ? (
            <div style={{ display: "flex", fontFamily: MONO, fontWeight: 500, fontSize: 15, color: C.ink3 }}>{footerLeft}</div>
          ) : (
            <div style={{ display: "flex", fontFamily: SANS, fontWeight: 500, fontSize: 19, color: C.ink3 }}>{TAGLINE}</div>
          )}
          <div style={{ display: "flex", fontFamily: MONO, fontWeight: 500, fontSize: 15, color: C.ink3 }}>{footerRight}</div>
        </div>
      </div>
    </div>
  );
}

/** Brand illustration (not data): a price line wicks through the strike and the cushion deploys. */
function WickStrip({ width, height }: { width: number; height: number }) {
  const k = height * 0.56;
  const pts = [0.44, 0.38, 0.42, 0.32, 0.37, 0.27, 0.33, 0.22, 0.3, 0.19, 0.26, 0.22, 0.15, 0.24, 0.2];
  const end = width * 0.7;
  const line = pts.map((v, i) => `${((i / (pts.length - 1)) * end).toFixed(1)},${(v * height).toFixed(1)}`).join(" ");
  const lastY = pts[pts.length - 1] * height;
  const wx = end + 46;
  const stripes: ReactElement[] = [];
  const zoneH = height - k;
  for (let x = -zoneH; x < width; x += 16) {
    stripes.push(<line key={x} x1={x} y1={height} x2={x + zoneH} y2={k} stroke="rgba(255,77,0,0.32)" strokeWidth="4" />);
  }
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y={k} width={width} height={zoneH} fill="rgba(255,77,0,0.07)" />
      {stripes}
      <line x1="0" y1={k} x2={width} y2={k} stroke={C.orange} strokeWidth="2.5" />
      <polyline points={line} fill="none" stroke={C.ink} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      <line x1={end} y1={lastY} x2={wx} y2={height * 0.86} stroke={C.red} strokeWidth="3.5" />
      <rect x={wx - 7} y={lastY} width="14" height={height * 0.86 - lastY} fill={C.red} />
      <circle cx={wx + 6} cy={k} r="27" fill={C.orange} stroke={C.ink} strokeWidth="2.5" />
      <circle cx={wx + 6} cy={k} r="16" fill="#FFFFFF" />
      <circle cx={wx + 6} cy={k} r="9" fill="none" stroke={C.orange} strokeWidth="3.5" />
      <rect x="1" y="1" width={width - 2} height={height - 2} fill="none" stroke={C.ink} strokeWidth="2" />
    </svg>
  );
}

/** The site's default preview. */
export function siteCard(): ReactElement {
  return (
    <Frame right={<Pill>PHOENIX PERPS × PREDICT pm-AMM</Pill>} footerLeft={CLUSTER_LABEL} footerRight="AIRBAG PROTOCOL v0.1">
      <div style={{ display: "flex", flexDirection: "column", marginTop: 34 }}>
        <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 700, fontSize: 82, lineHeight: 1.02, letterSpacing: -2.5, color: C.ink }}>
          One tap and your
        </div>
        <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 700, fontSize: 82, lineHeight: 1.02, letterSpacing: -2.5, color: C.ink }}>
          liquidation pays you.
        </div>
      </div>
      <div style={{ display: "flex", marginTop: 18, fontFamily: SANS, fontWeight: 500, fontSize: 25, color: C.ink2 }}>
        One-click liquidation insurance for Solana perp traders.
      </div>
      <div style={{ display: "flex", marginTop: 26 }}>
        <WickStrip width={1022} height={112} />
      </div>
    </Frame>
  );
}

export interface PayoutCardInput {
  market: KeeperMarket;
  /** Self-reported by the sharer, already clamped to the keeper's limits. */
  payoutUsdc: number | null;
  costUsdc: number | null;
  leverage: number | null;
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "11px 0", borderBottom: "1.5px solid rgba(17,17,17,0.12)" }}>
      <div style={{ display: "flex", fontFamily: MONO, fontWeight: 500, fontSize: 15, color: C.ink3 }}>{label}</div>
      <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 20, color: color ?? C.ink }}>{value}</div>
    </div>
  );
}

const utcClock = (ts: number) => `${new Date(ts * 1000).toISOString().slice(11, 19)} UTC`;

const SOURCE: Record<string, string> = {
  "phoenix-mark": "PHOENIX MARK",
  "phoenix-oracle": "PHOENIX ORACLE",
  pyth: "PYTH",
  "demo-sim": "DEMO TRIGGER",
};

/** A policy's preview: deployed, armed, or expired untouched — as the keeper recorded it. */
export function payoutCard({ market: m, payoutUsdc, costUsdc, leverage }: PayoutCardInput): ReactElement {
  const side = m.dir === "DN" ? "long" : "short";
  const touched = Boolean(m.touch) || m.resolved?.side === "yes";
  const expiredClean = !touched && m.resolved?.side === "no";
  const simulated = m.touch ? m.touch.simulated : m.demo;
  const mode = simulated ? "SIMULATED · DEMO" : "ON-CHAIN · DEVNET";
  const who = `${leverage ? `${Math.round(leverage)}x ` : ""}${m.symbol} ${side}`;
  const px = (v: number) => `$${v.toFixed(v >= 1000 ? 1 : v >= 10 ? 2 : 4)}`;

  const stamp = touched ? "AIRBAG DEPLOYED" : expiredClean ? "WINDOW CLOSED · NOT TOUCHED" : "AIRBAG ARMED";
  const headline = touched ? `My ${who} got wicked.` : expiredClean ? `My ${who} made it through.` : `My ${who} is covered.`;
  const headSize = headline.length > 26 ? 40 : 46;

  let hero: ReactNode;
  if (payoutUsdc != null && !expiredClean) {
    hero = (
      <div style={{ display: "flex", alignItems: "baseline", marginTop: 14 }}>
        <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 96, letterSpacing: -2, color: touched ? C.green : C.ink }}>
          {`${touched ? "+" : ""}$${money(payoutUsdc)}`}
        </div>
        <div style={{ display: "flex", marginLeft: 14, fontFamily: MONO, fontWeight: 700, fontSize: 30, color: touched ? C.green : C.ink3 }}>
          {touched ? "USDC" : "IF TOUCHED"}
        </div>
      </div>
    );
  } else {
    hero = (
      <div style={{ display: "flex", alignItems: "baseline", marginTop: 14 }}>
        <div style={{ display: "flex", fontFamily: MONO, fontWeight: 700, fontSize: 96, letterSpacing: -2, color: C.ink }}>{px(m.strike)}</div>
        <div style={{ display: "flex", marginLeft: 14, fontFamily: MONO, fontWeight: 700, fontSize: 30, color: C.ink3 }}>STRIKE</div>
      </div>
    );
  }

  const sub =
    payoutUsdc != null && costUsdc != null && costUsdc > 0 && !expiredClean
      ? `Cost $${money(costUsdc)} · ${(payoutUsdc / costUsdc).toFixed(1)}x ${touched ? "save" : "cover"}`
      : expiredClean
        ? "The price never reached the strike. Cover expired unused."
        : "Payout locks in on touch, claimable at settlement.";

  return (
    <Frame right={<Pill>{mode}</Pill>} footerRight="AIRBAG PROTOCOL v0.1 · PHOENIX × PREDICT pm-AMM">
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 30, flex: 1 }}>
        <div style={{ display: "flex", flexDirection: "column", width: 640 }}>
          <div style={{ display: "flex", fontFamily: DISPLAY, fontWeight: 700, fontSize: 30, letterSpacing: 0.5, color: touched ? C.orange : C.ink }}>
            {stamp}
          </div>
          <div style={{ display: "flex", marginTop: 8, fontFamily: DISPLAY, fontWeight: 700, fontSize: headSize, letterSpacing: -1, color: C.ink }}>
            {headline}
          </div>
          {hero}
          <div style={{ display: "flex", marginTop: 2, fontFamily: MONO, fontWeight: 500, fontSize: 22, color: C.ink2 }}>{sub}</div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: 340,
            alignSelf: "flex-start",
            marginTop: 6,
            padding: "8px 22px 12px",
            background: C.bone,
            border: `2px solid ${C.ink}`,
            borderRadius: 12,
          }}
        >
          <Row label="STRIKE" value={px(m.strike)} color={C.orange} />
          {m.touch ? (
            <Row label="TOUCHED AT" value={px(m.touch.price)} color={C.red} />
          ) : (
            <Row label="TOUCHED" value={expiredClean ? "NO" : "NOT YET"} />
          )}
          {m.touch && <Row label="SOURCE" value={SOURCE[m.touch.source] ?? m.touch.source.toUpperCase()} />}
          <Row label="WINDOW END" value={utcClock(m.endTs)} />
          <Row label="POOL" value={m.resolved ? `RESOLVED ${m.resolved.side.toUpperCase()}` : "OPEN"} />
        </div>
      </div>
    </Frame>
  );
}
