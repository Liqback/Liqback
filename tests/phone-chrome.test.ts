// The phone layout (below `sm`), pinned in source: the header's one row and its tab row, the status strip's
// first screen, the cards' side padding, the position keys, the hero's links and facts, the bottom bars.
// What it looks like on a real phone is e2e/home-control-room.spec.ts; the chart is tests/price-chart.test.ts;
// where the page scrolls to on a phone is tests/phone-layout.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
const count = (text: string, needle: string) => text.split(needle).length - 1;
const css = read("src/styles/globals.css");
/** The phone block of the stylesheet: everything inside `@media (max-width: 639px) { … }`. */
const phoneCss = css.slice(css.indexOf("@media (max-width: 639px) {"), css.indexOf("/* The narrowest phones: the three position keys"));

describe("the header on a phone", () => {
  const bar = read("src/components/TopBar.tsx");

  it("the bar is one row: no wrap, the logo left; the tour key, the theme switch and the wallet right", () => {
    expect(bar).toContain('<div className="mx-auto flex max-w-[1240px] items-center justify-between gap-x-3 px-4 py-2 sm:px-6">');
    expect(bar).not.toMatch(/order-3|gap-y-3/);
    // The row itself never wraps (its classes are the line above). The one `flex-wrap` in the file is the logo's
    // lockup on a phone: a wordmark with no room wraps out of its 36px line and is cut off, see the next test.
    expect(count(bar, "flex-wrap")).toBe(1);
    expect(bar).toContain("max-sm:h-9 max-sm:min-w-0 max-sm:flex-wrap max-sm:content-start max-sm:overflow-hidden");
    // One tour key at every width, in the bar (it used to float at the end of the phone's nav row).
    expect(count(bar, "<TourButton")).toBe(1);
    // The colour key sits beside the theme switch from `sm` up and is not drawn on a phone (its panel is in the
    // wallet menu there), so the phone's row is still tour, theme, wallet.
    expect(bar).toContain("<TourButton /> <ThemeToggle /> <AccentPicker /> <WalletPill /> </div>");
    const accent = read("src/components/AccentPicker.tsx");
    expect(accent).toContain('<div ref={box} className="relative max-sm:hidden" data-part="accent-picker">');
    expect(read("src/components/WalletPill.tsx")).toContain('<AccentPanel part="wallet-accent" className="mt-3 border-t border-line pt-3 sm:hidden" />');
    // 10px between the tour key and the theme switch, both 36px (tests/header-keys.test.ts), so their 44px places
    // to tap do not overlap.
    expect(bar).toContain('<div className="flex items-center gap-2.5 min-[380px]:max-sm:shrink-0 sm:gap-2">');
    // Under 380px the mark stands alone.
    expect(bar).toContain('wordClass="max-[379px]:hidden" />');
    expect(read("src/components/AirbagLogo.tsx")).toContain("className={`font-display font-bold text-ink ${wordClass}`.trim()}");
  });

  it("the logo gives way before the keys do, never below its mark: a full row drops the wordmark, it does not put a key on the logo", () => {
    // From 380px up the keys keep their width (a wallet label stays one line); below that they may wrap it.
    expect(bar).toContain('<div className="flex items-center gap-2.5 min-[380px]:max-sm:shrink-0 sm:gap-2">');
    // The logo's box can shrink, to the mark's 36px and no further; the link shrinks with it on a phone only.
    expect(bar).toContain('<div className="flex min-w-0 items-center gap-3 max-sm:min-w-9">');
    expect(bar).toContain('<Link href="/" aria-label="Liqback home" className="hit inline-flex shrink-0 max-sm:min-w-0 max-sm:shrink">');
    // The lockup is one 36px line that wraps: a wordmark with no room goes to a second line, which is cut off.
    // On a phone the mark and the wordmark stand 8px apart, not 12: LIQBACK is 13px wider than the name it replaced, and
    // the 4px keep the wordmark on the mark's line at 390px beside a four-figure balance.
    expect(bar).toContain('<AirbagLockup size={36} className="max-sm:h-9 max-sm:min-w-0 max-sm:flex-wrap max-sm:content-start max-sm:overflow-hidden max-sm:gap-2" wordClass="max-[379px]:hidden" />');
    expect(read("src/components/AirbagLogo.tsx")).toContain("<span className={`inline-flex items-center gap-3 ${className}`.trim()}>");
  });

  it("the wallet pill is the figure alone on a phone; the unit is back from `sm` up", () => {
    const pill = read("src/components/WalletPill.tsx");
    expect(pill).toContain('{fmtNum(burner.balances.usdc, 2)} <span className="hidden sm:inline"> mUSDC</span>');
    // The header's one key shape (36px tall), with a phone's tighter gap and sides; under 380px it may grow for a
    // label that takes two lines.
    expect(pill).toContain('className="hit bar-key mono flex gap-1.5 px-2.5 text-[11.5px] max-[379px]:h-auto max-[379px]:min-h-9 sm:gap-2 sm:px-3"');
  });

  it("the two pages are a tab row under the bar: each half the row, 44px tall, the current one underlined in orange", () => {
    expect(bar).toContain('<nav aria-label="Main" data-tour="nav" data-part="nav-tabs" className="grid grid-cols-2 border-b border-line bg-bone sm:hidden">');
    expect(bar).toContain('const shape = tab ? "flex h-11 items-center justify-center" : "hit -top-[2px] py-1";');
    expect(bar).toContain('active ? "text-ink underline decoration-orange decoration-[2.5px]" : idle');
    // From `sm` up the same two links are words in the bar, as before, and the tab row is not drawn.
    expect(bar).toContain('<nav aria-label="Main" data-tour="nav" className="relative hidden items-center gap-8 sm:ml-8 sm:mr-auto sm:flex">');
    expect(count(bar, "<NavLink key={x.href} {...x} active={pathname === x.href}")).toBe(2);
  });

  it("only the bar follows the scroll: the tab row is outside the sticky box, after it", () => {
    const sticky = bar.indexOf('<div className="sticky top-0 z-20 border-b-[1.5px] border-ink bg-bone" data-part="top-bar">');
    const tabs = bar.indexOf('data-part="nav-tabs"');
    expect(sticky).toBeGreaterThan(-1);
    expect(tabs).toBeGreaterThan(sticky);
    // The sticky box closes (its alert is its last child) before the tab row opens.
    expect(bar.slice(sticky, tabs)).toMatch(/\{external\.connectError\} <\/p> \)\} <\/div> \{\/\*[^*]*\*\/\} <nav aria-label="Main" data-tour="nav" $/);
    expect(count(bar, "sticky")).toBe(1);
  });
});

