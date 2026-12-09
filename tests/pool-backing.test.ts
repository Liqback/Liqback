/**
 * Backing a cover pool with test money (EARN_POOL_BACKING, off): the flag and its local-only override, the rules
 * that decide which pools an outside wallet may deposit in, the caps, the pool's real result each way and the
 * wallet's part of it, the follow-the-keeper-out rule, and the copy (test money, you can lose your deposit, losses
 * as plain as gains, zero shows zero, no yield or reward wording). Design: E:\Claude\scratch\liqback-underwriting\DESIGN.md.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BACKING_LOSE_LINE, BackingIntro, BackingView, backingFor, signedUsd } from "@/components/PoolBacking";
import { EARN_POOL_BACKING, poolBackingOn } from "@/lib/config";
import type { LedgerPool } from "@/lib/safety/ledger";
import type { KeeperMarket, PoolPull } from "@/lib/types";
import {
  BACKING_BLOCK_TEXT,
  BACKING_RECHECK_UNREAD,
  BACKING_MAX_PER_WALLET_POOL_USDC,
  BACKING_MIN_LEFT_SECS,
  backingBlock,
  backingRoom,
  depositRecheck,
  outsideBacking,
  poolOutcomes,
  poolValueNow,
  shouldFollowOut,
  yourOutcome,
  type BackingInput,
} from "@/lib/yield/pool-backing";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const NOW = 1_796_600_000;

/** The worked example in DESIGN.md (repo quote code): a SOL standing pool, keeper $1,000 + you $250, one $100 payout sold. */
const EXAMPLE: NonNullable<BackingInput["ledger"]> = {
  status: "backed",
  seedUsd: 1250,
  keeperSeedUsd: 1000,
  backingUsd: 1250 + 33.388428,
  owedUsd: 100,
  owedIfNotUsd: 0,
};

const market = (over: Partial<KeeperMarket> = {}): BackingInput["market"] => ({
  demo: false,
  endTs: NOW + 20 * 3600,
  touch: null,
  pull: undefined,
  resolved: null,
  ...over,
});
const pull = (state: PoolPull["state"] = "landed"): PoolPull => ({
  state,
  reason: "halt-zone",
  requestedAt: NOW - 5,
  landedAt: state === "landed" ? NOW - 3 : null,
  withdrawSig: null,
  redeemSig: null,
  redeemedUsdc: null,
});
const ledger = (over: Partial<NonNullable<BackingInput["ledger"]>> = {}): NonNullable<BackingInput["ledger"]> => ({
  status: "backed",
  seedUsd: 1000,
  keeperSeedUsd: 1000,
  backingUsd: 1000,
  owedUsd: 0,
  owedIfNotUsd: 0,
  ...over,
});
const input = (over: Partial<BackingInput> = {}): BackingInput => ({ market: market(), regime: "NORMAL", ledger: ledger(), mineUsd: 0, now: NOW, ...over });

