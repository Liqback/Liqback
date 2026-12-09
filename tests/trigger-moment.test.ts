/**
 * The trigger moment (src/lib/trigger/moment.ts, src/components/TriggerMoment.tsx, src/components/TouchAlerts.tsx):
 * which of your covers gets the centred moment, how touches on other covers are labelled, the toast rate limit,
 * the lock sound's length, the stored settings, and the copy. The page itself is checked in e2e/trigger-moment.spec.ts.
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeedToast, Moment, OwnToast } from "@/components/TriggerMoment";
import { TouchAlerts } from "@/components/TouchAlerts";
import {
  ALERT_BANNED,
  AVOID_SELECTOR,
  CELEBRATE_WITHIN_SECS,
  claimLine,
  FEED_FRESH_SECS,
  FEED_GAP_SECS,
  feedLine,
  feedTouches,
  nextFeedToast,
  overlaps,
  ownTriggers,
  pickMoment,
  stackTop,
  stackBottom,
  FEED_AVOID_SELECTOR,
  LOW_QUERY,
  LOW_GAP,
  liftClear,
  BOTTOM_BAR_SELECTOR,
  TOAST_KINDS,
  TOAST_WITHIN_SECS,
  type FeedTouch,
} from "@/lib/trigger/moment";
import { hasUsedPage, LOCK_SOUND, lockSoundLength, playLock } from "@/lib/trigger/sound";
import { DEFAULT_PREFS, isAlertHeld, parsePrefs, setAlertHold } from "@/lib/trigger/store";
import type { KeeperMarket, PolicyEvent, PolicyReceipt, TouchProof } from "@/lib/types";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const NOW = 1_765_200_000;
const ME = "Me1111111111111111111111111111111111111111";
const KEEPER = "Keep111111111111111111111111111111111111111";

const touch = (over: Partial<TouchProof> = {}): TouchProof => ({
  price: 140.12,
  source: "phoenix-mark",
  ts: NOW - 12,
  mark: 140.12,
  oracle: 140.2,
  min: 140.12,
  max: 146,
  simulated: false,
  memoSig: "Memo1111111111111111111111111111111111111111111111111111111111111111111111111111111111",
  ...over,
});

const policy = (over: Partial<PolicyReceipt> = {}): PolicyReceipt => ({
  id: "p1",
  market: "PoolA",
  marketId: 1,
  wallet: ME,
  symbol: "SOL",
  side: "long",
  strike: 140.12,
  endTs: NOW + 252,
  demo: true,
  positionSource: "simulated",
  leverage: 25,
  collateralUsd: 40,
  coverPct: 100,
  yesRaw: 40_000_000,
  premiumRaw: 2_100_000,
  buySig: "buy",
  createdAt: NOW - 60,
  ...over,
});

const market = (over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda: "PoolA",
  marketId: 1,
  name: "ABG:SOL:DN:140.12:D",
  symbol: "SOL",
  dir: "DN",
  strike: 140.12,
  endTs: NOW + 252,
  demo: true,
  createdAt: NOW - 300,
  minPx: null,
  maxPx: null,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});

const ev = (over: Partial<PolicyEvent>): PolicyEvent => ({ sig: "s", market: "PoolB", wallet: "W", ts: NOW - 100, kind: "buy", yes: 40, usdc: 2, ...over });

describe("your own cover", () => {
  it("a touched, unclaimed cover of this wallet is a trigger; claimed, exited, other wallets' and untouched ones are not", () => {
    const pols = [
      policy(),
      policy({ id: "claimed", market: "PoolA", claimSig: "c" }),
      policy({ id: "exited", market: "PoolA", exitSig: "x" }),
      policy({ id: "theirs", market: "PoolA", wallet: "Other" }),
      policy({ id: "calm", market: "PoolC" }),
    ];
    const t = ownTriggers(pols, [market({ touch: touch() }), market({ pda: "PoolC" })], ME, NOW);
    expect(t.map((x) => x.policyId)).toEqual(["p1"]);
    expect(t[0]).toMatchObject({ payoutUsdc: 40, symbol: "SOL", side: "long", claimable: false, endTs: NOW + 252 });
    expect(ownTriggers(pols, [market({ touch: touch() })], null, NOW)).toEqual([]);
  });

  it("the keeper's own answer to a demo wick counts before /state lists the touch", () => {
    const answered = new Map([["PoolA", touch({ simulated: true })]]);
    expect(ownTriggers([policy()], [market()], ME, NOW, answered)[0].touch.simulated).toBe(true);
  });

  it("resolved YES is claimable; resolved NO and a touch older than a day are not shown", () => {
    const yes = ownTriggers([policy()], [market({ touch: touch(), resolved: { side: "yes", sig: "r", ts: NOW } })], ME, NOW);
    expect(yes[0].claimable).toBe(true);
    expect(ownTriggers([policy()], [market({ touch: touch(), resolved: { side: "no", sig: "r", ts: NOW } })], ME, NOW)).toEqual([]);
    expect(ownTriggers([policy()], [market({ touch: touch({ ts: NOW - TOAST_WITHIN_SECS - 1 }) })], ME, NOW)).toEqual([]);
  });

  it("the moment shows once per policy, only for a fresh touch; an old one never shown is marked shown silently", () => {
    const fresh = ownTriggers([policy()], [market({ touch: touch() })], ME, NOW);
    expect(pickMoment(fresh, new Set(), NOW).show?.policyId).toBe("p1");
    expect(pickMoment(fresh, new Set(["p1"]), NOW)).toEqual({ show: null, stale: [] });
    const old = ownTriggers([policy()], [market({ touch: touch({ ts: NOW - CELEBRATE_WITHIN_SECS - 5 }) })], ME, NOW);
    expect(pickMoment(old, new Set(), NOW)).toEqual({ show: null, stale: ["p1"] });
  });

  it("says when the claim opens", () => {
    expect(claimLine({ claimable: false, endTs: NOW + 252 }, NOW)).toBe("Claim opens in 04:12");
    expect(claimLine({ claimable: false, endTs: NOW - 1 }, NOW)).toBe("Claim opens once the keeper resolves");
    expect(claimLine({ claimable: true, endTs: NOW - 1 }, NOW)).toBe("Claim open now");
  });

  it("the moment's markup: the amount, Payout locked, the claim time, the proof memo, the sound switch; no Claim key", () => {
    const [t] = ownTriggers([policy()], [market({ touch: touch({ simulated: true }) })], ME, NOW);
    const html = renderToStaticMarkup(createElement(Moment, { trigger: t, now: NOW, muted: false, onClose: () => {} }));
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain(">Payout locked</h2>");
    expect(html).toContain(">+$40.00</p>");
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("SOL long cover · Simulated wick · sandbox pool");
    expect(text).toContain("Claim opens in 04:12 · window ends");
    // Each phrase is kept on one line, so a narrow card wraps at the dots.
    expect(html).toContain('<span class="whitespace-nowrap">Simulated wick</span>');
    expect(html).toMatch(/<span class="whitespace-nowrap">window ends \d{1,2}:\d{2} [AP]M C[SD]T<\/span>/);
    expect(html).toContain(`href="https://solscan.io/tx/${t.touch.memoSig}?cluster=devnet"`);
    expect(html).toContain("On-chain proof memo ↗");
    expect(html).toContain('aria-label="Trigger sound" title="Mute the trigger sound"');
    expect(html).toContain("mUSDC · devnet test funds");
    // The existing card's stamp stays the only "LIQBACK TRIGGERED — PAYOUT LOCKED" (e2e counts it).
    expect(html).not.toMatch(/LIQBACK TRIGGERED/i);
    const noMemo = renderToStaticMarkup(createElement(Moment, { trigger: { ...t, touch: { ...t.touch, memoSig: undefined } }, now: NOW, muted: true, onClose: () => {} }));
    expect(noMemo).toContain("On-chain proof memo posting…");
    expect(noMemo).toContain("Sound off");
  });

  it("the toast until the claim: amount, when the claim opens, the way to the policy; never a key named Claim", () => {
    const [t] = ownTriggers([policy()], [market({ touch: touch() })], ME, NOW);
    const html = renderToStaticMarkup(createElement(OwnToast, { trigger: t, more: 1, now: NOW, muted: false }));
    expect(html).toContain("Payout locked · +$40.00");
    expect(html).toContain("Claim opens in 04:12 · 1 more locked");
    expect(html).toContain('href="/cover/PoolA"');
    expect(html).not.toMatch(/<button[^>]*>\s*Claim/);
    const ready = renderToStaticMarkup(createElement(OwnToast, { trigger: { ...t, claimable: true }, more: 0, now: NOW, muted: false }));
    expect(ready).toContain("Claim ready · +$40.00");
    expect(ready).toContain("Go to your claim");
  });
});

describe("other covers", () => {
  const sandboxTest = market({ pda: "PoolB", demo: true, touch: touch({ simulated: true, ts: NOW - 30 }) });
  const live = market({ pda: "PoolL", name: "ABG:SOL:DN:139", demo: false, touch: touch({ ts: NOW - 12 }) });
  const judge = market({ pda: "PoolJ", demo: true, dir: "UP", touch: touch({ simulated: true, ts: NOW - 5 }) });

  it("labels each touch as what it is: keeper test wallets on a sandbox pool, an outside wallet on a live pool, one on a sandbox pool", () => {
    const events = [
      ev({ market: "PoolB", wallet: "TestW", test: true }),
      ev({ market: "PoolL", wallet: "Outside", yes: 40 }),
      ev({ market: "PoolL", wallet: KEEPER, kind: "lp-deposit", yes: 0, usdc: 500 }),
      ev({ market: "PoolJ", wallet: "Judge", excluded: "demo", yes: 25 }),
    ];
    const items = feedTouches([sandboxTest, live, judge], events, { mine: new Set(), keeper: KEEPER });
    expect(items.map((x) => [x.pda, x.kind, x.labels.join(" · "), x.payoutUsdc])).toEqual([
      ["PoolJ", "sandbox", "Sandbox pool · Simulated wick · Outside wallet · Devnet test funds", 25],
      ["PoolL", "live", "Live pool · Live rule · Outside wallet · Devnet test funds", 40],
      ["PoolB", "test", "Sandbox pool · Simulated wick · Test wallet · Devnet test funds", 40],
    ]);
    expect(items[0].side).toBe("short");
  });

  it("leaves out this browser's own pools, pools with no holder in /state, and nets sales out", () => {
    const events = [ev({ market: "PoolL", wallet: "Outside", yes: 40 }), ev({ market: "PoolL", wallet: "Outside", kind: "sell", yes: 15 })];
    expect(feedTouches([live], events, { mine: new Set(["PoolL"]), keeper: KEEPER })).toEqual([]);
    expect(feedTouches([live], [], { mine: new Set(), keeper: KEEPER })).toEqual([]);
    expect(feedTouches([live], events, { mine: new Set(), keeper: KEEPER })[0].payoutUsdc).toBe(25);
    // Sold all of it back: nothing left to pay, so nothing to show.
    const gone = [...events, ev({ market: "PoolL", wallet: "Outside", kind: "sell", yes: 25 })];
    expect(feedTouches([live], gone, { mine: new Set(), keeper: KEEPER })).toEqual([]);
  });

  it("a wallet the traction counts leave out (over the cap) is not an outside wallet", () => {
    const events = [ev({ market: "PoolL", wallet: "Big", excluded: "over-insured", yes: 900 })];
    const [x] = feedTouches([live], events, { mine: new Set(), keeper: KEEPER });
    expect(x.kind).toBe("test");
    expect(x.labels).toContain("Not counted");
  });

  it("the toast line", () => {
    expect(feedLine({ symbol: "SOL", side: "long", payoutUsdc: 40, ts: NOW - 12 }, NOW)).toBe("SOL long cover touched · $40.00 payout locked · 12s ago");
    expect(feedLine({ symbol: "BTC", side: "short", payoutUsdc: 0, ts: NOW - 2 }, NOW)).toBe("BTC short cover touched · $0.00 payout locked · just now");
    expect(feedLine({ symbol: "SOL", side: "short", payoutUsdc: 25, ts: NOW - 5, kind: "sandbox" }, NOW)).toBe("Sandbox: SOL short cover touched · $25.00 payout locked · just now");
    expect(feedLine({ symbol: "SOL", side: "long", payoutUsdc: 40, ts: NOW - 12, kind: "live" }, NOW)).toBe("SOL long cover touched · $40.00 payout locked · 12s ago");
  });

  it("toasts outside wallets' touches, live or sandbox (Nathan: labelled); a touch held only by test wallets never toasts", () => {
    expect(TOAST_KINDS).toEqual(["live", "sandbox"]);
    const events = [ev({ market: "PoolB", wallet: "T", test: true }), ev({ market: "PoolJ", wallet: "J", excluded: "demo", yes: 25 })];
    const items = feedTouches([sandboxTest, judge], events, { mine: new Set(), keeper: KEEPER });
    const base = { shown: new Set<string>(), lastAt: null as number | null, now: NOW, enabled: true, held: false };
    const first = nextFeedToast(items, base);
    expect(first?.pda).toBe("PoolJ");
    expect(first?.labels.join(" · ")).toBe("Sandbox pool · Simulated wick · Outside wallet · Devnet test funds");
    // The test wallets' sandbox touch is next in line by time, but never toasts.
    expect(nextFeedToast(items, { ...base, shown: new Set(["PoolJ"]) })).toBeNull();
    // The same rate limit, mid-purchase hold and setting apply to sandbox toasts.
    expect(nextFeedToast(items, { ...base, lastAt: NOW - FEED_GAP_SECS + 1 })).toBeNull();
    expect(nextFeedToast(items, { ...base, held: true })).toBeNull();
    expect(nextFeedToast(items, { ...base, enabled: false })).toBeNull();
    // Your own sandbox wick is not a feed item at all: it gets the centred moment.
    expect(feedTouches([judge], events, { mine: new Set(["PoolJ"]), keeper: KEEPER })).toEqual([]);
  });

  it("at most one toast every 20 s, none while held or switched off, none for a stale or shown touch", () => {
    const item = (pda: string, ts: number): FeedTouch => ({ pda, symbol: "SOL", side: "long", ts, kind: "live", payoutUsdc: 40, holders: 1, labels: [] });
    const items = [item("A", NOW - 3), item("B", NOW - 10)];
    const base = { shown: new Set<string>(), lastAt: null as number | null, now: NOW, enabled: true, held: false };
    expect(nextFeedToast(items, base)?.pda).toBe("A");
    expect(nextFeedToast(items, { ...base, lastAt: NOW - FEED_GAP_SECS + 1 })).toBeNull();
    expect(nextFeedToast(items, { ...base, lastAt: NOW - FEED_GAP_SECS })?.pda).toBe("A");
    expect(nextFeedToast(items, { ...base, shown: new Set(["A"]) })?.pda).toBe("B");
    expect(nextFeedToast(items, { ...base, held: true })).toBeNull();
    expect(nextFeedToast(items, { ...base, enabled: false })).toBeNull();
    expect(nextFeedToast([item("C", NOW - FEED_FRESH_SECS - 1)], base)).toBeNull();
  });

  it("the feed toast's markup carries its labels, the proof memo and the way to turn it off", () => {
    const [x] = feedTouches([live], [ev({ market: "PoolL", wallet: "Outside" })], { mine: new Set(), keeper: KEEPER });
    const html = renderToStaticMarkup(createElement(FeedToast, { item: x, now: NOW, onClose: () => {} }));
    expect(html).toContain("SOL long cover touched · $40.00 payout locked · 12s ago");
    expect(html.replace(/<[^>]+>/g, "")).toContain("Live pool · Live rule · Outside wallet · Devnet test funds");
    expect(html).toContain("Proof memo ↗");
    expect(html).toContain("Turn off these toasts");
    const [sb] = feedTouches([judge], [ev({ market: "PoolJ", wallet: "Judge", excluded: "demo", yes: 25 })], { mine: new Set(), keeper: KEEPER });
    const sandboxHtml = renderToStaticMarkup(createElement(FeedToast, { item: sb, now: NOW, onClose: () => {} }));
    expect(sandboxHtml).toContain('data-kind="sandbox"');
    expect(sandboxHtml).toContain("Sandbox: SOL short cover touched · $25.00 payout locked · just now");
    expect(sandboxHtml.replace(/<[^>]+>/g, "")).toContain("Sandbox pool · Simulated wick · Outside wallet · Devnet test funds");
    // Each label stays on one line: a narrow toast wraps at the dots, never inside "Outside wallet".
    expect(sandboxHtml).toContain('<span class="whitespace-nowrap">Outside wallet</span>');
  });

  it("the footer row has both settings, and says zero live-pool touches when there are none", () => {
    const html = renderToStaticMarkup(createElement(TouchAlerts));
    expect(html).toContain(">Touch alerts</span>");
    expect(html).toContain('aria-label="Trigger sound"');
    expect(html).toContain('aria-label="Touch toasts from other covers"');
    expect(html).toContain("No live-pool touches from outside wallets in the keeper&#x27;s latest pools.");
  });
});

describe("placement, sound, settings and copy", () => {
  it("the toasts step aside from the Activate key, every claim key and the phone's fixed bars", () => {
    expect(AVOID_SELECTOR).toContain("#activate-key");
    expect(AVOID_SELECTOR).toContain("[data-avoid-overlay]");
    expect(read("src/components/CoverCard.tsx").match(/data-avoid-overlay="claim"/g)).toHaveLength(3);
    expect(read("src/components/MyPolicies.tsx").match(/data-avoid-overlay="claim"/g)).toHaveLength(1);
    expect(read("src/components/CoverCard.tsx")).toContain('id="activate-key"');
    expect(overlaps({ left: 0, right: 10, top: 0, bottom: 10 }, { left: 5, right: 15, top: 5, bottom: 15 })).toBe(true);
    expect(overlaps({ left: 0, right: 10, top: 0, bottom: 10 }, { left: 10, right: 20, top: 0, bottom: 10 })).toBe(false);
    expect(overlaps({ left: 0, right: 10, top: 0, bottom: 10 }, { left: 2, right: 2, top: 2, bottom: 2 })).toBe(false);
  });

  it("the toasts sit under the pinned bar, and under a phone's page tabs while those are on screen", () => {
    expect(stackTop(52, 0)).toBe(60); // desktop: the tabs are hidden (0)
    expect(stackTop(105.4, 149.6)).toBe(158); // phone at the top: under the tabs
    expect(stackTop(52, -40)).toBe(60); // phone scrolled: the tabs went away with the page
    expect(stackTop(null, undefined)).toBe(8);
  });

  it("from 1024px up the toasts sit bottom-right, above any pinned bottom bar; a touch toast clears the whole cover card", () => {
    expect(LOW_QUERY).toBe("(min-width: 1024px)");
    expect(LOW_GAP).toBeGreaterThanOrEqual(8);
    expect(LOW_GAP).toBeLessThanOrEqual(12);
    expect(FEED_AVOID_SELECTOR.startsWith(AVOID_SELECTOR)).toBe(true);
    expect(FEED_AVOID_SELECTOR).toContain("#cover-quote");
    expect(read("src/components/ProtectView.tsx")).toContain('id="cover-quote"');
    expect(BOTTOM_BAR_SELECTOR).toContain('[aria-label="Quick activate"]');
    expect(BOTTOM_BAR_SELECTOR).toContain('[data-part="test-funds-toast"]');
    const col = { left: 1076, right: 1416 };
    expect(stackBottom(900, col, [])).toBe(24);
    // A hidden bar (lg:hidden reads as an empty box) and one off to the side do not count.
    expect(stackBottom(900, col, [{ left: 0, right: 0, top: 0, bottom: 0 }, { left: 500, right: 900, top: 840, bottom: 880 }])).toBe(24);
    // A bar in the column: 12px above its top edge.
    expect(stackBottom(900, col, [{ left: 0, right: 1440, top: 830, bottom: 900 }])).toBe(82);
    const src = read("src/components/TriggerMoment.tsx");
    expect(src).toContain("(toastFor || feed) && <LowStack own={ownToast} feed={feedToast} />");
    expect(src).toContain('className="fixed right-6 z-30');
    // The own payout toast is the lowest item; the touch toast above it is the only one that hides.
    expect(src).toMatch(/\{feed && \(\s*<div\s+ref=\{feedRef\}\s+data-part="feed-slot"[\s\S]*?\{own && <div ref=\{ownRef\}>\{own\}<\/div>\}/);
  });

  it("the own payout toast never hides from 1024px up: it moves up past a key it would cover, or just under it near the top", () => {
    const col = { left: 1076, right: 1416 };
    // Clear: it stays 24px up.
    expect(liftClear(900, col, 95, 24, [{ left: 900, right: 1280, top: 300, bottom: 350 }], 86)).toBe(24);
    // The Activate key under it: 12px above the key.
    expect(liftClear(900, col, 95, 24, [{ left: 900, right: 1280, top: 790, bottom: 840 }], 86)).toBe(122);
    // Two keys in a row: above both.
    const two = [
      { left: 900, right: 1280, top: 790, bottom: 840 },
      { left: 900, right: 1280, top: 700, bottom: 760 },
    ];
    expect(liftClear(900, col, 95, 24, two, 86)).toBe(212);
    // A low key, and a tall one above it leaving no room on top: in the gap between them.
    const gap = [
      { left: 900, right: 1280, top: 790, bottom: 840 },
      { left: 900, right: 1280, top: 120, bottom: 600 },
    ];
    expect(liftClear(900, col, 95, 24, gap, 86)).toBe(122);
    expect(liftClear(900, col, 95, 24, [gap[0], { ...gap[1], bottom: 690 }], 86)).toBe(24); // no gap: it stays put
    // A key off to the side does not move it.
    expect(liftClear(900, col, 95, 24, [{ left: 100, right: 500, top: 790, bottom: 840 }], 86)).toBe(24);
  });

  it("the lock sound is under a second, quiet, and silent before the visitor has used the page", () => {
    expect(lockSoundLength()).toBeLessThan(1);
    expect(lockSoundLength()).toBeGreaterThan(0.3);
    for (const v of LOCK_SOUND) expect(v.gain).toBeLessThanOrEqual(0.35);
    expect(hasUsedPage()).toBe(false);
    expect(playLock()).toBe(false);
  });

  it("stored settings: defaults, and anything malformed falls back", () => {
    expect(DEFAULT_PREFS).toEqual({ muted: false, feed: true });
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{nope")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"muted":true,"feed":false}')).toEqual({ muted: true, feed: false });
    expect(parsePrefs('{"muted":"yes"}')).toEqual(DEFAULT_PREFS);
  });

  it("holds are per key: the wick's and the purchase's clear apart", () => {
    setAlertHold("wick", true);
    setAlertHold("purchase", true);
    setAlertHold("wick", false);
    expect(isAlertHeld()).toBe(true);
    expect(isAlertHeld("purchase")).toBe(true);
    setAlertHold("purchase", false);
    expect(isAlertHeld()).toBe(false);
  });

  it("the wick and the purchase hold the moment back (ProtectView), and the demo wick's answer reaches it (usePolicy)", () => {
    const pv = read("src/components/ProtectView.tsx");
    expect(pv).toContain('setAlertHold("wick", wickHold)');
    expect(pv).toContain('setAlertHold("purchase", cover.stage !== "idle")');
    expect(read("src/lib/use-policy.ts")).toContain("reportTouch(policy.market, body.proof)");
    expect(read("src/components/Providers.tsx")).toContain("<TriggerMoment />");
  });

  it("copy rules: no token, reward, insurance, guarantee, instant, risk-free or safe-money words; one accent colour", () => {
    for (const f of ["src/components/TriggerMoment.tsx", "src/components/TouchAlerts.tsx"]) {
      const src = read(f);
      expect(src, f).not.toMatch(ALERT_BANNED);
      expect(src, f).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    }
    const css = read("src/styles/globals.css");
    const block = css.slice(css.indexOf("/* The trigger moment"), css.indexOf(".toast-in {"));
    for (const c of block.match(/rgba?\([^)]*\)/g) ?? []) expect(c).toMatch(/^rgba\(255, 77, 0,/);
    expect(css).toMatch(/\.trigger-fade, \.trigger-in, \.trigger-stamp, \.trigger-ring, \.toast-in \{ animation: none !important; \}/);
  });
});