describe("the status strip on a phone", () => {
  const strip = read("src/components/StatusStrip.tsx");

  it("its first screen is the release label at the left and the keeper at the right, 27px short of the row", () => {
    expect(strip).toContain('<div className="flex min-w-[calc(100%-27px)] shrink-0 items-center justify-between gap-x-6 sm:contents" data-part="strip-lead">');
    const lead = strip.slice(strip.indexOf('data-part="strip-lead"'), strip.indexOf('aria-label="Cover and liquidations"'));
    expect(lead).toContain('data-part="release"');
    expect(lead).toContain('data-part="keeper-status"');
    expect(lead).not.toContain('data-part="strip-asset"');
  });

  it("the mainnet note is for wider screens, and the row fades out at the right edge", () => {
    expect(strip).toContain('<span className="hidden text-[9.5px] normal-case leading-none tracking-normal text-ink-3 sm:inline" data-part="release-note">');
    expect(strip).toContain('className="scroll-x mono strip-fade mx-auto flex max-w-[1240px] items-center gap-x-6 py-1 pl-4 pr-8 ');
    expect(phoneCss).toContain(".strip-fade { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); }");
    // Only on a phone: the fade is not in the stylesheet outside the phone block.
    expect(count(css, ".strip-fade")).toBe(1);
  });

  it("the liquidation tape under the hero: a two-line label, so the first value is on screen; the same fade; the last link clears it", () => {
    const tape = read("src/components/LiquidationTape.tsx");
    // Still one row that scrolls sideways; the 32px on the right is a phone's, and from `sm` up it is the 1px it was.
    expect(tape).toContain("className={`scroll-x mono strip-fade flex items-center gap-x-3.5 border-y border-line py-2 pr-8 text-[12px] font-medium tracking-[0.04em] text-ink-2 sm:pr-px ${className}`}");
    // The label breaks after "PHOENIX" on a phone only: the break is hidden from `sm` up, and no word of it changes.
    expect(tape).toContain('<span className="mr-1 shrink-0 font-bold tracking-[0.08em] text-ink max-sm:leading-[1.35]"> LATEST PHOENIX <br className="sm:hidden" /> LIQUIDATIONS <span className="font-medium text-ink-3">· MAINNET</span> </span>');
    expect(count(tape, "<br")).toBe(1);
  });
});