describe("the flag", () => {
  it("is off in the code, and the page reads it through poolBackingOn", () => {
    expect(EARN_POOL_BACKING).toBe(false);
    expect(poolBackingOn({})).toBe(false);
    expect(read("src/components/UnderwriteView.tsx")).toContain("const backing = poolBackingOn();");
  });

  it("a local build may switch it on, only with no hosted keeper URL, so a stray variable on Vercel opens nothing", () => {
    expect(poolBackingOn({ flag: "1", keeperUrl: "" })).toBe(true);
    expect(poolBackingOn({ flag: "1", keeperUrl: undefined })).toBe(true);
    expect(poolBackingOn({ flag: "1", keeperUrl: "https://airbag-keeper.fly.dev" })).toBe(false);
    expect(poolBackingOn({ flag: "true", keeperUrl: "" })).toBe(false);
    expect(poolBackingOn({ flag: "0", keeperUrl: "" })).toBe(false);
  });

  it("reads both variables literally, so Next inlines them in the client bundle", () => {
    const src = read("src/lib/config.ts");
    expect(src).toContain("flag: process.env.NEXT_PUBLIC_EARN_POOL_BACKING,");
    expect(src).toContain("keeperUrl: process.env.NEXT_PUBLIC_KEEPER_URL,");
  });

  it("off, the direct-pool section is as it was: collapsed, the Advanced title, the old copy, no /api/safety read", () => {
    const src = read("src/components/UnderwriteView.tsx");
    expect(src).toContain('{backing ? BACKING_TITLE : "Advanced: back one pool directly (no tranche, pro-rata)"}');
    // The section's markup is untouched; only an effect opens it, and only with backing on.
    expect(src).toContain('<details className="group mt-12 rounded-[12px] border-[1.5px] border-ink" data-part="direct-pools">');
    expect(src).toMatch(/useEffect\(\(\) => \{\s+if \(!backing\) return;\s+const el = document\.querySelector<HTMLDetailsElement>/);
    expect(src).toContain('useSWR<SafetyReport>(backing ? "/api/safety" : null');
    // No modelled yield and no SDK share line with it on; the deposit key also needs the pool's rules and caps.
    expect(src).toContain("if (backing || !account || !s || s.lEff <= 0 || amount <= 0) return null;");
    expect(src).toContain("const fits = card == null || (card.block == null && card.room != null && amount <= card.room);");
    expect(src).toContain("amountOk={check.ok && fits}");
    expect(src).toMatch(/\{!backing && \(\s+<p className="max-w-\[72ch\] text-\[15px\] leading-relaxed text-ink-2" data-part="direct-pool-copy">/);
  });
});

describe("which pools take a deposit", () => {
  it("an open live pool the keeper is in, backed, with room: open", () => {
    expect(backingBlock(input())).toBeNull();
  });

  it("refuses in order: sandbox, settled, touched, keeper out, closing, crisis, unread, not backed, cap", () => {
    expect(backingBlock(input({ market: market({ demo: true, touch: { ts: NOW } as KeeperMarket["touch"] }) }))).toBe("sandbox");
    expect(backingBlock(input({ market: market({ resolved: { side: "no", sig: null, ts: NOW } }) }))).toBe("resolved");
    expect(backingBlock(input({ market: market({ touch: { ts: NOW } as KeeperMarket["touch"], pull: pull() }) }))).toBe("touched");
    expect(backingBlock(input({ market: market({ pull: pull("pending") }) }))).toBe("keeper-out");
    expect(backingBlock(input({ market: market({ pull: pull("none") }) }))).toBe("keeper-out");
    expect(backingBlock(input({ market: market({ endTs: NOW + BACKING_MIN_LEFT_SECS - 1 }) }))).toBe("closing");
    expect(backingBlock(input({ market: market({ endTs: NOW + BACKING_MIN_LEFT_SECS }) }))).toBeNull();
    expect(backingBlock(input({ regime: "CRISIS" }))).toBe("crisis");
    expect(backingBlock(input({ regime: "ELEVATED" }))).toBeNull();
    expect(backingBlock(input({ ledger: null }))).toBe("unread");
    expect(backingBlock(input({ ledger: ledger({ status: "unknown" }) }))).toBe("unread");
    expect(backingBlock(input({ ledger: ledger({ seedUsd: null }) }))).toBe("unread");
    expect(backingBlock(input({ ledger: ledger({ status: "underfunded" }) }))).toBe("not-backed");
    expect(backingBlock(input({ ledger: ledger({ status: "dust" }) }))).toBeNull();
    // The ledger shows the keeper's shares gone before /state reports the pull: still out.
    expect(backingBlock(input({ ledger: ledger({ keeperSeedUsd: 0, seedUsd: 50 }) }))).toBe("keeper-out");
    expect(backingBlock(input({ ledger: ledger({ seedUsd: 2000 }) }))).toBe("cap-reached");
    expect(backingBlock(input({ mineUsd: BACKING_MAX_PER_WALLET_POOL_USDC, ledger: ledger({ seedUsd: 1250 }) }))).toBe("cap-reached");
  });

  it("each refusal has one plain line", () => {
    for (const text of Object.values(BACKING_BLOCK_TEXT)) {
      expect(text.length).toBeGreaterThan(10);
      expect(text).toMatch(/\.$/);
    }
    expect(BACKING_BLOCK_TEXT.sandbox).toContain("Live pools only.");
  });
});

describe("caps", () => {
  it("$250 per wallet per pool, earlier deposits included", () => {
    expect(BACKING_MAX_PER_WALLET_POOL_USDC).toBe(250);
    expect(backingRoom({ seedUsd: 1000, keeperSeedUsd: 1000, mineUsd: 0 })).toBe(250);
    expect(backingRoom({ seedUsd: 1100, keeperSeedUsd: 1000, mineUsd: 100 })).toBe(150);
  });

  it("outside money in a pool at most equal to the keeper's own seed", () => {
    expect(backingRoom({ seedUsd: 1900, keeperSeedUsd: 1000, mineUsd: 0 })).toBe(100);
    expect(backingRoom({ seedUsd: 2000, keeperSeedUsd: 1000, mineUsd: 0 })).toBe(0);
    expect(backingRoom({ seedUsd: 2500, keeperSeedUsd: 1000, mineUsd: 0 })).toBe(0);
    // A small keeper seed caps outside money below the per-wallet cap.
    expect(backingRoom({ seedUsd: 120, keeperSeedUsd: 120, mineUsd: 0 })).toBe(120);
  });

  it("whole cents, rounded down; unknown when the deposits are unknown", () => {
    expect(backingRoom({ seedUsd: 1990.004, keeperSeedUsd: 1000, mineUsd: 0 })).toBe(9.99);
    expect(backingRoom({ seedUsd: 1000, keeperSeedUsd: 1000, mineUsd: 0.004 })).toBe(249.99);
    expect(backingRoom({ seedUsd: null, keeperSeedUsd: 1000, mineUsd: 0 })).toBeNull();
    expect(backingRoom({ seedUsd: 1000, keeperSeedUsd: null, mineUsd: 0 })).toBeNull();
  });
});

describe("the pool's result each way, and your part (DESIGN.md's worked example)", () => {
  it("pool: vault less cover owed less deposits", () => {
    const p = poolOutcomes(EXAMPLE)!;
    expect(p.ifTouchedUsd).toBeCloseTo(-66.611572, 6);
    expect(p.ifNotUsd).toBeCloseTo(33.388428, 6);
    expect(poolOutcomes(null)).toBeNull();
    expect(poolOutcomes({ ...EXAMPLE, owedUsd: null })).toBeNull();
    // Every LP has left (the keeper pulled and nobody else is in): no LP result, whatever the vault still backs.
    expect(poolOutcomes({ ...EXAMPLE, seedUsd: 0, keeperSeedUsd: 0, backingUsd: 100, owedUsd: 100 })).toBeNull();
  });

  it("the pool's LP value now: vault less what is owed each way, weighted by the pool's price", () => {
    expect(poolValueNow(EXAMPLE, 0.35)).toBeCloseTo(1283.388428 - 35, 6);
    expect(poolValueNow(EXAMPLE, 0)).toBeCloseTo(1283.388428, 6);
    expect(poolValueNow(EXAMPLE, null)).toBeNull();
    expect(poolValueNow(EXAMPLE, 1.2)).toBeNull();
    expect(poolValueNow(null, 0.35)).toBeNull();
  });

  it("you, already holding $250 of $1,250, pool price 35%: −$13.00 if touched, +$7.00 if not (from now), −$250 at worst", () => {
    const y = yourOutcome({ ledger: EXAMPLE, price: 0.35, mineUsd: 250, depositUsd: 0 })!;
    expect(y.share).toBeCloseTo(0.2, 12);
    expect(y.ifTouchedUsd).toBeCloseTo(-13, 6);
    expect(y.ifNotUsd).toBeCloseTo(7, 6);
    expect(y.worstUsd).toBe(-250);
    expect(signedUsd(y.ifTouchedUsd)).toBe("−$13.00");
    expect(signedUsd(y.ifNotUsd)).toBe("+$7.00");
  });

  it("a newcomer gets no premiums taken in before they join: share of the value now, and the two ways balance at the pool's price", () => {
    // Keeper $1,000 in, $100 of cover sold for $33.63; you add $250 after the sale, at a pool price of 35%.
    const before = { ...EXAMPLE, seedUsd: 1000, backingUsd: 1000 + 33.632171 };
    const y = yourOutcome({ ledger: before, price: 0.35, mineUsd: 0, depositUsd: 250 })!;
    const vNow = 1033.632171 - 35;
    expect(y.share).toBeCloseTo(250 / (vNow + 250), 12);
    expect(y.inUsd).toBe(250);
    expect(y.ifTouchedUsd).toBeCloseTo((250 / (vNow + 250)) * -65, 6);
    expect(y.ifNotUsd).toBeCloseTo((250 / (vNow + 250)) * 35, 6);
    expect(0.35 * y.ifTouchedUsd + 0.65 * y.ifNotUsd).toBeCloseTo(0, 9);
    // The premiums already in are not the newcomer's: the same pool value now, with $100 more of it from earlier
    // premiums (less deposited, the same vault), gives the newcomer the same part. Splitting by dollars in did not.
    const richer = yourOutcome({ ledger: { ...before, seedUsd: 900 }, price: 0.35, mineUsd: 0, depositUsd: 250 })!;
    expect(richer.ifTouchedUsd).toBeCloseTo(y.ifTouchedUsd, 9);
    expect(richer.ifNotUsd).toBeCloseTo(y.ifNotUsd, 9);
  });

  it("a newcomer's two ways balance at any price, owed on both sides", () => {
    const l = { ...EXAMPLE, seedUsd: 1400, keeperSeedUsd: 1000, backingUsd: 1612.5, owedUsd: 300, owedIfNotUsd: 80 };
    for (const p of [0.05, 0.2, 0.5, 0.8]) {
      const y = yourOutcome({ ledger: l, price: p, mineUsd: 0, depositUsd: 120 })!;
      expect(p * y.ifTouchedUsd + (1 - p) * y.ifNotUsd, String(p)).toBeCloseTo(0, 9);
    }
  });

  it("a loss never shows past what you put in; nothing in, or no price, is no figure", () => {
    const wiped = { ...EXAMPLE, seedUsd: 100, keeperSeedUsd: 0, backingUsd: 100, owedUsd: 400 };
    expect(yourOutcome({ ledger: wiped, price: 0.1, mineUsd: 100, depositUsd: 0 })!.ifTouchedUsd).toBe(-100);
    expect(yourOutcome({ ledger: EXAMPLE, price: 0.35, mineUsd: 0, depositUsd: 0 })).toBeNull();
    expect(yourOutcome({ ledger: null, price: 0.35, mineUsd: 10, depositUsd: 0 })).toBeNull();
    expect(yourOutcome({ ledger: EXAMPLE, price: null, mineUsd: 250, depositUsd: 0 })).toBeNull();
  });

  it("zero shows zero, not a plus or a minus", () => {
    expect(signedUsd(0)).toBe("$0.00");
    expect(signedUsd(0.001)).toBe("$0.00");
    expect(signedUsd(-0.004)).toBe("$0.00");
  });
});

describe("the deposit's own check, on state read at the tap", () => {
  const chain = { resolved: false, endTs: NOW + 20 * 3600 };
  const recheck = (over: Partial<Parameters<typeof depositRecheck>[0]> = {}) =>
    depositRecheck({ market: market(), regime: "NORMAL", ledger: ledger(), mineUsd: 0, chain, amountUsd: 100, now: NOW, ...over });

  it("an open pool with room: goes ahead", () => {
    expect(recheck()).toBeNull();
    expect(recheck({ amountUsd: 250 })).toBeNull();
  });

  it("refuses, before anything is signed, what changed since the card was drawn", () => {
    expect(recheck({ market: market({ touch: { ts: NOW } as KeeperMarket["touch"] }) })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT.touched}`);
    expect(recheck({ market: { ...market(), pull: pull("pending") } })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT["keeper-out"]}`);
    expect(recheck({ regime: "CRISIS" })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT.crisis}`);
    expect(recheck({ ledger: ledger({ keeperSeedUsd: 0, seedUsd: 0 }) })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT["keeper-out"]}`);
  });

  it("the pool account on devnet wins over the keeper's view: settled or ending soon there refuses", () => {
    expect(recheck({ chain: { resolved: true, endTs: chain.endTs } })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT.resolved}`);
    expect(recheck({ chain: { resolved: false, endTs: NOW + BACKING_MIN_LEFT_SECS - 1 } })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT.closing}`);
  });

  it("the caps run on the fresh figures: the wallet's own deposit read now, and the pool's outside money", () => {
    expect(recheck({ mineUsd: 200, amountUsd: 60 })).toBe("Not deposited: you can add up to $50.00 here (test-phase cap).");
    expect(recheck({ ledger: ledger({ seedUsd: 1900 }), amountUsd: 101 })).toBe("Not deposited: you can add up to $100.00 here (test-phase cap).");
    expect(recheck({ mineUsd: 250 })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT["cap-reached"]}`);
    expect(recheck({ amountUsd: 0 })).toBe("Not deposited: you can add up to $250.00 here (test-phase cap).");
  });

  it("anything it could not read refuses, and says nothing was sent", () => {
    expect(BACKING_RECHECK_UNREAD).toContain("Nothing was sent");
    expect(recheck({ market: null })).toBe(BACKING_RECHECK_UNREAD);
    expect(recheck({ mineUsd: null })).toBe(BACKING_RECHECK_UNREAD);
    expect(recheck({ chain: null })).toBe(BACKING_RECHECK_UNREAD);
    expect(recheck({ ledger: null })).toBe(`Not deposited: ${BACKING_BLOCK_TEXT.unread}`);
  });

  it("a reason already known is given even when a chain read failed", () => {
    expect(recheck({ market: market({ touch: { ts: NOW } as KeeperMarket["touch"] }), chain: null, mineUsd: null })).toBe(
      `Not deposited: ${BACKING_BLOCK_TEXT.touched}`,
    );
  });

  it("the page runs it inside deposit, while backing is on, before depositLiquidity is signed", () => {
    const src = read("src/components/UnderwriteView.tsx");
    const body = src.slice(src.indexOf("const deposit = (pda: string) =>"));
    expect(body).toMatch(/^const deposit = \(pda: string\) =>\s+run\(pda, "Deposit confirmed", async \(\) => \{\s+if \(backing\) await recheckBacking\(pda, amount\);\s+const sig = await client!\.send\.depositLiquidity\(/);
    const check = src.slice(src.indexOf("const recheckBacking = async"), src.indexOf("const deposit = (pda: string) =>"));
    expect(check).toContain("/api/keeper/state?deposit=");
    expect(check).toContain('cache: "no-store"');
    expect(check).toContain("client!.fetchLpPosition(k, owner!)");
    expect(check).toContain("fetchMarkets(client!, [k])");
    expect(check).toContain("if (refusal) throw new Error(refusal);");
  });
});

describe("follow the keeper out", () => {
  it("withdraws when the keeper pulled (pending or landed, any reason) or recorded a touch, while the pool is open", () => {
    expect(shouldFollowOut({ ...market(), pull: pull("pending") }, true, NOW)).toBe(true);
    expect(shouldFollowOut({ ...market(), pull: pull("landed") }, true, NOW)).toBe(true);
    expect(shouldFollowOut({ ...market(), pull: pull("none") }, true, NOW)).toBe(true);
    expect(shouldFollowOut({ ...market(), touch: { ts: NOW } as KeeperMarket["touch"] }, true, NOW)).toBe(true);
  });

  it("not without shares, not for a quiet pool, not after the end or settlement, not for an expired pull", () => {
    expect(shouldFollowOut({ ...market(), pull: pull() }, false, NOW)).toBe(false);
    expect(shouldFollowOut(market(), true, NOW)).toBe(false);
    expect(shouldFollowOut({ ...market({ endTs: NOW }), pull: pull() }, true, NOW)).toBe(false);
    expect(shouldFollowOut({ ...market({ resolved: { side: "yes", sig: null, ts: NOW } }), pull: pull() }, true, NOW)).toBe(false);
    expect(shouldFollowOut({ ...market(), pull: pull("expired") }, true, NOW)).toBe(false);
  });

  it("the page runs it once per pool per visit, with the wallet ready", () => {
    const src = read("src/components/UnderwriteView.tsx");
    expect(src).toContain('if (!backing || busy !== null || burner.status !== "ready") return;');
    expect(src).toContain("followed.current.add(r.market.pda);");
    expect(src).toContain("void withdraw(r.market.pda, FOLLOWED);");
  });
});

describe("outside money", () => {
  const row = (seedUsd: number | null, keeperSeedUsd: number | null, demo = false) => ({ seedUsd, keeperSeedUsd, demo });
  it("sums what is not the keeper's; zero is zero; unknown when a pool's deposits are unknown", () => {
    expect(outsideBacking([])).toEqual({ usd: 0, pools: 0 });
    expect(outsideBacking([row(1000, 1000), row(1000, 1000)])).toEqual({ usd: 0, pools: 0 });
    expect(outsideBacking([row(1250, 1000), row(1050, 1000)])).toEqual({ usd: 300, pools: 2 });
    expect(outsideBacking([row(1250, 1000), row(null, 1000)])).toBeNull();
  });
});

describe("the copy", () => {
  const card = (over: Partial<Parameters<typeof backingFor>[0]> = {}) =>
    backingFor({
      market: { ...market(), pda: "P", symbol: "SOL", dir: "DN", strike: 57.81 } as KeeperMarket,
      regime: "NORMAL",
      ledger: { ...EXAMPLE, pda: "P", demo: false, premiumsUsd: 33.388428 } as unknown as LedgerPool,
      lp: null,
      amountUsd: 100,
      price: 0.35,
      now: NOW,
      ...over,
    });

  it("the intro says test money and that you can lose your deposit; outside money at zero reads $0.00 in 0 pools", () => {
    const html = renderToStaticMarkup(createElement(BackingIntro, { ledger: [], read: true }));
    expect(html).toContain("Test money · devnet mUSDC");
    expect(html).toContain(BACKING_LOSE_LINE);
    expect(BACKING_LOSE_LINE).toBe("You can lose your deposit.");
    expect(html).toContain("Outside money in open live pools: $0.00 in 0 pools");
    expect(html).toContain("only while it is open");
    expect(renderToStaticMarkup(createElement(BackingIntro, { ledger: null, read: false }))).toContain("reading…");
  });

  it("a card shows both ways and the worst case, the loss in red, your part marked as an estimate", () => {
    // $100 more on a pool where $250 of the cap is left: open, and the part includes it.
    const c = card({ ledger: { ...EXAMPLE, seedUsd: 1000, keeperSeedUsd: 1000, backingUsd: 1033.632171, pda: "P", demo: false } as unknown as LedgerPool });
    expect(c.block).toBeNull();
    expect(c.withDeposit).toBe(true);
    const html = renderToStaticMarkup(createElement(BackingView, { card: c, amountUsd: 100 }));
    expect(html).toContain("Estimate");
    expect(html).toMatch(/data-part="backing-if-touched".*text-red[^>]*>−\$66\.37<.*text-red[^>]*>−\$5\.92</s);
    expect(html).toMatch(/data-part="backing-if-not".*text-green[^>]*>\+\$33\.63<.*text-green[^>]*>\+\$3\.19</s);
    expect(html).toMatch(/data-part="backing-worst".*text-red[^>]*>−\$100\.00</s);
    expect(html).toContain("can take your whole deposit");
    expect(html).toContain("premiums taken in before you join are not yours");
    expect(html).toContain("You can add up to $250.00 here (test-phase cap).");
  });

  it("with no pool price read yet, your part waits for it instead of guessing", () => {
    const c = card({ price: null, ledger: { ...EXAMPLE, seedUsd: 1000, keeperSeedUsd: 1000, backingUsd: 1033.632171, pda: "P", demo: false } as unknown as LedgerPool });
    expect(c.you).toBeNull();
    const html = renderToStaticMarkup(createElement(BackingView, { card: c, amountUsd: 100 }));
    expect(html).toContain("Your part shows once the pool&#x27;s price is read from devnet.");
    expect(html).toMatch(/data-part="backing-worst".*text-red[^>]*>−\$100\.00</s);
  });

  it("a closed pool says why, and shows no deposit in your part", () => {
    const c = card({ market: { ...market({ demo: true }), pda: "P", symbol: "SOL", dir: "DN", strike: 1 } as KeeperMarket });
    expect(c.block).toBe("sandbox");
    expect(c.withDeposit).toBe(false);
    const html = renderToStaticMarkup(createElement(BackingView, { card: c, amountUsd: 100 }));
    expect(html).toContain('data-block="sandbox"');
    // Nothing in and nothing it can take: no worst case shown.
    expect(html).toMatch(/data-part="backing-worst".*text-ink-3[^>]*>—</s);
    expect(html).toContain(BACKING_BLOCK_TEXT.sandbox);
  });

  it("over the cap says so", () => {
    const c = card({ amountUsd: 300, ledger: { ...EXAMPLE, seedUsd: 1000, keeperSeedUsd: 1000, backingUsd: 1000, pda: "P", demo: false } as unknown as LedgerPool });
    const html = renderToStaticMarkup(createElement(BackingView, { card: c, amountUsd: 300 }));
    expect(html).toContain("Over the cap: you can add up to $250.00 here (test-phase cap).");
  });

  it("no yield promise, reward or token wording; no orange text, and #FF4D00 stays the stylesheet's alone", () => {
    const texts = [read("src/components/PoolBacking.tsx"), ...Object.values(BACKING_BLOCK_TEXT)].join("\n");
    for (const word of [/guarantee/i, /risk-free/i, /\bAPY\b/, /\bAPR\b/, /airdrop/i, /\breward/i, /\bpoints\b/i, /\btoken\b/i]) {
      expect(texts, String(word)).not.toMatch(word);
    }
    expect(read("src/components/PoolBacking.tsx")).not.toMatch(/(?<![:\w-])text-orange|#FF4D00/i);
  });
});
