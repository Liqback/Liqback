// F1 (SHARE_CARD_SPEC §4.4): a policy's link preview draws the keeper's pool record and nothing a
// link supplies. Before Dec 6, `/api/og/payout?market=<real pool>&payout=499` and `&payout=7` drew two
// different pictures, so anyone could post a preview of a real pool claiming any payout up to the cap.
// The route is driven here with a keeper state fixture in place of the keeper (no network); the
// picture is rendered for real (next/og) and compared byte for byte.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { KeeperMarket, KeeperState } from "@/lib/types";

const TOUCHED = "9UhRGpXyQx7mKfAzWb3nLc5dTe8vRs2pJk4hGy6uNo1q";
const ARMED = "4kBzNq8mVx2cRt7yLp5wHd3jFs9gAe6uKo1nMb2vCx7z";
const AGED = "7xKpQe3mVb8nRt2yLs5wHd9jFc4gAz6uKo1nMb2vCx9f";

const market = (pda: string, over: Partial<KeeperMarket>): KeeperMarket => ({
  pda,
  marketId: 1,
  name: "SOL-DN-65.63",
  symbol: "SOL",
  dir: "DN",
  strike: 65.63,
  endTs: 1_765_000_000,
  demo: false,
  createdAt: 1_764_999_000,
  minPx: 64.97,
  maxPx: 67.1,
  samples: 120,
  touch: null,
  resolved: null,
  ...over,
});

const touchedMarket = market(TOUCHED, {
  touch: { price: 64.97, source: "phoenix-mark", ts: 1_764_999_500, mark: 64.97, oracle: 64.99, min: 64.97, max: 65.2, simulated: false },
});
const state = {
  markets: [touchedMarket, market(ARMED, { dir: "UP", strike: 71.2 })],
  maxPayoutUsdc: 500,
} as unknown as KeeperState;

vi.mock("@keeper/core", () => ({ getState: async () => state }));
vi.mock("@/lib/server/keeper-proxy", () => ({
  hasWorker: () => false,
  forward: async () => ({ status: 500, json: null }),
}));
vi.mock("@/lib/server/pool-lookup", () => ({
  lookupPool: async (pda: string) =>
    pda === AGED ? { status: "found", market: market(AGED, { resolved: { side: "no", sig: null, ts: 1_765_000_001 } }), maxPayoutUsdc: 500 } : { status: "unknown" },
}));

type Route = typeof import("@/app/api/og/payout/route");
let GET: Route["GET"];

beforeAll(async () => {
  ({ GET } = await import("@/app/api/og/payout/route"));
});

async function preview(query: string): Promise<{ status: number; type: string | null; cache: string | null; bytes: Buffer }> {
  const res = await GET(new Request(`http://localhost/api/og/payout?${query}`));
  return { status: res.status, type: res.headers.get("content-type"), cache: res.headers.get("cache-control"), bytes: Buffer.from(await res.arrayBuffer()) };
}

const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

describe("/api/og/payout ignores amounts in the link (F1)", () => {
  it("a spoofed payout, cost and leverage draw the same picture as no query", async () => {
    const plain = await preview(`market=${TOUCHED}`);
    expect(plain.status).toBe(200);
    expect(plain.type).toBe("image/png");
    expect(pngSize(plain.bytes)).toEqual({ width: 1200, height: 630 });
    for (const spoof of ["payout=499", "payout=7", "payout=499&cost=1&lev=100", "payout=500.29&cost=19.03&lev=25", "payout=9999999&cost=0.01&lev=200"]) {
      const out = await preview(`market=${TOUCHED}&${spoof}`);
      expect(out.status, spoof).toBe(200);
      expect(out.bytes.equals(plain.bytes), `${spoof} drew a different picture`).toBe(true);
    }
  }, 60_000);

  it("holds for an armed pool and for a pool that aged out of the live list", async () => {
    for (const pda of [ARMED, AGED]) {
      const plain = await preview(`market=${pda}`);
      const spoof = await preview(`market=${pda}&payout=499&cost=7&lev=50`);
      expect(spoof.bytes.equals(plain.bytes), pda).toBe(true);
    }
  }, 60_000);

  it("draws the pool's facts, so two different pools still draw different pictures", async () => {
    const a = await preview(`market=${TOUCHED}`);
    const b = await preview(`market=${ARMED}`);
    expect(a.bytes.equals(b.bytes)).toBe(false);
  }, 60_000);

  it("an unknown pool, with or without amounts, is the plain site card", async () => {
    const unknown = "Ab1cDe2fGh3jKm4nPq5rSt6uVw7xYz8aBc9dEf1gHj2k";
    const plain = await preview(`market=${unknown}`);
    const spoof = await preview(`market=${unknown}&payout=499`);
    const junk = await preview(`market=not-a-pool&payout=499`);
    expect(plain.cache).toBe("public, max-age=60, s-maxage=60");
    expect(spoof.bytes.equals(plain.bytes)).toBe(true);
    expect(junk.bytes.equals(plain.bytes)).toBe(true);
  }, 60_000);
});

describe("nothing on the share path reads an amount from a link", () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, "..", ...p), "utf8");

  it("the preview route reads only the pool from its query", () => {
    const route = src("src", "app", "api", "og", "payout", "route.tsx");
    expect(route).not.toMatch(/get\(\s*["'](payout|cost|lev)["']/);
    expect(route).toMatch(/payoutCard\(market\)/);
  });

  it("the card takes the keeper's pool record and nothing else", async () => {
    const { payoutCard } = await import("@/lib/server/og");
    expect(payoutCard.length).toBe(1);
    const tree = JSON.stringify(payoutCard(touchedMarket));
    expect(tree).not.toMatch(/\bUSDC\b|\+\$|Cost \$|x save|x cover/);
    expect(tree).toContain("SEE THE POLICY");
  });

  it("the policy page neither reads nor forwards the link's query", () => {
    const page = src("src", "app", "cover", "[market]", "page.tsx");
    expect(page).not.toMatch(/searchParams/);
    expect(page).not.toMatch(/"payout"|"cost"|"lev"/);
  });

  it("the Post to X link names the pool and carries no amount", () => {
    const card = src("src", "components", "ShareCard.tsx");
    expect(card).toMatch(/const url = `\$\{origin\}\/cover\/\$\{policy\.market\}`;/);
    expect(card).not.toMatch(/payout: payoutUsdc|cost: costUsdc|lev: String/);
  });
});