describe("cards on a phone", () => {
  it("the position, cover and receipt cards: 8px of card + 12px of column = 20px a side (it was 20 + 12)", () => {
    expect(read("src/components/PositionCard.tsx")).toContain('<Card id="instrument" className="flex w-full flex-col px-2 py-5 sm:p-7">');
    expect(read("src/components/CoverCard.tsx")).toContain('<Card className="flex w-full flex-1 flex-col px-2 py-5 sm:p-7">');
    expect(read("src/components/ProtectView.tsx")).toContain('<div className="card px-2 py-5 sm:p-7">');
  });

  it("Guardian, the risk rules and the pm-AMM card: the card's own 20px, the inner column only from `sm` up", () => {
    for (const file of ["src/components/GuardianPanel.tsx", "src/components/RiskRules.tsx", "src/components/WhyPmAmm.tsx"]) {
      expect(read(file), file).toContain('<div className="sm:px-3">');
      expect(read(file), file).not.toContain('<div className="px-3">');
    }
  });

  it("Earn Yield's tranche and deposit cards and the policy page's two cards: the same 20px", () => {
    const earn = read("src/components/EarnYieldPanel.tsx");
    expect(earn).toContain('<Card className="flex flex-col p-5 sm:p-6" part={`tranche-${tranche}`} labelledBy={`tranche-${tranche}-name`}> <div className="sm:px-3">');
    expect(earn).toContain('<div className="mt-auto pt-4 sm:px-3">');
    expect(earn).toContain('<Card className="h-full p-5 sm:p-6" part="deposit-form" labelledBy="deposit-title"> <div className="sm:px-3">');
    expect(earn).toContain('<Card className="mt-6 p-5 sm:p-6" part="backtest-unavailable"> <p className="text-[15px] text-ink sm:px-3">');
    const policy = read("src/app/cover/[market]/policy-page.tsx");
    expect(policy).toContain('<Card className="p-5 sm:p-7 lg:col-span-7"> <div className="sm:px-3">');
    expect(policy).toContain('<Card className="p-5 sm:p-7 lg:col-span-5"> <div className="sm:px-3">');
    for (const text of [earn, policy]) expect(text).not.toMatch(/<(?:div|p) className="(?:mt-auto )?px-3[ "]/);
  });

  it("the corner marks are not drawn", () => {
    expect(phoneCss).toContain(".crosshair { display: none; }");
  });

  it("the position keys: two side by side and the third the full row; one a row under 360px", () => {
    expect(read("src/components/PositionCard.tsx")).toContain('<div className="pill-group pill-source" role="group" aria-label="Position source">');
    expect(phoneCss).toContain(".pill-group.pill-source { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }");
    expect(phoneCss).toContain(".pill-group.pill-source .pill:last-child { grid-column: 1 / -1; }");
    expect(css).toContain("@media (max-width: 359px) { .pill-group.pill-source { grid-template-columns: minmax(0, 1fr); } }");
  });

  it("the chart takes its phone layout from the card, and the wick's label sits above the plot", () => {
    const pos = read("src/components/PositionCard.tsx");
    expect(pos).toContain("compact={narrow}");
    expect(pos).toContain("topRoom={narrow && p.wick?.simulated ? 22 : 0}");
    expect(pos).toContain('className={`pointer-events-none absolute inset-0 flex flex-col items-start gap-2 ${narrow ? "px-3 pt-1.5" : "p-4"}`} data-part="wick-overlay"');
    expect(pos).toContain('const NARROW = "(max-width: 639px)";');
  });
});

describe("the hero and the bottom bars on a phone", () => {
  it("the two tour links share a row in one style; from `sm` up they are in the button row as before", () => {
    const hero = read("src/components/Hero.tsx");
    expect(hero).toContain('<div className="tour-links contents"> <Link href="/guide#judges" data-part="judges-link"');
    expect(phoneCss).toContain(".tour-links { display: flex; flex-wrap: wrap; align-items: center; column-gap: 10px; width: 100%; }");
    expect(phoneCss).toContain('.tour-links > a, .tour-links [data-part="tour-hint"] > button:first-child { padding-inline: 0; font-size: clamp(12px, 3.1vw, 13px); font-weight: 600; text-decoration-thickness: 2px; text-underline-offset: 4px; }');
    expect(phoneCss).toContain('.tour-links [data-part="tour-hint"] { border: 0; padding-inline: 0; }');
    // The judges' link keeps its 44px.
    expect(hero).toContain('className="inline-flex min-h-[44px] items-center px-1 text-[14px] font-semibold');
  });

  it("the three facts are one column, one row from `sm` up", () => {
    expect(read("src/components/Hero.tsx")).toContain('data-part="at-a-glance" className="mono mt-[26px] flex flex-col gap-x-[26px] gap-y-2 text-[12px] font-medium uppercase tracking-[0.06em] text-ink-2 sm:flex-row sm:flex-wrap">');
  });

  it("the bottom bars show their second line whole: it wraps, it is not cut", () => {
    const card = read("src/components/CoverCard.tsx");
    // Balanced when it wraps, so no word is left alone on the second row (at 360px "Fast" was).
    expect(card).toContain('<div className="mono mt-1 text-[10.5px] leading-[1.3] text-ink-2 max-sm:text-balance"> if {position.symbol} touches {fmtPrice(position.symbol, cover.strike)} · {DURATION_LABEL[duration]} </div>');
    expect(card).toContain('<div className="mono mt-1 text-[10.5px] leading-[1.3] text-ink-2 max-sm:text-balance">{bar.sub}</div>');
    expect(card).not.toMatch(/mono mt-1 truncate/);
  });
});
